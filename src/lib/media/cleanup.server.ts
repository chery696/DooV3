/**
 * Clean up abandoned uploads (server-only).
 *
 * Two things pile up when an upload never finishes: a `.part` file in the temp
 * folder, and an `upload_chunks` row in `open` or `error`. This job closes a row
 * that has been idle longer than `UPLOAD_STALE_HOURS` and deletes the matching
 * temp file.
 *
 * It is safe for a running upload:
 * - each chunk bumps `updated_at` before its bytes land, so the row is not idle;
 * - an id with a write in this process is skipped (`isUploadWriting`);
 * - a row is expired only by a guarded update, so a session that just came back
 *   to life is left alone;
 * - the temp file is checked again (mtime, busy, open row) right before unlink.
 *
 * A finished upload is safe too: the stored film lives in the upload folder or
 * on the router HDD, never in the temp folder.
 */
import { getSql } from "@/lib/db";
import { deleteStaleTempFiles, staleUploadMs } from "./temp-files";
import { uploadLimits } from "./upload.server";
import { isUploadWriting } from "./upload-lock";

export type CleanupResult = { expired: number; deleted: string[] };

/** Rows handled per run, so one pass can never stall a request. */
const CANDIDATES_PER_RUN = 200;

export async function cleanupStaleUploads(options?: {
  now?: number;
  env?: Record<string, string | undefined>;
}): Promise<CleanupResult> {
  const env = options?.env ?? process.env;
  const now = options?.now ?? Date.now();
  const staleMs = staleUploadMs(env);
  const cutoff = new Date(now - staleMs);
  const sql = await getSql();

  const candidates = await sql<{ id: string }>`
    select id from upload_chunks
    where status in ('open', 'error') and updated_at < ${cutoff}
    order by updated_at
    limit ${CANDIDATES_PER_RUN}
  `;

  let expired = 0;
  for (const row of candidates) {
    // Bytes are on the wire for this id: leave the row alone this run.
    if (isUploadWriting(row.id)) continue;
    // The guarded update claims the row; a heartbeat since the select wins.
    const claimed = await sql<{ id: string }>`
      update upload_chunks
      set status = 'expired', updated_at = now()
      where id = ${row.id} and status in ('open', 'error') and updated_at < ${cutoff}
      returning id
    `;
    if (claimed[0]) expired += 1;
  }

  const deleted = await deleteStaleTempFiles(uploadLimits(env).dir, {
    activeIds: [],
    now,
    staleMs,
    isBusy: isUploadWriting,
    hasOpenSession: async (id) => {
      const hit = await sql<{ id: string }>`
        select id from upload_chunks where id = ${id} and status = 'open' limit 1
      `;
      return Boolean(hit[0]);
    },
  });
  return { expired, deleted };
}

const RUN_EVERY_MS = 10 * 60_000;
let lastRunMs = 0;

/**
 * Run the cleanup at most once per ten minutes, from a request path.
 * Never throws and never logs a file path.
 */
export function maybeCleanupStaleUploads(now = Date.now()): void {
  if (now - lastRunMs < RUN_EVERY_MS) return;
  lastRunMs = now;
  void cleanupStaleUploads({ now }).catch(() => {
    // Retry on the next request; the cause is already visible through errors
    // the uploader sees.
    lastRunMs = 0;
    console.warn("[media] stale upload cleanup did not finish");
  });
}
