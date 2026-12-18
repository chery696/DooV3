/** Resolve stored subtitle tracks without signing URLs (on-demand signing). */
import { parseSubtitleTracks, resolveSrc, type SubtitleTrack } from "./source.ts";

export function resolveSubtitleTracks(raw: unknown, _viewerId?: string): SubtitleTrack[] {
  const value = String(raw ?? "").trim();
  if (!value) return [];
  const out: SubtitleTrack[] = [];
  const push = (label: unknown, lang: unknown, url: string, mediaSourceId?: number) => {
    if (!url && !mediaSourceId) return;
    const cleanLang = String(lang ?? "th").trim().toLowerCase().slice(0, 8) || "th";
    const cleanLabel = String(label ?? "").trim().slice(0, 40) || (cleanLang === "th" ? "ไทย" : cleanLang.toUpperCase());
    out.push({
      label: cleanLabel,
      lang: cleanLang,
      url,
      ...(mediaSourceId ? { mediaSourceId } : {}),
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
        const mediaId = Number(item.mediaSourceId);
        if (Number.isInteger(mediaId) && mediaId > 0) {
          // HDD subtitle: the browser gets a signed URL from POST /api/media/sign.
          push(item.label, item.lang, "", mediaId);
          continue;
        }
        const href = resolveSrc(String(item.url ?? ""));
        if (href) push(item.label, item.lang, href);
      }
    } catch {
      return [];
    }
  } else {
    return parseSubtitleTracks(value);
  }
  return out.slice(0, 10);
}
