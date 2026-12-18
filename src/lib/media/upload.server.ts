/**
 * Chunked upload (server-only).
 *
 * A file arrives in fixed-size chunks. Each chunk is appended to a temp file on
 * disk, so a multi-GB film never sits in RAM. Before the first byte is written
 * the server checks the free space, the extension and the MIME type. When the
 * last chunk arrives the file moves to the router HDD (WebDAV) or the mounted
 * disk, the episode row is updated, and the temp file is deleted.
 */
import { createWriteStream } from "node:fs";
import { mkdir, open, stat, statfs, unlink } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import path from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { getSql } from "@/lib/db";
import { MediaError } from "./errors";
import { stripImageMetadata } from "./image";
import { isImageFile, sanitizeHddKey } from "./source";
import { hddStatus, persistUpload } from "./hdd.server";
import { beginUploadWrite } from "./upload-lock";
import { isValidUploadId, validateUploadMeta } from "./upload-validation";

export { isValidUploadId, validateUploadMeta } from "./upload-validation";

export { MediaError } from "./errors";

export type UploadLimits = {
  dir: string;
  maxBytes: number;
  chunkBytes: number;
  minFreeBytes: number;
  target: "hdd" | "local";
};

function num(env: Record<string, string | undefined>, key: string, fallback: number, min: number, max: number) {
  const value = Number((env[key] ?? "").trim() || fallback);
  if (!Number.isFinite(value)) return fallback;
  return Math.min(Math.max(Math.floor(value), min), max);
}

export function uploadLimits(env: Record<string, string | undefined> = process.env): UploadLimits {
  const status = hddStatus(env);
  const tempDir = (env.UPLOAD_TEMP_DIR ?? "").trim();
  return {
    dir: tempDir ? path.resolve(tempDir) : path.join(tmpdir(), "chemstream-uploads", "tmp"),
    maxBytes: num(env, "UPLOAD_MAX_MB", 4096, 1, 102400) * 1024 * 1024,
    chunkBytes: num(env, "UPLOAD_CHUNK_MB", 8, 1, 64) * 1024 * 1024,
    minFreeBytes: num(env, "UPLOAD_MIN_FREE_MB", 512, 0, 102400) * 1024 * 1024,
    target: status.uploadTarget === "hdd" && status.configured ? "hdd" : "local",
  };
}

/** Free space on the volume that holds `dir`. Best effort: null when unknown. */
export async function freeDiskBytes(dir: string): Promise<number | null> {
  try {
    await mkdir(dir, { recursive: true });
    const info = await statfs(dir);
    return Number(info.bavail) * Number(info.bsize);
  } catch {
    return null;
  }
}

export function uploadTempPath(id: string, dir: string): string {
  if (!isValidUploadId(id)) {
    throw new MediaError(400, "id", "รหัสงานอัปโหลดไม่ถูกต้อง");
  }
  return path.join(dir, `${id}.part`);
}

/** Read the video length in whole minutes with ffprobe. Best effort: null when unavailable. */
async function probeDurationMinutes(filePath: string): Promise<number | null> {
  try {
    const { spawnSync } = await import("node:child_process");
    const bin = (process.env.FFPROBE_PATH ?? "").trim() || "ffprobe";
    const result = spawnSync(
      bin,
      ["-v", "error", "-show_entries", "format=duration", "-of", "default=nw=1:nk=1", filePath],
      { timeout: 8000, encoding: "utf8" },
    );
    if (result.status !== 0) return null;
    const seconds = Number(String(result.stdout ?? "").trim());
    if (!Number.isFinite(seconds) || seconds <= 0) return null;
    return Math.max(1, Math.ceil(seconds / 60));
  } catch {
    return null;
  }
}

export type UploadSession = {
  id: string;
  received: number;
  totalBytes: number;
  chunkBytes: number;
  filename: string;
};

export async function startUpload(input: {
  userId: string;
  filename: string;
  mime: string;
  bytes: number;
  episodeId: number;
}): Promise<UploadSession> {
  const limits = uploadLimits();
  const meta = validateUploadMeta({ ...input, limits });
  const sql = await getSql();
  const episode = await sql<{ id: number }>`
    select id from episodes where id = ${input.episodeId}
  `;
  if (!episode[0]) throw new MediaError(404, "episode", "ไม่พบตอนที่จะผูกไฟล์");

  // Bound concurrent open sessions per admin so a flood of `start` calls cannot
  // reserve disk/temp files indefinitely. Stale sessions are cleaned separately.
  const openSessions = await sql<{ n: number }>`
    select count(*)::int as n from upload_chunks
    where user_id = ${input.userId} and status = 'open' and updated_at > now() - interval '6 hours'
  `;
  if (Number(openSessions[0]?.n ?? 0) >= 10) {
    throw new MediaError(
      429,
      "too-many-uploads",
      "มีงานอัปโหลดค้างอยู่หลายงาน กรุณารอหรือยกเลิกงานเก่าก่อนเริ่มไฟล์ใหม่",
    );
  }

  const free = await freeDiskBytes(limits.dir);
  if (free !== null && free < input.bytes + limits.minFreeBytes) {
    throw new MediaError(507, "disk", "พื้นที่ว่างบนเซิร์ฟเวอร์ไม่พอสำหรับไฟล์นี้");
  }

  const id = randomUUID();
  await mkdir(limits.dir, { recursive: true });
  // Claim the id in the database before the file exists, so the cleanup job can
  // never see an unowned temp file. A chunk append creates the file if it is
  // missing, so a touch failure is recoverable.
  await sql`
    insert into upload_chunks (id, user_id, filename, mime, total_bytes, received_bytes, episode_id, target, status)
    values (${id}, ${input.userId}, ${meta.filename}, ${meta.mime}, ${input.bytes}, 0, ${input.episodeId}, ${limits.target}, 'open')
  `;
  const release = beginUploadWrite(id);
  try {
    const handle = await open(uploadTempPath(id, limits.dir), "w");
    await handle.close();
  } catch (error) {
    await sql`
      update upload_chunks set status = 'error', error = 'temp create failed', updated_at = now()
      where id = ${id}
    `;
    if (error instanceof MediaError) throw error;
    throw new MediaError(500, "temp", "สร้างไฟล์ชั่วคราวไม่สำเร็จ");
  } finally {
    release();
  }
  return {
    id,
    received: 0,
    totalBytes: input.bytes,
    chunkBytes: limits.chunkBytes,
    filename: meta.filename,
  };
}

type ChunkRow = {
  id: string;
  user_id: string;
  mime: string;
  filename: string;
  total_bytes: number;
  received_bytes: number;
  episode_id: number | null;
  status: string;
};

export async function appendChunk(input: {
  id: string;
  userId: string;
  offset: number;
  declaredBytes: number;
  body: ReadableStream<Uint8Array> | null;
}): Promise<{ received: number }> {
  const limits = uploadLimits();
  if (!isValidUploadId(input.id)) throw new MediaError(400, "id", "รหัสงานอัปโหลดไม่ถูกต้อง");
  if (!Number.isFinite(input.declaredBytes) || input.declaredBytes < 0) {
    throw new MediaError(400, "size", "ขนาดชิ้นไฟล์ไม่ถูกต้อง");
  }
  const sql = await getSql();
  const rows = await sql<ChunkRow>`
    select id, user_id, mime, filename, total_bytes, received_bytes, episode_id, status
    from upload_chunks where id = ${input.id} and user_id = ${input.userId}
  `;
  const row = rows[0];
  if (!row) throw new MediaError(404, "session", "ไม่พบงานอัปโหลดนี้");
  if (row.status !== "open") throw new MediaError(409, "closed", "งานอัปโหลดนี้ปิดแล้ว");
  const received = Number(row.received_bytes);
  const total = Number(row.total_bytes);
  if (input.offset !== received) {
    throw new MediaError(409, "offset", `ตำแหน่งชิ้นไม่ตรง (ต้องเริ่มที่ ${received})`);
  }
  if (!input.body) throw new MediaError(400, "body", "ไม่พบข้อมูลชิ้นไฟล์");
  if (input.declaredBytes > limits.chunkBytes + 1024 * 1024) {
    throw new MediaError(413, "chunk", `ชิ้นไฟล์ใหญ่เกิน ${Math.floor(limits.chunkBytes / 1048576)} MB`);
  }
  if (received >= total) {
    throw new MediaError(409, "complete", "ไฟล์ครบแล้ว กดเสร็จสิ้นเพื่อบันทึก");
  }

  // Claim this offset. The heartbeat also tells the cleanup job that bytes are
  // about to land, and the `received_bytes` guard stops two chunks from
  // appending the same offset twice.
  const claimed = await sql<{ id: string }>`
    update upload_chunks set updated_at = now()
    where id = ${input.id} and status = 'open' and received_bytes = ${received}
    returning id
  `;
  if (!claimed[0]) {
    throw new MediaError(409, "conflict", "งานนี้กำลังถูกเขียนจากที่อื่น ส่งชิ้นนี้อีกครั้ง");
  }

  let written = 0;
  const counter = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      written += chunk.length;
      if (written > limits.chunkBytes + 1024 * 1024) {
        callback(new MediaError(413, "chunk", "ชิ้นไฟล์ใหญ่เกินกำหนด"));
        return;
      }
      callback(null, chunk);
    },
  });

  const temp = uploadTempPath(input.id, limits.dir);
  const release = beginUploadWrite(input.id);
  try {
    await pipeline(
      Readable.fromWeb(input.body as Parameters<typeof Readable.fromWeb>[0]),
      counter,
      createWriteStream(temp, { flags: "a" }),
    );
  } catch (error) {
    await sql`
      update upload_chunks set status = 'error', error = 'chunk write failed', updated_at = now()
      where id = ${input.id} and status = 'open'
    `;
    await unlink(temp).catch(() => undefined);
    if (error instanceof MediaError) throw error;
    throw new MediaError(500, "write", "เขียนไฟล์ไม่สำเร็จ");
  } finally {
    release();
  }

  const next = received + written;
  if (next > total) {
    await sql`
      update upload_chunks set status = 'error', error = 'size mismatch', updated_at = now()
      where id = ${input.id} and status = 'open'
    `;
    await unlink(temp).catch(() => undefined);
    throw new MediaError(400, "size", "ข้อมูลมากกว่าขนาดไฟล์ที่แจ้งไว้");
  }
  // The cleanup job may have closed the session while the bytes were in flight.
  // Refuse the chunk then, so the client restarts instead of losing data quietly.
  const saved = await sql<{ id: string }>`
    update upload_chunks set received_bytes = ${next}, updated_at = now()
    where id = ${input.id} and status = 'open' and received_bytes = ${received}
    returning id
  `;
  if (!saved[0]) {
    await unlink(temp).catch(() => undefined);
    throw new MediaError(409, "closed", "งานอัปโหลดนี้ปิดแล้ว เริ่มอัปโหลดใหม่");
  }
  return { received: next };
}

export async function finishUpload(input: { id: string; userId: string }): Promise<{ key: string; episodeId: number }> {
  const limits = uploadLimits();
  if (!isValidUploadId(input.id)) throw new MediaError(400, "id", "รหัสงานอัปโหลดไม่ถูกต้อง");
  const sql = await getSql();
  const rows = await sql<ChunkRow>`
    select id, user_id, mime, filename, total_bytes, received_bytes, episode_id, status
    from upload_chunks where id = ${input.id} and user_id = ${input.userId}
  `;
  const row = rows[0];
  if (!row) throw new MediaError(404, "session", "ไม่พบงานอัปโหลดนี้");
  if (row.status !== "open") throw new MediaError(409, "closed", "งานอัปโหลดนี้ปิดแล้ว");
  if (!row.episode_id) throw new MediaError(400, "episode", "งานอัปโหลดนี้ไม่ได้ผูกกับตอน");

  const temp = uploadTempPath(input.id, limits.dir);
  const release = beginUploadWrite(input.id);
  let size = 0;
  let storedKey = "";
  let durationMinutes: number | null = null;
  try {
    // Re-read under the guard: the cleanup job skips a busy id, so the file
    // cannot disappear between this check and the move.
    const fresh = await sql<{ status: string }>`
      select status from upload_chunks where id = ${input.id}
    `;
    if (fresh[0]?.status !== "open") {
      throw new MediaError(409, "closed", "งานอัปโหลดนี้ปิดแล้ว");
    }
    try {
      size = (await stat(temp)).size;
    } catch {
      throw new MediaError(410, "temp", "ไฟล์ชั่วคราวหายไป เริ่มอัปโหลดใหม่");
    }
    if (size !== Number(row.total_bytes)) {
      throw new MediaError(400, "incomplete", "ไฟล์ยังไม่ครบ ตรวจจำนวนไบต์ก่อนกดเสร็จสิ้น");
    }
    durationMinutes = await probeDurationMinutes(temp);

    const stored = await persistUpload(temp, row.filename, { kind: "video" }).catch(() => null);
    if (!stored) throw new MediaError(502, "hdd", "บันทึกไฟล์ลง HDD ไม่สำเร็จ ตรวจการเชื่อมต่อ HDD");
    await unlink(temp).catch(() => undefined);
    storedKey = stored.key;
  } finally {
    release();
  }

  const key = sanitizeHddKey(storedKey);
  if (!key) throw new MediaError(500, "key", "บันทึกไฟล์แล้วแต่ที่อยู่ไฟล์ไม่ถูกต้อง");

  await sql.transaction(async (tx) => {
    await tx`
      update episodes set
        source_type = 'upload', hdd_key = ${key}, storage_key = ${key},
        mime = ${row.mime}, size_bytes = ${size}, updated_at = now()
      where id = ${row.episode_id}
    `;
    if (durationMinutes) {
      await tx`
        update episodes set
          duration_minutes = ${durationMinutes},
          dur = case when dur = '' or dur = '—' then ${`${durationMinutes} นาที`} else dur end,
          updated_at = now()
        where id = ${row.episode_id}
      `;
    }
    await tx`
      insert into media_assets (episode_id, source_type, storage_key, mime, bytes, status)
      select ${row.episode_id}, 'upload', ${key}, ${row.mime}, ${size}, 'ready'
    `;
    await tx`
      insert into upload_jobs (user_id, episode_id, storage_key, mime, bytes, status, progress)
      values (${input.userId}, ${row.episode_id}, ${key}, ${row.mime}, ${size}, 'ready', 100)
    `;
    await tx`
      update upload_chunks set status = 'done', received_bytes = ${size}, updated_at = now() where id = ${input.id}
    `;
  });

  return { key, episodeId: Number(row.episode_id) };
}

export async function cancelUpload(input: { id: string; userId: string }): Promise<void> {
  const limits = uploadLimits();
  if (!isValidUploadId(input.id)) throw new MediaError(400, "id", "รหัสงานอัปโหลดไม่ถูกต้อง");
  const sql = await getSql();
  const release = beginUploadWrite(input.id);
  try {
    // Confirm ownership and open status BEFORE touching the filesystem, and
    // claim the row first so the cleanup job cannot race the unlink.
    const rows = await sql<{ id: string }>`
      update upload_chunks set status = 'cancelled', updated_at = now()
      where id = ${input.id} and user_id = ${input.userId} and status = 'open'
      returning id
    `;
    if (rows[0]) {
      await unlink(uploadTempPath(input.id, limits.dir)).catch(() => undefined);
    }
  } finally {
    release();
  }
}

const POSTER_MAX_BYTES = 2 * 1024 * 1024;

/**
 * Store a cover image with its EXIF/XMP metadata removed. The browser gets the
 * public media path only; the server path stays on the server.
 */
export async function storePoster(input: {
  userId: string;
  filename: string;
  buffer: Buffer;
}): Promise<{ key: string; bytes: number; removed: number }> {
  if (!isImageFile(input.filename)) {
    throw new MediaError(415, "type", "รับเฉพาะรูป jpg, jpeg, png, webp หรือ gif");
  }
  if (input.buffer.length === 0 || input.buffer.length > POSTER_MAX_BYTES) {
    throw new MediaError(413, "size", "รูปปกต้องไม่เกิน 2 MB");
  }
  const sanitized = stripImageMetadata(input.buffer);
  if (sanitized.kind === "unknown") throw new MediaError(415, "type", "ไฟล์นี้ไม่ใช่รูปภาพที่รองรับ");
  const limits = uploadLimits();
  await mkdir(limits.dir, { recursive: true });
  const id = randomUUID();
  const rawExt = (input.filename.toLowerCase().match(/\.([a-z0-9]{2,5})$/) ?? [])[1] ?? "jpg";
  const ext = (["jpg", "jpeg", "png", "webp", "gif"].includes(rawExt) ? rawExt : "jpg").replace(
    /[^a-z0-9]/g,
    "",
  );
  const temp = path.join(limits.dir, `${id}.poster.${ext}`);
  const release = beginUploadWrite(id);
  let storedKey = "";
  try {
    const handle = await open(temp, "w");
    try {
      await handle.writeFile(sanitized.data);
    } finally {
      await handle.close();
    }
    const stored = await persistUpload(temp, `poster.${ext}`, { kind: "poster" });
    await unlink(temp).catch(() => undefined);
    storedKey = stored.key;
  } finally {
    release();
  }
  const key = sanitizeHddKey(storedKey);
  if (!key) throw new MediaError(500, "key", "บันทึกรูปแล้วแต่ที่อยู่ไฟล์ไม่ถูกต้อง");
  return { key, bytes: sanitized.data.length, removed: sanitized.removed };
}
