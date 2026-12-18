/**
 * Transport-agnostic HTTP handlers for on-demand signing, Range streaming and
 * subtitle delivery over SMB. Routes pass real Better Auth / SQL / rate-limit
 * functions; tests pass PGlite + the local SMB mock client.
 */
import { createHash } from "node:crypto";
import type { Sql } from "../db";
import { MediaError } from "./errors.ts";
import { authorizeMediaSource } from "./access.server.ts";
import { mediaCorsHeaders, selectRange } from "./hdd.server.ts";
import { smbMimeFor, subtitlesToVtt } from "./smb-policy.ts";
import { openSmbReadStream, readSmbTextFile, requireSmbConfig, statSmbFile } from "./smb.server.ts";
import { buildSignedMediaUrl, mediaTokenParams, signUrlTtlSeconds, verifySignedMediaRequest } from "./stream-token.server.ts";
import { BoundedMemoryRateLimiter, RateLimitError, rateLimitHeaders } from "../security/rate-limit-core.ts";

export type CheckLimitOptions = {
  scope: string;
  request: Request;
  userId?: string | null;
  /** IP / base limit. */
  limit: number;
  /** Per-user limit when a session user exists (primary limit). */
  userLimit?: number;
  windowSeconds: number;
};

export type MediaHttpDeps = {
  sql: Sql;
  getSessionUserId: (request: Request) => Promise<string | null>;
  /** Production routes pass the DB-backed limiter; default is in-memory. */
  checkLimit?: (options: CheckLimitOptions) => Promise<void> | void;
  acquireSlot?: (key: string, max: number) => (() => void) | null;
  ipKey?: (request: Request) => string;
  env?: Record<string, string | undefined>;
  nowMs?: () => number;
};

const defaultLimiter = new BoundedMemoryRateLimiter(50_000);

function envNumber(
  env: Record<string, string | undefined>,
  key: string,
  fallback: number,
  min: number,
  max: number,
): number {
  const value = Number((env[key] ?? "").trim() || fallback);
  if (!Number.isFinite(value)) return fallback;
  return Math.min(Math.max(Math.floor(value), min), max);
}

function defaultIpKey(request: Request): string {
  const ff = request.headers.get("x-forwarded-for") ?? "";
  const raw =
    request.headers.get("cf-connecting-ip") ||
    request.headers.get("x-real-ip") ||
    ff.split(",").map((s) => s.trim()).filter(Boolean).pop() ||
    "unknown";
  return createHash("sha256").update(`ip:${raw}`).digest("hex").slice(0, 24);
}

function defaultCheckLimit(options: CheckLimitOptions, deps: MediaHttpDeps): void {
  const now = deps.nowMs?.() ?? Date.now();
  const ip = deps.ipKey?.(options.request) ?? defaultIpKey(options.request);
  if (options.userId && options.userLimit) {
    const userResult = defaultLimiter.consume(
      `user:${options.scope}:${options.userId}`,
      options.userLimit,
      options.windowSeconds,
      now,
    );
    if (!userResult.allowed) throw new RateLimitError(userResult.retryAfterSeconds);
  }
  const ipResult = defaultLimiter.consume(
    `ip:${options.scope}:${ip}`,
    options.limit,
    options.windowSeconds,
    now,
  );
  if (!ipResult.allowed) throw new RateLimitError(ipResult.retryAfterSeconds);
}

async function enforceLimit(deps: MediaHttpDeps, options: CheckLimitOptions): Promise<void> {
  if (deps.checkLimit) await deps.checkLimit(options);
  else defaultCheckLimit(options, deps);
}

function json(body: unknown, status: number, headers: Headers): Response {
  const h = new Headers(headers);
  h.set("content-type", "application/json; charset=utf-8");
  h.set("cache-control", "no-store");
  return new Response(JSON.stringify(body), { status, headers: h });
}

function errorBody(
  cors: Headers,
  status: number,
  error: string,
  message: string,
  code: string,
  extra?: Record<string, string>,
): Response {
  const h = new Headers(cors);
  for (const [k, v] of Object.entries(extra ?? {})) h.set(k, v);
  return json({ ok: false, error, message, code }, status, h);
}

function rateLimited(cors: Headers, error: RateLimitError): Response {
  const headers = new Headers(cors);
  const extra = rateLimitHeaders(error);
  for (const [k, v] of extra.entries()) headers.set(k, v);
  return json({ ok: false, error: "rate_limited", message: error.message, code: "rate_limited" }, 429, headers);
}

function mediaErrorResponse(cors: Headers, error: MediaError): Response {
  if (error.status === 403) return errorBody(cors, 403, "forbidden", error.message, error.code);
  if (error.status === 401) return errorBody(cors, 401, "expired", error.message, error.code);
  if (error.status === 404) return errorBody(cors, 404, "not_found", error.message, error.code);
  return errorBody(cors, error.status, error.code, error.message, error.code);
}

function unknownError(cors: Headers, label: string, error: unknown): Response {
  console.error(`[media] ${label}:`, error instanceof Error ? error.message : "unexpected error");
  return errorBody(cors, 500, "internal", "เล่นไฟล์จาก HDD ไม่สำเร็จ กรุณาลองใหม่อีกครั้ง", "internal");
}

function verifyAndReject(
  cors: Headers,
  expectedKind: "video" | "subtitle",
  request: Request,
  deps: MediaHttpDeps,
): { ok: true; id: number; uid: string } | { ok: false; response: Response } {
  const url = new URL(request.url);
  const verified = verifySignedMediaRequest(expectedKind, mediaTokenParams(url), {
    env: deps.env,
    nowMs: deps.nowMs?.(),
  });
  if (!verified.ok) {
    if (verified.reason === "expired") {
      return {
        ok: false,
        response: errorBody(
          cors,
          401,
          "expired",
          expectedKind === "video" ? "ลิงก์เล่นวิดีโอหมดอายุ กรุณาขอใหม่" : "ลิงก์ซับไตเติลหมดอายุ",
          "expired",
        ),
      };
    }
    return {
      ok: false,
      response: errorBody(
        cors,
        403,
        "forbidden",
        expectedKind === "video" ? "ลิงก์เล่นวิดีโอไม่ถูกต้อง" : "ลิงก์ซับไตเติลไม่ถูกต้อง",
        "bad-signature",
      ),
    };
  }
  return { ok: true, id: verified.id, uid: verified.uid };
}

/** POST /api/media/sign — batch sign video + subtitle ids after permission checks. */
export async function handleMediaSign(request: Request, deps: MediaHttpDeps): Promise<Response> {
  const env = deps.env ?? process.env;
  const cors = mediaCorsHeaders(request.headers.get("origin"));
  if (request.method === "OPTIONS") {
    cors.set("access-control-allow-methods", "POST, OPTIONS");
    cors.set("access-control-allow-headers", "Content-Type");
    cors.set("access-control-max-age", "86400");
    return new Response(null, { status: 204, headers: cors });
  }
  if (request.method !== "POST") {
    return errorBody(cors, 405, "method", "ไม่รองรับคำสั่งนี้", "method", { allow: "POST, OPTIONS" });
  }
  try {
    const raw = await request.text();
    if (raw.length > 8192) return errorBody(cors, 413, "too_large", "คำขอใหญ่เกินกำหนด", "too_large");
    let body: { videoId?: unknown; subtitleIds?: unknown };
    try {
      body = JSON.parse(raw || "{}") as { videoId?: unknown; subtitleIds?: unknown };
    } catch {
      return errorBody(cors, 400, "bad_request", "รูปแบบคำขอไม่ถูกต้อง", "bad_request");
    }
    const videoId = Number(body.videoId);
    if (!Number.isInteger(videoId) || videoId <= 0) {
      return errorBody(cors, 400, "bad_request", "ต้องระบุ videoId ของ media source", "bad_request");
    }
    const rawSubs = Array.isArray(body.subtitleIds) ? body.subtitleIds : [];
    if (rawSubs.length > 16) {
      return errorBody(cors, 400, "bad_request", "ระบุซับได้ไม่เกิน 16 รายการต่อครั้ง", "bad_request");
    }
    const subtitleIds: number[] = [];
    for (const value of rawSubs) {
      const id = Number(value);
      if (!Number.isInteger(id) || id <= 0) {
        return errorBody(cors, 400, "bad_request", "subtitleIds ไม่ถูกต้อง", "bad_request");
      }
      if (!subtitleIds.includes(id)) subtitleIds.push(id);
    }

    const sessionUserId = await deps.getSessionUserId(request);
    await enforceLimit(deps, {
      scope: "media-sign",
      request,
      userId: sessionUserId,
      userLimit: envNumber(env, "SIGN_RATE_LIMIT_PER_USER", 30, 1, 10000),
      limit: envNumber(env, "SIGN_RATE_LIMIT_PER_IP", 60, 1, 10000),
      windowSeconds: envNumber(env, "SIGN_RATE_LIMIT_WINDOW_SECONDS", 300, 1, 86400),
    });

    const videoAccess = await authorizeMediaSource(deps.sql, videoId, "video", sessionUserId);
    const subAccess = [];
    for (const subId of subtitleIds) {
      const access = await authorizeMediaSource(deps.sql, subId, "subtitle", sessionUserId);
      if (access.titleId !== videoAccess.titleId || access.episodeId !== videoAccess.episodeId) {
        throw new MediaError(403, "forbidden", "ซับไตเติลไม่ได้ผูกกับตอนนี้");
      }
      subAccess.push(access);
    }

    const ttlSeconds = signUrlTtlSeconds(env);
    const nowMs = deps.nowMs?.() ?? Date.now();
    const viewerId = sessionUserId ?? "";
    const video = buildSignedMediaUrl("video", videoId, viewerId, { env, ttlSeconds, nowMs });
    if (!video.url) {
      return errorBody(cors, 503, "sign-config", "ยังไม่ได้ตั้งค่า STREAM_SIGNING_SECRET สำหรับเซ็นลิงก์", "sign-config");
    }
    const subtitles = subAccess.map((access) => {
      const signed = buildSignedMediaUrl("subtitle", access.mediaId, viewerId, { env, ttlSeconds, nowMs });
      return { mediaSourceId: access.mediaId, url: signed.url, expiresAt: signed.expiresAt };
    });
    if (subtitles.some((s) => !s.url)) {
      return errorBody(cors, 503, "sign-config", "ยังไม่ได้ตั้งค่า STREAM_SIGNING_SECRET สำหรับเซ็นลิงก์", "sign-config");
    }
    return json(
      {
        ok: true,
        ttlSeconds,
        url: video.url,
        expiresAt: video.expiresAt,
        videoId,
        subtitles,
      },
      200,
      cors,
    );
  } catch (error) {
    if (error instanceof RateLimitError) return rateLimited(cors, error);
    if (error instanceof MediaError) return mediaErrorResponse(cors, error);
    return unknownError(cors, "sign", error);
  }
}

/** GET/HEAD /api/media/stream — signed Range streaming from the router HDD. */
export async function handleMediaStream(request: Request, deps: MediaHttpDeps): Promise<Response> {
  const env = deps.env ?? process.env;
  const cors = mediaCorsHeaders(request.headers.get("origin"));
  if (request.method === "OPTIONS") {
    cors.set("access-control-allow-methods", "GET, HEAD, OPTIONS");
    cors.set("access-control-allow-headers", "Range, Content-Type");
    cors.set("access-control-max-age", "86400");
    return new Response(null, { status: 204, headers: cors });
  }
  if (request.method !== "GET" && request.method !== "HEAD") {
    return errorBody(cors, 405, "method", "ไม่รองรับคำสั่งนี้", "method", { allow: "GET, HEAD, OPTIONS" });
  }
  try {
    const verified = verifyAndReject(cors, "video", request, deps);
    if (!verified.ok) return verified.response;
    const sessionUserId = await deps.getSessionUserId(request);
    if (verified.uid && sessionUserId !== verified.uid) {
      return errorBody(cors, 403, "forbidden", "ลิงก์นี้ไม่ใช่ของบัญชีที่กำลังใช้งาน กรุณาเปิดหนังอีกครั้ง", "viewer-mismatch");
    }
    await enforceLimit(deps, {
      scope: "media-smb-stream",
      request,
      userId: sessionUserId,
      userLimit: envNumber(env, "MEDIA_RATE_LIMIT_PER_MIN", 1200, 60, 20000) * 2,
      limit: envNumber(env, "MEDIA_RATE_LIMIT_PER_MIN", 1200, 60, 20000),
      windowSeconds: 60,
    });
    const access = await authorizeMediaSource(deps.sql, verified.id, "video", sessionUserId);
    await requireSmbConfig(deps.sql);
    const range = request.headers.get("range");
    if (range && range.length > 100) {
      cors.set("content-range", "bytes */*");
      return new Response(null, { status: 416, headers: cors });
    }
    const stat = await statSmbFile(deps.sql, access.smbPath, { mime: access.mime });
    const size = stat.size;
    const mime = access.mime || smbMimeFor(access.fileName || access.smbPath) || "application/octet-stream";
    const selection = selectRange(range, size);
    if (selection === "invalid" || size <= 0) {
      cors.set("content-range", `bytes */${size}`);
      return new Response(null, { status: 416, headers: cors });
    }
    const start = selection?.start ?? 0;
    const end = selection?.end ?? Math.max(0, size - 1);
    const status = selection ? 206 : 200;
    cors.set("content-type", mime);
    cors.set("accept-ranges", "bytes");
    cors.set("content-length", String(end - start + 1));
    if (selection) cors.set("content-range", `bytes ${start}-${end}/${size}`);
    cors.set("cache-control", "private, max-age=0, must-revalidate");
    cors.set("content-disposition", "inline");
    if (request.method === "HEAD") return new Response(null, { status, headers: cors });

    const acquire =
      deps.acquireSlot ??
      ((key: string, max: number) => {
        const slot = defaultSlots.acquire(key, max);
        return slot;
      });
    const userId = sessionUserId;
    const ipKey = deps.ipKey?.(request) ?? defaultIpKey(request);
    const releaseSlot = acquire(`media-smb-user:${userId ?? ipKey}`, envNumber(env, "MEDIA_MAX_CONCURRENT_PER_USER", 3, 1, 20));
    const releaseIp = acquire(`media-conn:${ipKey}`, envNumber(env, "MEDIA_MAX_CONCURRENT_PER_IP", 24, 4, 500));
    if (!releaseSlot || !releaseIp) {
      releaseSlot?.();
      releaseIp?.();
      return errorBody(cors, 429, "rate_limited", "มีการเล่นวิดีโอพร้อมกันมากเกินไป กรุณารอสักครู่แล้วลองใหม่", "rate_limited", {
        "retry-after": "5",
      });
    }
    let slotReleased = false;
    const releaseAll = () => {
      if (slotReleased) return;
      slotReleased = true;
      releaseSlot();
      releaseIp();
    };
    let opened: Awaited<ReturnType<typeof openSmbReadStream>>;
    try {
      opened = await openSmbReadStream(deps.sql, access.smbPath, start, end);
    } catch (error) {
      releaseAll();
      throw error;
    }
    const node = opened.node;
    const idleMs = envNumber(env, "SMB_TIMEOUT_MS", 5000, 1000, 15000);
    let idle: ReturnType<typeof setTimeout> | null = null;
    let closed = false;
    let released = false;
    const onAbort = () => {
      if (closed) return;
      closed = true;
      node.destroy();
      release();
    };
    const release = () => {
      if (released) return;
      released = true;
      if (idle) clearTimeout(idle);
      request.signal?.removeEventListener("abort", onAbort);
      opened.release();
      releaseAll();
    };
    if (request.signal) {
      if (request.signal.aborted) onAbort();
      else request.signal.addEventListener("abort", onAbort, { once: true });
    }
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        const arm = () => {
          if (idle) clearTimeout(idle);
          idle = setTimeout(() => {
            if (closed) return;
            closed = true;
            node.destroy();
            release();
            try {
              controller.error(new MediaError(504, "smb-timeout", "ไฟล์บน HDD ตอบสนองช้า/หาย กรุณากดเล่นอีกครั้ง"));
            } catch {
              /* stream already closed */
            }
          }, idleMs);
        };
        arm();
        node.on("data", (chunk: Buffer | string) => {
          if (closed) return;
          arm();
          const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
          try {
            controller.enqueue(new Uint8Array(buf));
            if ((controller.desiredSize ?? 1) <= 0) node.pause();
          } catch {
            closed = true;
            node.destroy();
            release();
          }
        });
        node.once("end", () => {
          if (closed) return;
          closed = true;
          release();
          try {
            controller.close();
          } catch {
            /* already closed */
          }
        });
        node.once("error", () => {
          if (closed) return;
          closed = true;
          release();
          try {
            controller.error(new MediaError(503, "smb-read", "เชื่อมต่อ HDD ขาดหายระหว่างเล่น ตรวจ HDD แล้วกดเล่นอีกครั้ง"));
          } catch {
            /* already errored */
          }
        });
        node.once("close", () => {
          if (!closed) {
            closed = true;
            release();
          }
        });
      },
      pull() {
        if (!closed) node.resume();
      },
      cancel() {
        closed = true;
        node.destroy();
        release();
      },
    });
    return new Response(stream, { status, headers: cors });
  } catch (error) {
    if (error instanceof RateLimitError) return rateLimited(cors, error);
    if (error instanceof MediaError) return mediaErrorResponse(cors, error);
    return unknownError(cors, "stream", error);
  }
}

/** GET/HEAD /api/media/subtitle — signed SRT/ASS/VTT converted to WebVTT. */
export async function handleMediaSubtitle(request: Request, deps: MediaHttpDeps): Promise<Response> {
  const cors = mediaCorsHeaders(request.headers.get("origin"));
  if (request.method !== "GET" && request.method !== "HEAD") {
    return errorBody(cors, 405, "method", "ไม่รองรับคำสั่งนี้", "method", { allow: "GET, HEAD" });
  }
  try {
    const verified = verifyAndReject(cors, "subtitle", request, deps);
    if (!verified.ok) return verified.response;
    const sessionUserId = await deps.getSessionUserId(request);
    if (verified.uid && sessionUserId !== verified.uid) {
      return errorBody(cors, 403, "forbidden", "ลิงก์นี้ไม่ใช่ของบัญชีที่กำลังใช้งาน", "viewer-mismatch");
    }
    await enforceLimit(deps, {
      scope: "media-subtitle",
      request,
      userId: sessionUserId,
      limit: envNumber(deps.env ?? process.env, "MEDIA_SUBTITLE_RATE_LIMIT_PER_MIN", 600, 30, 20000),
      userLimit: envNumber(deps.env ?? process.env, "MEDIA_SUBTITLE_RATE_LIMIT_PER_MIN", 600, 30, 20000) * 2,
      windowSeconds: 60,
    });
    const access = await authorizeMediaSource(deps.sql, verified.id, "subtitle", sessionUserId);
    await requireSmbConfig(deps.sql);
    const raw = await readSmbTextFile(deps.sql, access.smbPath, 2 * 1024 * 1024);
    const vtt = subtitlesToVtt(raw);
    cors.set("x-content-type-options", "nosniff");
    cors.set("cache-control", "private, max-age=0, must-revalidate");
    cors.set("content-type", "text/vtt; charset=utf-8");
    cors.set("content-length", String(Buffer.byteLength(vtt, "utf8")));
    return new Response(request.method === "HEAD" ? null : vtt, { status: 200, headers: cors });
  } catch (error) {
    if (error instanceof RateLimitError) return rateLimited(cors, error);
    if (error instanceof MediaError) return mediaErrorResponse(cors, error);
    return unknownError(cors, "subtitle", error);
  }
}

/** Simple in-process concurrency limiter (same semantics as rate-limit-core). */
const defaultSlots = (() => {
  const active = new Map<string, number>();
  const waiters = new Map<string, (() => void)[]>();
  return {
    acquire(key: string, max: number): (() => void) | null {
      const count = active.get(key) ?? 0;
      if (count >= max) return null;
      active.set(key, count + 1);
      let released = false;
      return () => {
        if (released) return;
        released = true;
        active.set(key, Math.max(0, (active.get(key) ?? 1) - 1));
        const list = waiters.get(key);
        if (list && list.length === 0) waiters.delete(key);
      };
    },
  };
})();
