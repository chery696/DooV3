import { seoSlugify } from "./text.ts";

/** Canonical path for a title: movies (หนัง/การ์ตูน) vs series (ซีรี่ย์). */
export function isSeriesKind(kind: string): boolean {
  return kind.trim() === "ซีรี่ย์" || kind.trim() === "ซีรีส์";
}

export function titlePath(kind: string, slug: string): string {
  const clean = encodeURIComponent(slug.trim());
  return isSeriesKind(kind) ? `/series/${clean}` : `/movie/${clean}`;
}

export function episodePath(kind: string, slug: string, no: number): string {
  const base = titlePath(kind, slug);
  if (!isSeriesKind(kind) || no <= 1) return base;
  return `${base}/ep-${no}`;
}

export function categoryPath(cat: string): string {
  return `/category/${encodeURIComponent(seoSlugify(cat))}`;
}

export function pagePath(page: number): string {
  const n = Math.max(1, Math.floor(page));
  return n <= 1 ? "/" : `/page/${n}`;
}

export function latestEpisodePath(t: { kind: string; slug: string; episodes: { no: number }[] }): string {
  if (!isSeriesKind(t.kind)) return titlePath(t.kind, t.slug);
  const last = t.episodes.reduce((max, ep) => Math.max(max, ep.no), 1);
  return last > 1 ? episodePath(t.kind, t.slug, last) : titlePath(t.kind, t.slug);
}

export function safeDecodeParam(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}
