/**
 * In-process guard for upload writes.
 *
 * The cleanup job and a chunk write run in the same server process. The cleanup
 * job asks this guard before it expires a session or unlinks a temp file, so a
 * file that has bytes arriving right now is never removed.
 *
 * The guard is a counter, not a lock: it never waits. A nested call (a poster
 * write inside another write) is safe, and the last release removes the id.
 * With more than one server process, the database heartbeat in `appendChunk`
 * is the shared signal; the temp folder is then expected to be per instance.
 */

const active = new Map<string, number>();

/** Mark a write as running. Always call the returned release in `finally`. */
export function beginUploadWrite(id: string): () => void {
  if (!id) return () => undefined;
  active.set(id, (active.get(id) ?? 0) + 1);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    const count = (active.get(id) ?? 1) - 1;
    if (count > 0) active.set(id, count);
    else active.delete(id);
  };
}

export function isUploadWriting(id: string): boolean {
  return active.has(id);
}

/** Ids with a write in flight right now. */
export function busyUploadIds(): string[] {
  return [...active.keys()];
}
