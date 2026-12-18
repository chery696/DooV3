/**
 * Pure rules for the home-page featured carousel: limits, override text
 * hygiene, ordering and the empty-list fallback. No database, no React — the
 * DB layer and the admin UI both import from here so they cannot disagree.
 */
import { titlePath } from "../seo/paths.ts";

export const MAX_FEATURED_ITEMS = 20;
export const FEATURED_TITLE_MAX = 100;
export const FEATURED_DESCRIPTION_MAX = 300;
/** Short memory cache for the public list (seconds). */
export const FEATURED_CACHE_TTL_MS = 30_000;

export type FeaturedRow = {
  id: number;
  media_type: string;
  media_id: number;
  position: number;
  is_active: boolean;
  custom_title: string | null;
  custom_description: string | null;
};

export type FeaturedTitleRow = {
  id: number;
  slug: string;
  title: string;
  year: number;
  kind: string;
  genre: string;
  audio: string | null;
  score: number | null;
  poster: string | null;
  blurb: string | null;
  synopsis: string | null;
  vip: boolean;
  runtime: string | null;
  status: string;
  episode_count: number | null;
};

export type FeaturedCard = {
  featuredId: number;
  mediaType: string;
  titleId: number;
  title: string;
  description: string;
  customTitle: string;
  customDescription: string;
  year: number;
  score: number;
  poster: string;
  audio: string[];
  vip: boolean;
  kind: string;
  slug: string;
  href: string;
  episodeCount: number;
  isFallback: boolean;
};

/** Strip control characters and collapse whitespace; keep text plain. */
export function normalizeOverride(value: unknown, max: number): string {
  let cleaned = "";
  for (const char of String(value ?? "")) {
    const code = char.codePointAt(0) ?? 0;
    if (code < 32 || code === 127) {
      if (code === 9 || code === 10 || code === 13) cleaned += " ";
      continue;
    }
    cleaned += char;
  }
  return cleaned.replace(/\s+/g, " ").trim().slice(0, max);
}

/** `null` means "no override" — the title's own text is used. */
export function overrideOrNull(value: unknown, max: number): string | null {
  const clean = normalizeOverride(value, max);
  return clean ? clean : null;
}

export function sortFeatured<T extends { position: number; id: number }>(rows: T[]): T[] {
  return [...rows].sort((a, b) => a.position - b.position || a.id - b.id);
}

/** Contiguous 0..n-1 positions, used after every insert/move/delete. */
export function nextPositions(count: number): number[] {
  return Array.from({ length: count }, (_, i) => i);
}

export function canAddFeatured(currentCount: number): boolean {
  return currentCount < MAX_FEATURED_ITEMS;
}

function audioList(raw: string | null): string[] {
  return (raw ?? "")
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
}

/**
 * Join a featured row with its title. A missing title row (deleted before the
 * FK cascade ran, or a draft) yields `null` so the caller can drop it instead of
 * rendering a broken card.
 */
export function toFeaturedCard(
  row: FeaturedRow,
  title: FeaturedTitleRow | undefined,
  isFallback = false,
): FeaturedCard | null {
  if (!title) return null;
  if (!isFallback && title.status !== "published") return null;
  const customTitle = normalizeOverride(row.custom_title, FEATURED_TITLE_MAX);
  const customDescription = normalizeOverride(row.custom_description, FEATURED_DESCRIPTION_MAX);
  return {
    featuredId: row.id,
    mediaType: row.media_type,
    titleId: Number(title.id),
    title: customTitle || title.title,
    description: customDescription || title.blurb || title.synopsis || "",
    customTitle,
    customDescription,
    year: Number(title.year),
    score: Number(title.score ?? 0),
    poster: title.poster || "",
    audio: audioList(title.audio),
    vip: Boolean(title.vip),
    kind: title.kind,
    slug: title.slug,
    href: titlePath(title.kind, title.slug),
    episodeCount: Number(title.episode_count ?? 0),
    isFallback,
  };
}

/** Build the ordered public list, dropping rows whose title vanished. */
export function buildFeaturedCards(
  rows: FeaturedRow[],
  titles: Map<number, FeaturedTitleRow>,
): FeaturedCard[] {
  return sortFeatured(rows)
    .filter((row) => row.is_active && row.media_type === "title")
    .map((row) => toFeaturedCard(row, titles.get(Number(row.media_id))))
    .filter((card): card is FeaturedCard => card !== null)
    .slice(0, MAX_FEATURED_ITEMS);
}

/**
 * Fallback when no featured item is active: the newest published titles
 * (updated_at desc, id desc — the same order the sitemap and "มาใหม่" list
 * use), capped at five cards so the home page is never empty.
 */
export function fallbackCards(titles: FeaturedTitleRow[], limit = 5): FeaturedCard[] {
  return titles
    .filter((title) => title.status === "published")
    .slice(0, limit)
    .map((title, index) => ({
      featuredId: 0,
      mediaType: "title",
      titleId: Number(title.id),
      title: title.title,
      description: title.blurb || title.synopsis || "",
      customTitle: "",
      customDescription: "",
      year: Number(title.year),
      score: Number(title.score ?? 0),
      poster: title.poster || "",
      audio: audioList(title.audio),
      vip: Boolean(title.vip),
      kind: title.kind,
      slug: title.slug,
      href: titlePath(title.kind, title.slug),
      episodeCount: Number(title.episode_count ?? 0),
      isFallback: true,
      position: index,
    }))
    .map(({ position: _position, ...card }) => card);
}

/** Move one id up/down inside an ordered list; unknown id is a no-op. */
export function moveId(ids: number[], id: number, direction: "up" | "down"): number[] {
  const index = ids.indexOf(id);
  if (index < 0) return [...ids];
  const target = direction === "up" ? index - 1 : index + 1;
  if (target < 0 || target >= ids.length) return [...ids];
  const next = [...ids];
  [next[index], next[target]] = [next[target], next[index]];
  return next;
}
