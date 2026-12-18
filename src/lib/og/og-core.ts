/**
 * Rules for social share cards, kept free of sharp and the database so they can
 * be unit tested: what a card is called, where its file lives, when a poster is
 * too small to use, and how the og:title line is composed.
 */

export const OG_WIDTH = 1200;
export const OG_HEIGHT = 630;
/** The clear poster panel is ~600px tall, keeping the 2:3 poster proportions. */
export const OG_POSTER_HEIGHT = 600;
/** Below this width a poster is upscaled into mush, so we fall back instead. */
export const OG_MIN_POSTER_WIDTH = 600;
export const OG_MAX_BYTES = 300 * 1024;
export const OG_QUALITY_LADDER = [82, 78, 74, 70, 64, 58] as const;
export const OG_JOB_TIMEOUT_MS = 30_000;
export const OG_DIR = "og";
export const ORIGINAL_TITLE_MAX = 200;

export type OgMediaKind = "movie" | "series";

export type OgStatus = "idle" | "queued" | "running" | "ready" | "error" | "skipped";

export function isOgStatus(value: unknown): value is OgStatus {
  return (
    value === "idle" ||
    value === "queued" ||
    value === "running" ||
    value === "ready" ||
    value === "error" ||
    value === "skipped"
  );
}

export function ogMediaKind(kind: string): OgMediaKind {
  return /ซีรี่|ซีรี|series/i.test(kind) ? "series" : "movie";
}

/** Deterministic storage key: og/<movie|series>-<id>.jpg (never a full URL). */
export function ogStorageKey(mediaKind: OgMediaKind, mediaId: string | number): string {
  const id = String(mediaId).trim().replace(/[^A-Za-z0-9_-]/g, "");
  if (!id) return "";
  return `${OG_DIR}/${mediaKind}-${id}.jpg`;
}

/** Public path of a card; a version > 0 busts every cache after a rebuild. */
export function ogPublicPath(storageKey: string, version: number): string {
  if (!storageKey) return "";
  const v = Math.max(0, Math.trunc(Number(version) || 0));
  return v > 0 ? `${storageKey}?v=${v}` : storageKey;
}

/**
 * `/og/movie-7.jpg?v=3` — its own route so share cards can be cached publicly for
 * a year, which `/api/*` (always `no-store`) can never be.
 */
export function ogServeUrl(storageKey: string, version: number): string {
  const path = ogPublicPath(storageKey, version);
  if (!path) return "";
  const [base, query] = path.split("?");
  const name = (base ?? "").replace(/^og\//, "");
  if (!name) return "";
  const url = `/og/${encodeURIComponent(name)}`;
  return query ? `${url}?${query}` : url;
}

/** Only `<movie|series>-<id>.jpg` names are servable; anything else is a 404. */
export function ogCardName(raw: unknown): string {
  const name = String(raw ?? "").trim();
  if (!/^(movie|series)-[A-Za-z0-9_-]{1,32}\.jpg$/.test(name)) return "";
  return name;
}

/**
 * Admin-entered original title: trimmed, control characters dropped (they would
 * corrupt the SVG text layer), capped at 200 characters.
 */
export function sanitizeOriginalTitle(raw: unknown): string {
  const text = String(raw ?? "")
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f-\u009f]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return Array.from(text).slice(0, ORIGINAL_TITLE_MAX).join("");
}

/** `[ชื่อไทย] ([ชื่อเดิม], ปี)` for og:title, trimmed to a share-card budget. */
export function composeOgTitle(input: {
  title: string;
  originalTitle?: string;
  year?: number | string | null;
  max?: number;
}): string {
  const max = input.max ?? 110;
  const title = String(input.title ?? "").trim();
  const original = sanitizeOriginalTitle(input.originalTitle);
  const year = String(input.year ?? "").trim();
  const composed = original ? `${title} (${original}${year ? `, ${year}` : ""})` : title;
  return Array.from(composed).slice(0, max).join("");
}

/**
 * Sarabun only carries Thai and Latin, so any other script (Korean, Chinese,
 * Arabic…) would render as tofu boxes. Such text stays in og:title but is kept
 * out of the picture.
 */
export function isCaptionRenderable(text: string): boolean {
  const clean = String(text ?? "");
  if (!clean) return false;
  for (const ch of clean) {
    const code = ch.codePointAt(0) ?? 0;
    const basicLatin = code >= 0x20 && code <= 0x7e;
    const latinExt = code >= 0xa0 && code <= 0x24f;
    const thai = code >= 0x0e00 && code <= 0x0e7f;
    const generalPunct = code >= 0x2000 && code <= 0x206f;
    const currency = code === 0x0e3f || code === 0x20b9 || code === 0x20ac;
    if (!basicLatin && !latinExt && !thai && !generalPunct && !currency) return false;
  }
  return true;
}

export function posterTooSmall(width: number, height: number): boolean {
  return !(width >= OG_MIN_POSTER_WIDTH) || !(height > 0);
}

/** Poster panel size inside the card: fixed height, width from the real ratio. */
export function fitPosterPanel(width: number, height: number, targetHeight = OG_POSTER_HEIGHT) {
  const ratio = width > 0 && height > 0 ? width / height : 2 / 3;
  const h = Math.min(targetHeight, Math.round(OG_HEIGHT * 0.94));
  return { width: Math.max(1, Math.round(h * ratio)), height: h };
}

/** Cut a caption to at most two lines of `perLine` characters. */
export function wrapCaption(text: string, perLine: number, lines = 2): string[] {
  const clean = String(text ?? "").replace(/\s+/g, " ").trim();
  if (!clean) return [];
  const chars = Array.from(clean);
  const out: string[] = [];
  let i = 0;
  while (i < chars.length && out.length < lines) {
    out.push(chars.slice(i, i + perLine).join("").trim());
    i += perLine;
  }
  if (i < chars.length) {
    const last = out[out.length - 1] ?? "";
    out[out.length - 1] = `${Array.from(last).slice(0, Math.max(0, perLine - 1)).join("")}…`;
  }
  return out;
}

/** Pick the first quality whose output fits the size budget. */
export function pickQuality(sizes: { quality: number; bytes: number }[], maxBytes = OG_MAX_BYTES) {
  const fit = sizes.find((s) => s.bytes <= maxBytes);
  return fit ? fit.quality : (sizes[sizes.length - 1]?.quality ?? OG_QUALITY_LADDER[OG_QUALITY_LADDER.length - 1]);
}

/**
 * Absolute URL for a stored card. `og/...` keys are served by the media route,
 * which is the only place they exist; anything else is already a web path.
 */
export function ogImageHref(input: {
  siteUrl: string;
  ogImage: string;
  version?: number;
  /** Set when a self-hosted S3-compatible bucket serves the cards. */
  serveBase?: string;
}): string {
  const raw = String(input.ogImage ?? "").trim();
  if (!raw) return "";
  if (/^https?:\/\//i.test(raw)) return raw;
  const site = input.siteUrl.replace(/\/+$/, "");
  if (raw.startsWith(`${OG_DIR}/`)) {
    const version = Math.max(0, Math.trunc(Number(input.version) || 0));
    const base = String(input.serveBase ?? "").replace(/\/+$/, "");
    if (base) return `${base}/${ogPublicPath(raw, version)}`;
    return `${site}${ogServeUrl(raw, version)}`;
  }
  return `${site}${raw.startsWith("/") ? "" : "/"}${raw}`;
}

/** Poster → OG card → site default: the first non-empty entry wins. */
export function resolveOgImageChain(input: {
  ogImage?: string | null;
  poster?: string | null;
  defaultOgImage?: string | null;
}): string {
  for (const candidate of [input.ogImage, input.poster, input.defaultOgImage]) {
    const value = String(candidate ?? "").trim();
    if (value) return value;
  }
  return "";
}
