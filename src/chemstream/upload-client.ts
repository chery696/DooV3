/**
 * Browser helper for the chunked upload endpoint (`/api/media/upload`).
 * Shared by the episode manager and the "add title + save file" form so both
 * upload files the same way: start → chunks → complete. The server moves the
 * finished file into the HDD upload folder and updates the episode row.
 */
export async function uploadFileToEpisode(
  file: File,
  episodeId: number,
  options: { chunkMb?: number; onProgress?: (pct: number) => void } = {},
): Promise<string> {
  const chunkMb = Math.max(1, Math.floor(options.chunkMb ?? 8));
  const step = chunkMb * 1024 * 1024;
  options.onProgress?.(0);
  const startRes = await fetch("/api/media/upload?action=start", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      filename: file.name,
      mime: file.type || "application/octet-stream",
      bytes: file.size,
      episodeId,
    }),
  });
  const started = (await startRes.json()) as {
    ok?: boolean;
    id?: string;
    chunkBytes?: number;
    error?: string;
  };
  if (!startRes.ok || !started.id) throw new Error(started.error || "เริ่มอัปโหลดไม่สำเร็จ");
  const size = Math.min(step, started.chunkBytes || step);
  let offset = 0;
  while (offset < file.size) {
    const end = Math.min(offset + size, file.size);
    const chunkRes = await fetch(
      `/api/media/upload?action=chunk&id=${encodeURIComponent(started.id)}&offset=${offset}`,
      { method: "PUT", body: file.slice(offset, end) },
    );
    const chunk = (await chunkRes.json()) as { received?: number; error?: string };
    if (!chunkRes.ok || typeof chunk.received !== "number") {
      throw new Error(chunk.error || "ส่งไฟล์ไม่สำเร็จ");
    }
    offset = chunk.received;
    options.onProgress?.(Math.min(100, Math.round((offset / Math.max(1, file.size)) * 100)));
  }
  const doneRes = await fetch(
    `/api/media/upload?action=complete&id=${encodeURIComponent(started.id)}`,
    { method: "POST" },
  );
  const done = (await doneRes.json()) as { ok?: boolean; key?: string; error?: string };
  if (!doneRes.ok) throw new Error(done.error || "ปิดงานอัปโหลดไม่สำเร็จ");
  return done.key ?? "";
}
