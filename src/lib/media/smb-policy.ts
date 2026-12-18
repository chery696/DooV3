/** Pure SMB/file-picker helpers shared by server routes and tests. */

export const SMB_VIDEO_EXTENSIONS = ["mp4", "mkv", "webm", "mov", "avi", "m4v", "ts", "flv", "wmv"] as const;
export const SMB_SUBTITLE_EXTENSIONS = ["srt", "ass", "ssa", "vtt"] as const;
export const SMB_MAX_PATH_LENGTH = 512;
export const SMB_MAX_PATH_DEPTH = 12;
export const SMB_MAX_LIST_ITEMS = 500;

/** Normalize a share-relative path. "" is the share root. Returns null if unsafe. */
export function normalizeSmbPath(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  if (raw.includes("\u0000") || raw.includes("\u0001")) return null;
  if (raw.length > SMB_MAX_PATH_LENGTH) return null;
  const value = raw.trim().replace(/\\/g, "/");
  if (!value || value === "/" || value === ".") return "";
  if (value.startsWith("/") || /^[a-zA-Z]:/.test(value) || value.startsWith("//")) return null;
  const parts: string[] = [];
  for (const part of value.split("/")) {
    if (!part || part === ".") continue;
    if (part === ".." || part.length > 255) return null;
    if (part.startsWith(".") || part.endsWith(" ") || part.endsWith(".")) {
      // Hidden/system entries are never listed or addressable.
      return null;
    }
    parts.push(part);
  }
  if (parts.length > SMB_MAX_PATH_DEPTH) return null;
  return parts.join("/");
}

export function joinSmbPath(dir: string, name: string): string {
  const safeDir = normalizeSmbPath(dir);
  if (safeDir === null) return "";
  const cleanName = String(name ?? "").trim();
  if (!cleanName || cleanName === "." || cleanName === ".." || cleanName.includes("/") || cleanName.includes("\\")) return "";
  return safeDir ? `${safeDir}/${cleanName}` : cleanName;
}

/** Convert a share-relative path to the backslash form the SMB2 library uses. */
export function smbNativePath(relPath: string): string {
  return normalizeSmbPath(relPath)?.split("/").join("\\") ?? "";
}

export function smbFileExtension(name: string): string {
  const match = String(name ?? "").toLowerCase().match(/\.([a-z0-9]{2,5})$/);
  return match?.[1] ?? "";
}

export function isSmbVideoFile(name: string): boolean {
  return (SMB_VIDEO_EXTENSIONS as readonly string[]).includes(smbFileExtension(name));
}

export function isSmbSubtitleFile(name: string): boolean {
  return (SMB_SUBTITLE_EXTENSIONS as readonly string[]).includes(smbFileExtension(name));
}

export function isSmbMediaFile(name: string): boolean {
  return isSmbVideoFile(name) || isSmbSubtitleFile(name);
}

/** Proper Content-Type for every supported video/subtitle extension. */
export function smbMimeFor(name: string): string {
  switch (smbFileExtension(name)) {
    case "mp4":
    case "m4v":
      return "video/mp4";
    case "mkv":
      return "video/x-matroska";
    case "webm":
      return "video/webm";
    case "mov":
      return "video/quicktime";
    case "avi":
      return "video/x-msvideo";
    case "ts":
      return "video/mp2t";
    case "flv":
      return "video/x-flv";
    case "wmv":
      return "video/x-ms-wmv";
    case "srt":
    case "vtt":
      return "text/vtt; charset=utf-8";
    case "ass":
    case "ssa":
      return "text/plain; charset=utf-8";
    default:
      return "application/octet-stream";
  }
}

/** Lower-cased basename without its final extension, used to pair subtitles. */
export function mediaBaseKey(fileName: string): string {
  return String(fileName ?? "")
    .replace(/^.*[\\/]/, "")
    .replace(/\.[a-z0-9]{2,5}$/i, "")
    .trim()
    .toLowerCase();
}

export type SmbDirEntry = {
  name: string;
  path: string;
  kind: "dir" | "video" | "subtitle" | "other";
  size: number;
  modifiedAt: string | null;
};

/**
 * Build a directory listing from raw names/stats. Filters to video/subtitle by
 * default, pairs each video with same-basename subtitle(s), caps item count.
 */
export function buildSmbListing(
  dir: string,
  raw: { name: string; size?: number; modifiedAt?: string | null; isDirectory?: boolean }[],
  options?: { showAll?: boolean; query?: string; limit?: number },
): { entries: SmbDirEntry[]; subtitlesByVideo: Record<string, string[]>; total: number; truncated: boolean } {
  const safeDir = normalizeSmbPath(dir) ?? "";
  const limit = Math.min(Math.max(options?.limit ?? SMB_MAX_LIST_ITEMS, 1), SMB_MAX_LIST_ITEMS);
  const query = String(options?.query ?? "").trim().toLowerCase();
  const entries: SmbDirEntry[] = [];
  for (const item of raw) {
    const name = String(item?.name ?? "").trim();
    if (!name || name === "." || name === ".." || name.startsWith(".") || name.includes("/") || name.includes("\\")) continue;
    if (name.includes("\u0000")) continue;
    const isDir = Boolean(item.isDirectory);
    const kind: SmbDirEntry["kind"] = isDir
      ? "dir"
      : isSmbVideoFile(name)
        ? "video"
        : isSmbSubtitleFile(name)
          ? "subtitle"
          : "other";
    if (!options?.showAll && kind === "other") continue;
    if (query && !name.toLowerCase().includes(query)) continue;
    const path = joinSmbPath(safeDir, name);
    if (!path && safeDir !== "") continue;
    entries.push({
      name,
      path: path || "",
      kind,
      size: Number.isFinite(Number(item.size)) ? Math.max(0, Number(item.size)) : 0,
      modifiedAt: item.modifiedAt ?? null,
    });
    if (entries.length >= limit) break;
  }
  entries.sort((a, b) => {
    if ((a.kind === "dir") !== (b.kind === "dir")) return a.kind === "dir" ? -1 : 1;
    return a.name.localeCompare(b.name, "th", { numeric: true, sensitivity: "base" });
  });
  const subtitlesByVideo: Record<string, string[]> = {};
  const subs = entries.filter((e) => e.kind === "subtitle");
  for (const video of entries.filter((e) => e.kind === "video")) {
    const key = mediaBaseKey(video.name);
    const matched = subs.filter((sub) => mediaBaseKey(sub.name) === key).map((sub) => sub.path);
    if (matched.length) subtitlesByVideo[video.path] = matched;
  }
  return { entries, subtitlesByVideo, total: raw.length, truncated: raw.length > entries.length && entries.length >= limit };
}

export function clampText(value: unknown, max: number): string {
  return String(value ?? "").trim().slice(0, max);
}

/**
 * Convert SRT / WebVTT / basic ASS/SSA subtitle text to WebVTT.
 * Pure and tolerant: invalid timing lines are skipped, never thrown.
 */
export function subtitlesToVtt(raw: string): string {
  const text = String(raw ?? "").replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  const lower = text.toLowerCase();
  if (lower.includes("[script info]") || lower.includes("[events]")) return assToVtt(text);
  if (lower.trimStart().startsWith("webvtt")) return ensureVttHeader(text);
  return srtToVtt(text);
}

function normalizeTimestamp(value: string): string | null {
  const cleaned = value.trim().replace(",", ".");
  const m = cleaned.match(/^(\d{1,3}):(\d{1,2}):(\d{1,2})(?:\.(\d{1,3}))?$/);
  if (m) {
    const hh = m[1].padStart(2, "0");
    const mm = m[2].padStart(2, "0");
    const ss = m[3].padStart(2, "0");
    const ms = (m[4] ?? "0").padEnd(3, "0").slice(0, 3);
    return `${hh}:${mm}:${ss}.${ms}`;
  }
  const short = cleaned.match(/^(\d{1,2}):(\d{1,2})(?:\.(\d{1,3}))?$/);
  if (short) {
    const mm = short[1].padStart(2, "0");
    const ss = short[2].padStart(2, "0");
    const ms = (short[3] ?? "0").padEnd(3, "0").slice(0, 3);
    return `00:${mm}:${ss}.${ms}`;
  }
  return null;
}

function srtToVtt(text: string): string {
  const blocks = text.split(/\n{2,}/);
  const cues: string[] = [];
  for (const block of blocks) {
    const lines = block.split("\n").map((l) => l.trimEnd());
    const timingIndex = lines.findIndex((l) => l.includes("-->"));
    if (timingIndex < 0) continue;
    const [startRaw, endRawPart] = lines[timingIndex].split("-->");
    const endRaw = (endRawPart ?? "").trim().split(/\s+/)[0] ?? "";
    const start = normalizeTimestamp(startRaw ?? "");
    const end = normalizeTimestamp(endRaw);
    if (!start || !end) continue;
    const body = lines
      .slice(timingIndex + 1)
      .join("\n")
      .replace(/<[^>]+>/g, "")
      .trim();
    if (!body) continue;
    cues.push(`${start} --> ${end}\n${body}`);
  }
  return `WEBVTT\n\n${cues.join("\n\n")}\n`;
}

function assToVtt(text: string): string {
  const cues: string[] = [];
  let inEvents = false;
  for (const line of text.split("\n")) {
    const trimmed = line.trim();
    if (trimmed.startsWith("[")) {
      inEvents = /^\[events\]$/i.test(trimmed);
      continue;
    }
    if (!inEvents || !/^dialogue\s*:/i.test(trimmed)) continue;
    const parts = trimmed.slice(trimmed.indexOf(":") + 1).split(",");
    if (parts.length < 10) continue;
    const start = normalizeTimestamp(parts[1] ?? "");
    const end = normalizeTimestamp(parts[2] ?? "");
    if (!start || !end) continue;
    const body = parts
      .slice(9)
      .join(",")
      .replace(/\{[^}]*\}/g, "")
      .replace(/\\N/gi, "\n")
      .replace(/\\[hn]/gi, " ")
      .replace(/<[^>]+>/g, "")
      .trim();
    if (!body) continue;
    cues.push(`${start} --> ${end}\n${body}`);
  }
  return `WEBVTT\n\n${cues.join("\n\n")}\n`;
}

function ensureVttHeader(text: string): string {
  if (/^webvtt/i.test(text.trimStart())) return text.trimStart().replace(/\r\n?/g, "\n");
  return `WEBVTT\n\n${text}`;
}

/** Parse a single Range header against size using the project's existing rules. */
export function rangeHeaderFor(start: number, end: number, size: number): string {
  return `bytes=${start}-${Math.min(end, Math.max(0, size - 1))}`;
}
