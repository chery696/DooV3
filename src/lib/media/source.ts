/**
 * Video source rules shared by the browser and the server.
 *
 * An episode plays from exactly one of three source types:
 *   url     a direct https link (mp4) or an HLS playlist (m3u8)
 *   hdd     a file on the router HDD, reached through `/api/media/hdd`
 *   upload  a file uploaded in chunks, stored on the HDD or the local disk
 *
 * The module is pure: no `node:*` import, no `process.env`, so the player can
 * import it. Nothing here exposes a server path — callers only get a public
 * path with an encoded key.
 */

export const SOURCE_TYPES = ["url", "hdd", "upload"] as const;
export type SourceType = (typeof SOURCE_TYPES)[number];

export const SOURCE_LABELS: Record<SourceType, string> = {
  url: "ลิงก์ภายนอก",
  hdd: "HDD ที่เราเตอร์",
  upload: "อัปโหลดเข้าเซิร์ฟเวอร์",
};

export type SubtitleTrack = {
  label: string;
  lang: string;
  /** Direct/legacy URL; empty when the track must be signed on demand. */
  url: string;
  /** HDD SMB subtitle media source id (signed via POST /api/media/sign). */
  mediaSourceId?: number;
  default?: boolean;
};

export type EpisodeSourceInput = {
  sourceType?: string | null;
  url?: string | null;
  fallbackUrl?: string | null;
  hddKey?: string | null;
  storageKey?: string | null;
  subtitles?: string | null;
  visible?: boolean;
};

export type EpisodeSource = {
  sourceType: SourceType;
  /** Primary playback URL, or "" when the episode must not play. */
  src: string;
  /** Secondary URL the player switches to when the primary fails. */
  fallback: string;
  subtitles: SubtitleTrack[];
  label: string;
};

function isUnsafeHost(hostname: string): boolean {
  let host = hostname.trim().toLowerCase().replace(/\.$/, "");
  if (host.startsWith("[") && host.endsWith("]")) host = host.slice(1, -1);
  if (!host) return true;
  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host === "metadata.google.internal" ||
    host === "metadata"
  ) {
    return true;
  }
  if (host.includes(":")) {
    // IPv6: unspecified, loopback, link-local, unique-local, multicast and
    // IPv4-mapped addresses are never valid public media endpoints.
    if (
      host === "::" ||
      host === "::1" ||
      host.startsWith("fe80:") ||
      host.startsWith("fc") ||
      host.startsWith("fd") ||
      host.startsWith("ff") ||
      host.startsWith("::ffff:")
    ) {
      return true;
    }
    return false;
  }
  const parts = host.split(".");
  if (parts.length !== 4) return false;
  const nums = parts.map((part) => Number(part));
  if (nums.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return false;
  const [a, b, c] = nums as [number, number, number, number];
  if (a === 0 || a === 10 || a === 127 || a >= 224) return true;
  if (a === 169 && b === 254) return true; // link-local + cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return true;
  if (a === 198 && (b === 18 || b === 19)) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // carrier-grade NAT
  return false;
}

/** Reject anything that is not http(s) or a site-relative path. */
export function isPlayableUrl(raw: string): boolean {
  return resolveSrc(raw) !== "";
}

export function isHlsUrl(raw: string): boolean {
  const s = String(raw ?? "").trim().toLowerCase();
  if (!s) return false;
  return s.includes(".m3u8") || s.includes("application/vnd.apple.mpegurl");
}

/**
 * Resolve a stored link to a playable URL: https/http, a site path, or an IPFS CID.
 * Returns "" for anything else, so an admin cannot store `javascript:`, `data:`,
 * protocol-relative URLs, credentials in URLs, or links to loopback/private/
 * metadata hosts (SSRF-safe policy). Server-side media fetches only use the
 * configured HDD endpoint; external links are played by the browser.
 */
/** True when the text contains ASCII control characters (NUL, CR/LF, DEL). */
function hasControlChars(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

export function resolveSrc(raw: string): string {
  const s = String(raw ?? "").trim();
  if (!s || s.length > 2000) return "";
  if (hasControlChars(s)) return "";
  if (s.includes("\\")) return "";
  if (/^https?:\/\//i.test(s)) {
    let parsed: URL;
    try {
      parsed = new URL(s);
    } catch {
      return "";
    }
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return "";
    if (!parsed.hostname || parsed.username || parsed.password) return "";
    if (isUnsafeHost(parsed.hostname)) return "";
    return parsed.toString();
  }
  if (s.startsWith("/") && !s.startsWith("//")) {
    if (/\s/.test(s) || s.includes("\\")) return "";
    return s;
  }
  const cid = s.replace(/^ipfs:\/\//i, "");
  if (/^(Qm[1-9A-HJ-NP-Za-km-z]{44,}|bafy[a-z2-7]{20,})$/.test(cid)) {
    return `https://ipfs.io/ipfs/${cid}`;
  }
  return "";
}

export function normalizeSourceType(value: unknown): SourceType {
  return value === "hdd" || value === "upload" ? value : "url";
}

/**
 * Normalize a HDD key to a relative path without traversal.
 *
 * Returns "" when the key is empty, absolute, has a drive letter, is longer than
 * 512 characters, or contains `..`, control characters or reserved symbols. The
 * server calls this again before it touches the filesystem.
 */
export function sanitizeHddKey(raw: unknown): string {
  const value = String(raw ?? "").trim().replace(/\\/g, "/");
  if (!value || value.length > 512) return "";
  if (value.startsWith("/")) return "";
  if (/^[a-zA-Z]:/.test(value)) return "";
  const parts: string[] = [];
  for (const part of value.split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") return "";
    if (part.length > 255) return "";
    // Hidden files/folders and names ending with a dot/space are never media
    // keys: they bypass scans and behave differently across filesystems.
    if (part.startsWith(".") || part.endsWith(".") || part.endsWith(" ")) return "";
    // Control characters, and characters that break a URL or a shell.
    for (const char of part) {
      const code = char.charCodeAt(0);
      if (code < 0x20 || code === 0x7f) return "";
      if ('<>:"|?*'.includes(char)) return "";
    }
    parts.push(part);
  }
  if (!parts.length) return "";
  return parts.join("/");
}

/** Public playback path for a stored key. Never contains a server path. */
export function hddPlaybackUrl(key: string): string {
  const safe = sanitizeHddKey(key);
  if (!safe) return "";
  return `/api/media/hdd?key=${encodeURIComponent(safe)}`;
}

/** Parse stored subtitle JSON (or `label|lang|url` lines) into tracks. */
export function parseSubtitleTracks(raw: unknown): SubtitleTrack[] {
  const value = String(raw ?? "").trim();
  if (!value) return [];
  const out: SubtitleTrack[] = [];
  const push = (label: unknown, lang: unknown, url: unknown, mediaSourceId?: unknown) => {
    const href = resolveSrc(String(url ?? ""));
    const mediaId = Number(mediaSourceId);
    const hasMediaId = Number.isInteger(mediaId) && mediaId > 0;
    if (!href && !hasMediaId) return;
    const cleanLang = String(lang ?? "th").trim().toLowerCase().slice(0, 8) || "th";
    const cleanLabel = String(label ?? "").trim().slice(0, 40) || "ไทย";
    out.push({
      label: cleanLabel,
      lang: cleanLang,
      url: href,
      ...(hasMediaId ? { mediaSourceId: mediaId } : {}),
      default: out.length === 0,
    });
  };
  if (value.startsWith("[") || value.startsWith("{")) {
    try {
      const parsed = JSON.parse(value) as unknown;
      const rows = Array.isArray(parsed) ? parsed : [parsed];
      for (const row of rows) {
        if (!row || typeof row !== "object") continue;
        const item = row as { label?: unknown; lang?: unknown; url?: unknown; mediaSourceId?: unknown };
        push(item.label, item.lang, item.url, item.mediaSourceId);
      }
    } catch {
      return [];
    }
  } else {
    for (const line of value.split(/\r?\n/)) {
      const [label, lang, url] = line.split("|");
      if (url) push(label, lang, url);
    }
  }
  return out.slice(0, 10);
}

/** Turn parsed tracks back into the text the admin form edits. */
export function formatSubtitleTracks(tracks: SubtitleTrack[]): string {
  return tracks.map((t) => `${t.label}|${t.lang}|${t.url}`).join("\n");
}

/**
 * Build the player view of an episode. `visible: false` keeps the source type
 * but removes every URL, so a locked or banned viewer gets no media link.
 */
export function buildEpisodeSource(input: EpisodeSourceInput): EpisodeSource {
  const sourceType = normalizeSourceType(input.sourceType);
  const visible = input.visible !== false;
  if (!visible) {
    return { sourceType, src: "", fallback: "", subtitles: [], label: SOURCE_LABELS[sourceType] };
  }
  const key = sanitizeHddKey(input.hddKey || input.storageKey || "");
  const primary =
    sourceType === "url"
      ? resolveSrc(String(input.url ?? ""))
      : key
        ? hddPlaybackUrl(key)
        : resolveSrc(String(input.url ?? ""));
  const fallback = resolveSrc(String(input.fallbackUrl ?? ""));
  return {
    sourceType,
    src: primary,
    fallback: fallback && fallback !== primary ? fallback : "",
    subtitles: parseSubtitleTracks(input.subtitles),
    label: SOURCE_LABELS[sourceType],
  };
}

/**
 * Short, path-free text for an error shown to a visitor.
 * A server path or an upstream host must never reach the browser.
 */
export function redactMediaError(message: unknown): string {
  const text = String(message ?? "")
    .replace(/[A-Za-z]:\\[^\s"']*/g, "…")
    .replace(/\/[^\s"']*\/[^\s"']*/g, "…")
    .replace(/https?:\/\/[^\s"']+/gi, "…")
    .replace(/\b\d{1,3}(?:\.\d{1,3}){3}\b/g, "…")
    .trim()
    .slice(0, 200);
  return text || "เล่นวิดีโอไม่สำเร็จ";
}

export type ParsedMediaName = { title: string; season: number; episode: number };

/**
 * Read a title, season and episode from a file name.
 * `Show.S01E02.mp4` -> series episode 2; `Movie.mp4` -> episode 1.
 */
export function parseMediaName(filename: string): ParsedMediaName {
  const base = String(filename ?? "")
    .split("/")
    .pop()
    ?.replace(/\.[a-z0-9]{2,5}$/i, "")
    .replace(/[._]+/g, " ")
    .replace(/\s+/g, " ")
    .trim() ?? "";
  const seasonEpisode =
    base.match(/\bs(?:eason)?\s?(\d{1,2})\s?e(?:p|pisode)?\s?(\d{1,3})\b/i) ??
    base.match(/\b(\d{1,2})x(\d{1,3})\b/);
  if (seasonEpisode) {
    const title = base.slice(0, seasonEpisode.index ?? 0).trim();
    return {
      title: title || base,
      season: Number(seasonEpisode[1]) || 1,
      episode: Number(seasonEpisode[2]) || 1,
    };
  }
  return { title: base || "ไม่ทราบชื่อ", season: 1, episode: 1 };
}

export const VIDEO_EXTENSIONS = ["mp4", "mkv", "webm", "mov", "m4v", "avi", "ts", "m3u8"] as const;
export const IMAGE_EXTENSIONS = ["jpg", "jpeg", "png", "webp", "gif"] as const;

export function fileExtension(filename: string): string {
  const match = String(filename ?? "").toLowerCase().match(/\.([a-z0-9]{2,5})$/);
  return match?.[1] ?? "";
}

export function isVideoFile(filename: string): boolean {
  return (VIDEO_EXTENSIONS as readonly string[]).includes(fileExtension(filename));
}

export function isImageFile(filename: string): boolean {
  return (IMAGE_EXTENSIONS as readonly string[]).includes(fileExtension(filename));
}

/** MIME for a supported video file, or "" when the extension is not allowed. */
export function videoMimeFor(filename: string): string {
  switch (fileExtension(filename)) {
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
    case "m3u8":
      return "application/vnd.apple.mpegurl";
    default:
      return "";
  }
}
