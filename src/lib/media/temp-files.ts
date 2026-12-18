/**
 * Temporary upload files (pure `node:fs`, no database).
 *
 * A chunked upload writes `<id>.part` in the temp folder and a cover writes
 * `<id>.poster.<ext>`. A finished upload moves its file out and deletes the temp
 * copy, so a leftover temp file only means an upload was abandoned.
 *
 * Deleting is deliberately careful, because an upload may be writing right now:
 *   1. the name must be ours (`<uuid>.part` or `<uuid>.poster.<ext>`),
 *   2. the file must be older than the stale age,
 *   3. no write may be running in this process (`isBusy`),
 *   4. no open session may own it (`hasOpenSession`), and
 *   5. the file is checked again just before the unlink, so a write that started
 *      after the folder scan still keeps its file.
 * A stored film is never in this folder, so a successful upload cannot be lost.
 */
import { readdir, stat, unlink } from "node:fs/promises";
import path from "node:path";

export const DEFAULT_STALE_HOURS = 6;
export const MIN_STALE_HOURS = 1;
export const MAX_STALE_HOURS = 24 * 30;

export type TempEntry = { name: string; modifiedMs: number };

/** Extra checks the caller supplies; both must say "idle" to delete a file. */
export type TempGuard = {
  /** True while a write for this id runs in this process. */
  isBusy?: (id: string) => boolean;
  /** True while the database still shows an open session for this id. */
  hasOpenSession?: (id: string) => Promise<boolean>;
};

/** Read the stale age from the environment, clamped to a sane range. */
export function staleUploadMs(env: Record<string, string | undefined> = process.env): number {
  const raw = (env.UPLOAD_STALE_HOURS ?? "").trim();
  const hours = raw ? Number(raw) : DEFAULT_STALE_HOURS;
  const safe = Number.isFinite(hours) ? hours : DEFAULT_STALE_HOURS;
  const clamped = Math.min(Math.max(safe, MIN_STALE_HOURS), MAX_STALE_HOURS);
  return Math.floor(clamped * 3_600_000);
}

/** Upload id inside a temp file name, or "" when the name is not ours. */
export function uploadIdFromTempName(name: string): string {
  const base = path.basename(String(name ?? ""));
  const match = /^([0-9a-fA-F-]{36})\.(part|poster\.[a-z0-9]{2,5})$/.exec(base);
  return match?.[1] ?? "";
}

/**
 * Names to delete, in order. A fresh file stays (an upload is running), and a
 * file whose session is still open stays (a pause is allowed).
 */
export function planTempCleanup(
  entries: TempEntry[],
  activeIds: Iterable<string>,
  now: number,
  staleMs: number,
): string[] {
  const active = new Set(activeIds);
  const cutoff = now - staleMs;
  const doomed: string[] = [];
  for (const entry of entries) {
    const id = uploadIdFromTempName(entry.name);
    if (!id) continue;
    if (active.has(id)) continue;
    if (entry.modifiedMs > cutoff) continue;
    doomed.push(entry.name);
  }
  return doomed;
}

/** Every temp file we own, with its modification time. Missing folder is fine. */
export async function listTempFiles(dir: string): Promise<TempEntry[]> {
  let names: string[];
  try {
    names = await readdir(dir);
  } catch {
    return [];
  }
  const out: TempEntry[] = [];
  for (const name of names) {
    if (!uploadIdFromTempName(name)) continue;
    const info = await stat(path.join(dir, name)).catch(() => null);
    if (!info?.isFile()) continue;
    out.push({ name, modifiedMs: info.mtimeMs });
  }
  return out;
}

/**
 * Unlink the given names, after checking each one again.
 * Returns the names actually removed; a file that turns out fresh or busy stays.
 */
export async function removeTempFiles(
  dir: string,
  names: string[],
  options: { now: number; staleMs: number } & TempGuard,
): Promise<string[]> {
  const cutoff = options.now - options.staleMs;
  const removed: string[] = [];
  for (const raw of names) {
    const name = path.basename(String(raw ?? ""));
    const id = uploadIdFromTempName(name);
    if (!id) continue;
    if (options.isBusy?.(id)) continue;
    const info = await stat(path.join(dir, name)).catch(() => null);
    if (!info?.isFile()) continue;
    // A write that started after the folder scan refreshed the mtime.
    if (info.mtimeMs > cutoff) continue;
    if (options.hasOpenSession && (await options.hasOpenSession(id))) continue;
    try {
      await unlink(path.join(dir, name));
      removed.push(name);
    } catch {
      // Another request may have finished this upload first.
    }
  }
  return removed;
}

/** Delete the stale leftovers. Returns the names actually removed. */
export async function deleteStaleTempFiles(
  dir: string,
  options: { activeIds: Iterable<string>; now: number; staleMs: number } & TempGuard,
): Promise<string[]> {
  const entries = await listTempFiles(dir);
  const doomed = planTempCleanup(entries, options.activeIds, options.now, options.staleMs);
  return removeTempFiles(dir, doomed, options);
}
