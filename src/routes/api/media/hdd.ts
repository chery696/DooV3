import { createFileRoute } from "@tanstack/react-router";
import { getSql } from "@/lib/db";
import {
  buildRedirect,
  hddSettings,
  mediaCorsHeaders,
  openLocalMedia,
  proxyRemoteMedia,
} from "@/lib/media/hdd.server";
import { isImageFile, sanitizeHddKey } from "@/lib/media/source";
import { createPlayableCache, playableCacheTtlMs } from "@/lib/media/playable-cache";
import {
  RateLimitError,
  acquireConcurrencySlot,
  clientIpKey,
  enforceRequestMemoryRateLimit,
  rateLimitHeaders,
} from "@/lib/security/rate-limit.server";
import { logServerError } from "@/lib/resilience.server";

/** One cache per server process; a Range request reads it instead of the database. */
const playableKeys = createPlayableCache({ ttlMs: playableCacheTtlMs() });

function envNumber(key: string, fallback: number, min: number, max: number): number {
  const value = Number((process.env[key] ?? "").trim() || fallback);
  if (!Number.isFinite(value)) return fallback;
  return Math.min(Math.max(Math.floor(value), min), max);
}

/**
 * Play a file from the router HDD.
 *
 * The key is a path relative to the configured HDD folder, never a server path.
 * A key plays only when a published episode references it (or it is a stored
 * cover image). Range requests return 206 with `Content-Range`, so the browser
 * can seek. Requests are rate-limited per client IP and concurrent streams per
 * IP are capped, so a misbehaving client cannot hold the server's file handles
 * or bandwidth forever.
 */
function jsonError(cors: Headers, status: number, message: string, extra?: Record<string, string>): Response {
  const headers = new Headers(cors);
  headers.set("content-type", "application/json; charset=utf-8");
  headers.set("cache-control", "no-store");
  for (const [key, value] of Object.entries(extra ?? {})) headers.set(key, value);
  return new Response(JSON.stringify({ ok: false, error: message }), { status, headers });
}

function rateLimitResponse(cors: Headers, error: RateLimitError): Response {
  const headers = new Headers(cors);
  for (const [key, value] of rateLimitHeaders(error)) headers.set(key, value);
  headers.set("content-type", "application/json; charset=utf-8");
  return new Response(
    JSON.stringify({ ok: false, error: error.message, code: "rate_limited" }),
    { status: 429, headers },
  );
}

/** Release a concurrency slot when the response body finishes, errors or is cancelled. */
function withConcurrencySlot(response: Response, release: () => void): Response {
  if (!response.body) {
    release();
    return response;
  }
  const reader = response.body.getReader();
  let released = false;
  const done = () => {
    if (released) return;
    released = true;
    release();
  };
  const stream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { done: end, value } = await reader.read();
        if (end) {
          done();
          controller.close();
          return;
        }
        if (value) controller.enqueue(value);
      } catch (err) {
        done();
        controller.error(err);
      }
    },
    cancel(reason) {
      done();
      return reader.cancel(reason).catch(() => undefined);
    },
  });
  return new Response(stream, {
    status: response.status,
    statusText: response.statusText,
    headers: response.headers,
  });
}

async function isPlayable(key: string): Promise<boolean> {
  // A cover or generated share card is public by key (image extensions only);
  // a video needs a published episode.
  if (key.startsWith("posters/") || key.startsWith("og/")) return isImageFile(key);
  return playableKeys.remember(key, () => hasPublishedEpisode(key));
}

async function hasPublishedEpisode(key: string): Promise<boolean> {
  try {
    const sql = await getSql();
    const rows = await sql<{ ok: number }>`
      select 1 as ok
      from episodes e join titles t on t.id = e.title_id
      where (e.hdd_key = ${key} or e.storage_key = ${key}) and t.status = 'published'
      limit 1
    `;
    return rows.length > 0;
  } catch (err) {
    logServerError("media playable lookup failed", err);
    return false;
  }
}

async function handle(request: Request, cors: Headers): Promise<Response> {
  if (request.method === "OPTIONS") {
    cors.set("access-control-allow-methods", "GET, HEAD, OPTIONS");
    cors.set("access-control-allow-headers", "Range, Content-Type");
    cors.set("access-control-max-age", "86400");
    return new Response(null, { status: 204, headers: cors });
  }

  const url = new URL(request.url);
  const get = request.method === "GET" || request.method === "HEAD";
  if (!get) return jsonError(cors, 405, "ไม่รองรับคำสั่งนี้", { allow: "GET, HEAD, OPTIONS" });

  // Normal viewing sends a small number of Range requests per minute; this
  // generous per-IP ceiling only trips floods/abuse.
  enforceRequestMemoryRateLimit(
    "media-stream",
    envNumber("MEDIA_RATE_LIMIT_PER_MIN", 1200, 60, 20000),
    60,
    { request },
  );

  const key = sanitizeHddKey(url.searchParams.get("key"));
  if (!key) {
    enforceRequestMemoryRateLimit("media-invalid", 120, 60, { request });
    return jsonError(cors, 400, "ไม่พบไฟล์นี้");
  }
  if (!(await isPlayable(key))) {
    enforceRequestMemoryRateLimit("media-miss", 240, 60, { request });
    return jsonError(cors, 404, "ไม่พบไฟล์นี้");
  }

  const range = request.headers.get("range");
  if (range && range.length > 100) {
    cors.set("content-range", "bytes */*");
    return new Response(null, { status: 416, headers: cors });
  }
  const head = request.method === "HEAD";
  const releaseSlot = head
    ? null
    : acquireConcurrencySlot(
        `media-conn:${clientIpKey(request)}`,
        envNumber("MEDIA_MAX_CONCURRENT_PER_IP", 24, 4, 500),
      );
  if (!head && !releaseSlot) {
    return jsonError(cors, 429, "มีการเล่นวิดีโอพร้อมกันมากเกินไป กรุณารอสักครู่แล้วลองใหม่", {
      "retry-after": "5",
    });
  }
  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    releaseSlot?.();
  };

  let local: Awaited<ReturnType<typeof openLocalMedia>> = null;
  try {
    local = await openLocalMedia(key, range, { head });
  } catch {
    release();
    cors.set("content-range", "bytes */*");
    return new Response(null, { status: 416, headers: cors });
  }

  if (local) {
    cors.set("content-type", local.mime);
    // Generated share cards never change under the same key+version, so social
    // crawlers and browsers may keep them for a year.
    cors.set(
      "cache-control",
      key.startsWith("og/") ? "public, max-age=31536000, immutable" : "private, max-age=0, must-revalidate",
    );
    if (local.status === 206) {
      cors.set("content-range", `bytes ${local.start}-${local.end}/${local.size}`);
    }
    cors.set("content-length", String(local.status === 206 ? local.end - local.start + 1 : local.size));
    const response = new Response(head ? null : local.stream, { status: local.status, headers: cors });
    if (head || !local.stream) {
      release();
      return response;
    }
    return withConcurrencySlot(response, release);
  }

  const settings = hddSettings();
  if (!settings) {
    release();
    return jsonError(cors, 503, "ยังไม่ได้เชื่อมต่อ HDD");
  }

  if (settings.baseUrl && settings.playbackMode === "redirect") {
    const target = buildRedirect(key);
    if (target) {
      release();
      cors.set("cache-control", "no-store");
      cors.set("location", target);
      return new Response(null, { status: 302, headers: cors });
    }
  }

  const proxied = await proxyRemoteMedia(key, range, request.headers.get("origin"));
  if (proxied) {
    if (head || !proxied.body) {
      release();
      return head ? new Response(null, { status: proxied.status, headers: proxied.headers }) : proxied;
    }
    return withConcurrencySlot(proxied, release);
  }

  release();
  return jsonError(cors, 502, "เชื่อมต่อ HDD ไม่ได้ ลองใหม่หรือใช้ลิงก์สำรอง");
}

/** Every method gets the same clean JSON error shape. */
async function safeHandle(request: Request): Promise<Response> {
  const cors = mediaCorsHeaders(request.headers.get("origin"));
  try {
    return await handle(request, cors);
  } catch (err) {
    if (err instanceof RateLimitError) return rateLimitResponse(cors, err);
    logServerError("media hdd route failed", err);
    return jsonError(cors, 500, "เล่นไฟล์ไม่สำเร็จ กรุณาลองใหม่อีกครั้ง");
  }
}

export const Route = createFileRoute("/api/media/hdd")({
  server: {
    handlers: {
      GET: ({ request }) => safeHandle(request),
      HEAD: ({ request }) => safeHandle(request),
      OPTIONS: ({ request }) => safeHandle(request),
    },
  },
});
