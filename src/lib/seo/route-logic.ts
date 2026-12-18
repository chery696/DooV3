import type { Movie } from "@/chemstream/catalog";
import { absoluteUrl } from "./config.ts";
import type { CategorySummary, SeoEpisode, SeoTitle } from "./model.ts";
import { episodePath, isSeriesKind, safeDecodeParam, titlePath } from "./paths.ts";
import type { TitleRouteData } from "./title-types.ts";
import { seoSlugify } from "./text.ts";
import type { SeoCatalogPayload } from "./seo-fns.ts";

export type TitleLookup =
  | { kind: "title"; title: SeoTitle }
  | { kind: "redirect"; slug: string; titleKind: string }
  | { kind: "gone" };

export function lookupTitleBySlug(catalog: SeoCatalogPayload, rawSlug: string): TitleLookup {
  const slug = rawSlug.trim().toLowerCase();
  if (!slug) return { kind: "gone" };
  const direct = catalog.titles.find((t) => t.slug === slug);
  if (direct) return { kind: "title", title: direct };
  const old = catalog.redirects[slug];
  if (old) return { kind: "redirect", slug: old.slug, titleKind: old.kind };
  return { kind: "gone" };
}

export function lookupTitleById(catalog: SeoCatalogPayload, id: number): SeoTitle | null {
  if (!Number.isFinite(id) || id <= 0) return null;
  return catalog.titles.find((t) => t.id === Math.floor(id)) ?? null;
}

export function findCategoryInCatalog(catalog: SeoCatalogPayload, rawSlug: string): { slug: string; name: string; titles: SeoTitle[] } | null {
  const wanted = seoSlugify(rawSlug);
  if (!wanted) return null;
  const titles = catalog.titles.filter((t) => seoSlugify(t.cat) === wanted);
  if (!titles.length) return null;
  return { slug: seoSlugify(titles[0].cat), name: titles[0].cat, titles };
}

export function searchInCatalog(catalog: SeoCatalogPayload, query: string): SeoTitle[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  return catalog.titles.filter((t) =>
    [t.title, t.originalTitle, t.slug, t.genre, t.cat, t.region, String(t.year)]
      .join(" ")
      .toLowerCase()
      .includes(q),
  );
}

export function resolveCategorySlugParam(raw: string): string {
  return safeDecodeParam(raw);
}

export type TitleRouteResult =
  | { action: "ok"; data: TitleRouteData }
  | { action: "redirect"; href: string }
  | { action: "notFound" };

/**
 * Pure canonical resolver for /movie/$slug, /series/$slug, /series/$slug/ep-N:
 * old slug / wrong kind / ep-1 → 301; missing/unpublished episode → 404.
 */
export function resolveTitleRoute(
  catalog: SeoCatalogPayload,
  rawSlug: string,
  routeKind: "movie" | "series",
  rawEp?: string | number,
): TitleRouteResult {
  const lookup = lookupTitleBySlug(catalog, rawSlug);
  if (lookup.kind === "gone") return { action: "notFound" };
  if (lookup.kind === "redirect") {
    const href =
      routeKind === "series" && rawEp !== undefined && parseEpisodeNo(rawEp) > 1
        ? episodePath(lookup.titleKind, lookup.slug, parseEpisodeNo(rawEp))
        : titlePath(lookup.titleKind, lookup.slug);
    return { action: "redirect", href };
  }
  const title = lookup.title;
  const series = isSeriesKind(title.kind);
  const canonicalTitlePath = titlePath(title.kind, title.slug);

  if (routeKind === "movie" && series) return { action: "redirect", href: canonicalTitlePath };
  if (routeKind === "series" && !series) return { action: "redirect", href: canonicalTitlePath };

  let epNo = 1;
  if (routeKind === "series" && rawEp !== undefined) {
    const n = parseEpisodeNo(rawEp);
    if (!n) return { action: "notFound" };
    if (n === 1) return { action: "redirect", href: canonicalTitlePath };
    epNo = n;
  }
  const episode = title.episodes.find((e) => e.no === epNo);
  if (!episode) return { action: "notFound" };

  const canonicalPath = routeKind === "series" && epNo > 1
    ? episodePath(title.kind, title.slug, epNo)
    : canonicalTitlePath;

  const others = catalog.titles.filter((t) => t.id !== title.id);
  const related = [...others]
    .sort((a, b) => {
      const score = (t: SeoTitle) =>
        (t.cat === title.cat ? 4 : 0) +
        (t.genre === title.genre ? 2 : 0) +
        (t.kind === title.kind ? 1 : 0);
      const diff = score(b) - score(a);
      if (diff !== 0) return diff;
      return (b.updatedAt || "").localeCompare(a.updatedAt || "") || a.id - b.id;
    })
    .slice(0, 6);
  const popular = [...others].sort((a, b) => b.score - a.score || b.year - a.year || a.id - b.id).slice(0, 6);

  return {
    action: "ok",
    data: {
      title,
      episode,
      epNo,
      canonical: absoluteUrl(catalog.config.siteUrl, canonicalPath),
      canonicalPath,
      catalog: [] as Movie[],
      related,
      popular,
      categories: catalog.categories as CategorySummary[],
      config: catalog.config,
    },
  };
}

function parseEpisodeNo(raw: string | number): number {
  // Route param is "2" for /series/slug/ep-2; keep accepting "ep-2" too.
  const text = String(raw).trim().toLowerCase();
  const match = text.match(/^(?:ep-)?(\d+)$/);
  const n = match ? Number(match[1]) : 0;
  return Number.isInteger(n) && n > 0 ? n : 0;
}

export function legacyTarget(
  title: SeoTitle,
  ep?: number,
): string {
  return isSeriesKind(title.kind) && ep && ep > 1
    ? episodePath(title.kind, title.slug, ep)
    : titlePath(title.kind, title.slug);
}

export function episodesFor(title: SeoTitle): SeoEpisode[] {
  return title.episodes;
}
