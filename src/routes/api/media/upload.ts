import { createFileRoute } from "@tanstack/react-router";
import { getSql } from "@/lib/db";
import { mediaErrorResponse, requireAdminRequest } from "@/lib/media/guard.server";
import { maybeCleanupStaleUploads } from "@/lib/media/cleanup.server";
import { MediaError } from "@/lib/media/errors";
import { hddPlaybackUrl } from "@/lib/media/source";
import {
  appendChunk,
  cancelUpload,
  finishUpload,
  isValidUploadId,
  startUpload,
  storePoster,
  uploadLimits,
} from "@/lib/media/upload.server";
import {
  enforceMemoryRateLimit,
  enforceRateLimit,
} from "@/lib/security/rate-limit.server";

/** Largest cover the poster action reads into memory, plus one byte of slack. */
const POSTER_MAX_BYTES = 2 * 1024 * 1024;
/** `start` accepts a tiny JSON metadata document only. */
const START_MAX_BYTES = 16 * 1024;

/**
 * Read a request body with a hard cap. It never buffers more than `maxBytes`,
 * even when the client omits/distorts `Content-Length` or uses chunked
 * transfer encoding.
 */
async function readBodyLimited(request: Request, maxBytes: number): Promise<Buffer> {
  const declared = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(declared) && declared > maxBytes) {
    throw new MediaError(413, "size", "ข้อมูลที่ส่งมามีขนาดใหญ่เกินกำหนด");
  }
  if (!request.body) return Buffer.alloc(0);
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => undefined);
      throw new MediaError(413, "size", "ข้อมูลที่ส่งมามีขนาดใหญ่เกินกำหนด");
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks.map((chunk) => Buffer.from(chunk)));
}

/**
 * Chunked upload endpoint. Admin + finished 2FA only.
 *
 *   POST   ?action=start    { filename, mime, bytes, episodeId }
 *   PUT    ?action=chunk&id=…&offset=…   raw bytes
 *   POST   ?action=complete&id=…         finalize, move to HDD
 *   POST   ?action=poster&filename=…     raw image bytes, EXIF stripped
 *   DELETE ?id=…                         cancel and remove the temp file
 */
async function handle(request: Request): Promise<Response> {
  const admin = await requireAdminRequest(request);
  const sql = await getSql();
  const url = new URL(request.url);
  const action = url.searchParams.get("action") ?? "start";
  const json = (body: unknown, status = 200) =>
    Response.json(body, { status, headers: { "cache-control": "no-store" } });

  if (request.method === "DELETE") {
    const id = url.searchParams.get("id") ?? "";
    if (!id || !isValidUploadId(id)) throw new MediaError(400, "id", "ไม่พบรหัสงานอัปโหลด");
    await enforceRateLimit(sql, `upload-cancel:${admin.userId}`, 120, 60);
    await cancelUpload({ id, userId: admin.userId });
    return json({ ok: true });
  }

  if (request.method === "PUT" || action === "chunk") {
    const id = url.searchParams.get("id") ?? "";
    if (!id || !isValidUploadId(id)) throw new MediaError(400, "id", "ไม่พบรหัสงานอัปโหลด");
    const offset = Number(url.searchParams.get("offset") ?? "0");
    const declared = Number(request.headers.get("content-length") ?? "0") || 0;
    const limits = uploadLimits();
    if (declared > limits.chunkBytes + 1024 * 1024) {
      throw new MediaError(413, "chunk", `ชิ้นไฟล์ใหญ่เกิน ${Math.floor(limits.chunkBytes / 1048576)} MB`);
    }
    enforceMemoryRateLimit(`upload-chunk:${admin.userId}`, 1800, 60);
    const result = await appendChunk({
      id,
      userId: admin.userId,
      offset: Number.isFinite(offset) ? offset : -1,
      declaredBytes: declared,
      body: request.body,
    });
    return json({ ok: true, received: result.received });
  }

  if (action === "start") {
    // Opportunistic housekeeping: closes idle sessions and their temp files at
    // most once per ten minutes. It never blocks the upload.
    maybeCleanupStaleUploads();
    await enforceRateLimit(sql, `upload-start:${admin.userId}`, 300, 600);
    const buffer = await readBodyLimited(request, START_MAX_BYTES);
    type StartBody = { filename?: string; mime?: string; bytes?: number; episodeId?: number };
    let body: StartBody | null = null;
    try {
      const parsed: unknown = JSON.parse(buffer.toString("utf8"));
      body = parsed && typeof parsed === "object" ? (parsed as StartBody) : null;
    } catch {
      body = null;
    }
    if (!body || typeof body !== "object") {
      throw new MediaError(400, "body", "ข้อมูลอัปโหลดไม่ถูกต้อง");
    }
    const started = await startUpload({
      userId: admin.userId,
      filename: String(body.filename ?? ""),
      mime: String(body.mime ?? ""),
      bytes: Number(body.bytes),
      episodeId: Number(body.episodeId),
    });
    return json({ ok: true, ...started });
  }

  if (action === "complete") {
    const id = url.searchParams.get("id") ?? "";
    if (!id || !isValidUploadId(id)) throw new MediaError(400, "id", "ไม่พบรหัสงานอัปโหลด");
    await enforceRateLimit(sql, `upload-complete:${admin.userId}`, 300, 600);
    const done = await finishUpload({ id, userId: admin.userId });
    return json({ ok: true, episodeId: done.episodeId, key: done.key, url: hddPlaybackUrl(done.key) });
  }

  if (action === "poster") {
    await enforceRateLimit(sql, `upload-poster:${admin.userId}`, 60, 600);
    const buffer = await readBodyLimited(request, POSTER_MAX_BYTES);
    const filename = url.searchParams.get("filename") ?? "poster.jpg";
    const stored = await storePoster({ userId: admin.userId, filename, buffer });
    return json({ ok: true, url: hddPlaybackUrl(stored.key), bytes: stored.bytes, removed: stored.removed });
  }

  throw new MediaError(400, "action", "ไม่รู้จักคำสั่งนี้");
}

/** Every method gets the same JSON error shape, so the client has one path. */
async function safeHandle(request: Request): Promise<Response> {
  try {
    return await handle(request);
  } catch (error) {
    return mediaErrorResponse(error);
  }
}

export const Route = createFileRoute("/api/media/upload")({
  server: {
    handlers: {
      POST: ({ request }) => safeHandle(request),
      PUT: ({ request }) => safeHandle(request),
      DELETE: ({ request }) => safeHandle(request),
    },
  },
});
