/**
 * schema.org JSON-LD builders. Every optional field is omitted when empty —
 * never emit blank strings or invented ratings.
 */
export type JsonLd = Record<string, unknown>;
import type { SeoEpisode, SeoTitle } from "./model.ts";
import { isSeriesKind, titlePath, episodePath, categoryPath } from "./paths.ts";
import { ogImageHref } from "../og/og-core.ts";
import { ogServeBaseFromEnv } from "../og/og-s3.ts";

type Ctx = {
  siteUrl: string;
  siteName: string;
  logoUrl: string;
};

export function compact(record: Record<string, unknown>): JsonLd {
  const out: JsonLd = {};
  for (const [key, value] of Object.entries(record)) {
    if (value === undefined || value === null) continue;
    if (typeof value === "string" && value.trim() === "") continue;
    if (Array.isArray(value) && value.length === 0) continue;
    out[key] = value;
  }
  return out;
}

export function isoDate(value: string | Date | null | undefined): string | undefined {
  if (!value) return undefined;
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return undefined;
  return date.toISOString().slice(0, 10);
}

export function parseDurationMinutes(
  dur: string | null | undefined,
  durationMinutes?: number | null,
): number | null {
  if (typeof durationMinutes === "number" && Number.isFinite(durationMinutes) && durationMinutes > 0) {
    return Math.round(durationMinutes);
  }
  const text = String(dur ?? "");
  let total = 0;
  const hours = text.match(/(\d+)\s*(?:ชม\.?|ชั่วโมง|h)/i);
  const minutes = text.match(/(\d+)\s*(?:นาที|m(?:in)?)/i);
  if (hours) total += Number(hours[1]) * 60;
  if (minutes) total += Number(minutes[1]);
  if (total > 0) return total;
  const clock = text.match(/(\d{1,2}):(\d{2})/);
  if (clock) return Number(clock[1]) * 60 + Number(clock[2]);
  return null;
}

/** Minutes → ISO 8601 duration, e.g. 105 → PT1H45M. */
export function isoDuration(minutes: number | null | undefined): string | undefined {
  if (!minutes || minutes <= 0) return undefined;
  const total = Math.round(minutes);
  const h = Math.floor(total / 60);
  const m = total % 60;
  if (h > 0 && m > 0) return `PT${h}H${m}M`;
  if (h > 0) return `PT${h}H`;
  return `PT${m}M`;
}

export function websiteJsonLd(ctx: Ctx): JsonLd {
  return {
    "@context": "https://schema.org",
    "@type": "WebSite",
    "@id": `${ctx.siteUrl}/#website`,
    name: ctx.siteName,
    url: `${ctx.siteUrl}/`,
    inLanguage: "th",
    potentialAction: {
      "@type": "SearchAction",
      target: {
        "@type": "EntryPoint",
        urlTemplate: `${ctx.siteUrl}/search?q={search_term_string}`,
      },
      "query-input": "required name=search_term_string",
    },
  };
}

export function organizationJsonLd(ctx: Ctx): JsonLd {
  return compact({
    "@context": "https://schema.org",
    "@type": "Organization",
    "@id": `${ctx.siteUrl}/#organization`,
    name: ctx.siteName,
    url: `${ctx.siteUrl}/`,
    logo: {
      "@type": "ImageObject",
      url: ctx.logoUrl,
    },
  });
}

export type Crumb = { name: string; url: string };

export function breadcrumbJsonLd(items: Crumb[]): JsonLd {
  return {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: items.map((item, i) => ({
      "@type": "ListItem",
      position: i + 1,
      name: item.name,
      item: item.url,
    })),
  };
}

/**
 * Listing page for a genre/collection: a CollectionPage whose mainEntity is an
 * ItemList of the titles actually on the page, in display order.
 */
export function collectionPageJsonLd(input: {
  siteUrl: string;
  name: string;
  description?: string;
  url: string;
  titles: SeoTitle[];
}): JsonLd {
  const items = input.titles.slice(0, 50);
  return compact({
    "@context": "https://schema.org",
    "@type": "CollectionPage",
    name: input.name,
    description: input.description,
    url: input.url,
    isPartOf: { "@type": "WebSite", url: `${input.siteUrl}/` },
    mainEntity: {
      "@type": "ItemList",
      numberOfItems: items.length,
      itemListElement: items.map((title, index) => ({
        "@type": "ListItem",
        position: index + 1,
        url: `${input.siteUrl}${titlePath(title.kind, title.slug)}`,
        name: title.title,
      })),
    },
  });
}

export function posterUrl(ctx: Ctx, title: SeoTitle): string {
  const card = ogImageHref({
    siteUrl: ctx.siteUrl,
    ogImage: title.ogImage,
    version: title.ogImageVersion,
    serveBase: ogServeBaseFromEnv(),
  });
  if (card) return card;
  const raw = title.poster;
  if (!raw) return "";
  return /^https?:\/\//i.test(raw) ? raw : `${ctx.siteUrl}${raw.startsWith("/") ? "" : "/"}${raw}`;
}

function subtitleValue(langs: string[]): string | string[] | undefined {
  if (langs.length === 0) return undefined;
  return langs.length === 1 ? langs[0] : langs;
}

export function subtitleLanguages(ep: SeoEpisode | undefined, title: SeoTitle): string[] {
  const langs = new Set<string>(ep?.subtitleLangs ?? []);
  if (langs.size === 0 && title.audio.some((a) => /ซับไทย|sub/i.test(a))) langs.add("th");
  return [...langs];
}

function videoObject(ctx: Ctx, title: SeoTitle, episode: SeoEpisode | undefined, canonical: string): JsonLd {
  const minutes =
    parseDurationMinutes(episode?.dur, episode?.durationMinutes) ??
    parseDurationMinutes(title.runtime, null);
  const img = posterUrl(ctx, title);
  const subtitles = subtitleLanguages(episode, title);
  return compact({
    "@context": "https://schema.org",
    "@type": "VideoObject",
    name: episode?.no && episode.no > 1 ? `${title.title} ตอนที่ ${episode.no}` : title.title,
    description: title.synopsis || title.blurb,
    thumbnailUrl: img ? [img] : undefined,
    uploadDate: isoDate(episode?.updatedAt ?? title.createdAt ?? title.updatedAt),
    duration: isoDuration(minutes),
    // Stable canonical URL is used as embed target — never a short-lived signed URL.
    embedUrl: canonical,
    url: canonical,
    inLanguage: "th",
    subtitleLanguage: subtitleValue(subtitles),
  });
}

export function titleJsonLd(ctx: Ctx, title: SeoTitle, canonical: string): JsonLd {
  const series = isSeriesKind(title.kind);
  const img = posterUrl(ctx, title);
  const subtitles = subtitleLanguages(undefined, title);
  return compact({
    "@context": "https://schema.org",
    "@type": series ? "TVSeries" : "Movie",
    "@id": `${canonical}#title`,
    name: title.title,
    alternateName: title.originalTitle || undefined,
    description: title.synopsis || title.blurb,
    image: img || undefined,
    datePublished: isoDate(title.createdAt),
    genre: title.genre || undefined,
    inLanguage: "th",
    url: canonical,
    numberOfEpisodes: series ? title.episodes.length : undefined,
    subtitleLanguage: subtitleValue(subtitles),
    productionCompany: undefined,
    // Only real, member-supplied scores are published — never a fabricated one.
    aggregateRating:
      (title.ratingCount ?? 0) > 0
        ? {
            "@type": "AggregateRating",
            ratingValue: title.ratingAvg ?? 0,
            ratingCount: title.ratingCount,
            bestRating: 5,
            worstRating: 1,
          }
        : undefined,
  });
}

export function episodeJsonLd(
  ctx: Ctx,
  title: SeoTitle,
  episode: SeoEpisode,
  canonical: string,
): JsonLd {
  const img = posterUrl(ctx, title);
  const subtitles = subtitleLanguages(episode, title);
  return compact({
    "@context": "https://schema.org",
    "@type": "TVEpisode",
    "@id": `${canonical}#episode`,
    name: episode.title || `ตอนที่ ${episode.no}`,
    alternateName: title.originalTitle || undefined,
    episodeNumber: episode.no,
    description: title.synopsis || title.blurb,
    image: img || undefined,
    datePublished: isoDate(title.createdAt),
    partOfSeries: {
      "@type": "TVSeries",
      name: title.title,
      url: `${ctx.siteUrl}${titlePath(title.kind, title.slug)}`,
    },
    inLanguage: "th",
    subtitleLanguage: subtitleValue(subtitles),
    url: canonical,
  });
}

export function videoJsonLd(
  ctx: Ctx,
  title: SeoTitle,
  episode: SeoEpisode | undefined,
  canonical: string,
): JsonLd {
  return videoObject(ctx, title, episode, canonical);
}

export function breadcrumbForTitle(ctx: Ctx, title: SeoTitle, episodeNo?: number): JsonLd {
  const items: Crumb[] = [
    { name: "หน้าแรก", url: `${ctx.siteUrl}/` },
    { name: title.cat, url: `${ctx.siteUrl}${categoryPath(title.cat)}` },
    { name: title.title, url: `${ctx.siteUrl}${titlePath(title.kind, title.slug)}` },
  ];
  if (episodeNo && episodeNo > 1) {
    items.push({
      name: `ตอนที่ ${episodeNo}`,
      url: `${ctx.siteUrl}${episodePath(title.kind, title.slug, episodeNo)}`,
    });
  }
  return breadcrumbJsonLd(items);
}
