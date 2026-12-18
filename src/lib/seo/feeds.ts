import { escapeXml } from "./text.ts";
import { GENRE_PAGE_SIZE, genrePath } from "../genres/genre-core.ts";
import type { SeoTitle } from "./model.ts";
import { episodePath, titlePath } from "./paths.ts";
import { parseDurationMinutes } from "./jsonld.ts";

export const SITEMAP_MAX_URLS = 50000;
export const HOME_PAGE_SIZE = 12;
export const RSS_MAX_ITEMS = 50;

export type VideoInput = {
  title: string;
  description: string;
  thumbnailLoc: string;
  durationSeconds?: number;
  publicationDate?: string;
  familyFriendly: boolean;
};

export type SitemapUrl = {
  loc: string;
  lastmod?: string | null;
  changefreq?: string;
  priority?: string;
  videos?: VideoInput[];
};

export type SitemapIndexEntry = { loc: string; lastmod?: string | null };

function cleanIsoDate(value: string | null | undefined): string | undefined {
  if (!value) return undefined;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}

/** Split a URL list into sitemap-size chunks (max 50,000 URLs per file). */
export function chunkUrls<T>(items: T[], max = SITEMAP_MAX_URLS): T[][] {
  if (items.length === 0) return [[]];
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += max) chunks.push(items.slice(i, i + max));
  return chunks;
}

export function buildUrlSet(entries: SitemapUrl[]): string {
  const hasVideo = entries.some((e) => (e.videos?.length ?? 0) > 0);
  const lines: string[] = [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"${hasVideo ? ' xmlns:video="http://www.google.com/schemas/sitemap-video/1.1"' : ""}>`,
  ];
  for (const entry of entries) {
    lines.push("  <url>");
    lines.push(`    <loc>${escapeXml(entry.loc)}</loc>`);
    const lastmod = cleanIsoDate(entry.lastmod);
    if (lastmod) lines.push(`    <lastmod>${escapeXml(lastmod)}</lastmod>`);
    if (entry.changefreq) lines.push(`    <changefreq>${escapeXml(entry.changefreq)}</changefreq>`);
    if (entry.priority) lines.push(`    <priority>${escapeXml(entry.priority)}</priority>`);
    for (const video of entry.videos ?? []) {
      lines.push("    <video:video>");
      lines.push(`      <video:thumbnail_loc>${escapeXml(video.thumbnailLoc)}</video:thumbnail_loc>`);
      lines.push(`      <video:title>${escapeXml(video.title)}</video:title>`);
      lines.push(`      <video:description>${escapeXml(video.description)}</video:description>`);
      if (video.durationSeconds && video.durationSeconds > 0) {
        lines.push(`      <video:duration>${Math.round(video.durationSeconds)}</video:duration>`);
      }
      if (video.publicationDate) {
        lines.push(`      <video:publication_date>${escapeXml(video.publicationDate)}</video:publication_date>`);
      }
      lines.push(`      <video:family_friendly>${video.familyFriendly ? "yes" : "no"}</video:family_friendly>`);
      lines.push("    </video:video>");
    }
    lines.push("  </url>");
  }
  lines.push("</urlset>");
  return `${lines.join("\n")}\n`;
}

export function buildSitemapIndex(entries: SitemapIndexEntry[]): string {
  const lines: string[] = [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">`,
  ];
  for (const entry of entries) {
    lines.push("  <sitemap>");
    lines.push(`    <loc>${escapeXml(entry.loc)}</loc>`);
    const lastmod = cleanIsoDate(entry.lastmod);
    if (lastmod) lines.push(`    <lastmod>${escapeXml(lastmod)}</lastmod>`);
    lines.push("  </sitemap>");
  }
  lines.push("</sitemapindex>");
  return `${lines.join("\n")}\n`;
}

/** robots.txt: API/stream/admin blocked; noindex pages (login/search) stay crawlable. */
export function buildRobotsTxt(siteUrl: string): string {
  return [
    "User-agent: *",
    "Allow: /",
    "Allow: /posters/",
    "Allow: /fonts/",
    "Disallow: /api/",
    "Disallow: /api/media/stream",
    "Disallow: /api/media/hdd",
    "Disallow: /api/media/upload",
    "Disallow: /admin",
    "Disallow: /health",
    "",
    `Sitemap: ${siteUrl.replace(/\/+$/, "")}/sitemap.xml`,
    "",
  ].join("\n");
}

export type RssItem = {
  title: string;
  link: string;
  description: string;
  pubDate: string | null;
  guid?: string;
};

export function buildRssXml(input: {
  siteName: string;
  siteUrl: string;
  items: RssItem[];
  lastBuildDate?: string | null;
}): string {
  const base = input.siteUrl.replace(/\/+$/, "");
  const lines: string[] = [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">`,
    "  <channel>",
    `    <title>${escapeXml(input.siteName)}</title>`,
    `    <link>${escapeXml(`${base}/`)}</link>`,
    `    <description>${escapeXml(`${input.siteName} — หนังและซีรีส์ใหม่ พากย์ไทย/ซับไทย`)}</description>`,
    `    <language>th-TH</language>`,
    `    <atom:link href="${escapeXml(`${base}/rss.xml`)}" rel="self" type="application/rss+xml" />`,
  ];
  const buildDate = cleanIsoDate(input.lastBuildDate);
  if (buildDate) lines.push(`    <lastBuildDate>${escapeXml(new Date(buildDate).toUTCString())}</lastBuildDate>`);
  for (const item of input.items) {
    const pub = cleanIsoDate(item.pubDate);
    lines.push("    <item>");
    lines.push(`      <title>${escapeXml(item.title)}</title>`);
    lines.push(`      <link>${escapeXml(item.link)}</link>`);
    lines.push(`      <guid isPermaLink="true">${escapeXml(item.guid || item.link)}</guid>`);
    lines.push(`      <description>${escapeXml(item.description)}</description>`);
    if (pub) lines.push(`      <pubDate>${escapeXml(new Date(pub).toUTCString())}</pubDate>`);
    lines.push("    </item>");
  }
  lines.push("  </channel>", "</rss>");
  return `${lines.join("\n")}\n`;
}

function absolute(siteUrl: string, path: string): string {
  if (/^https?:\/\//i.test(path)) return path;
  return `${siteUrl.replace(/\/+$/, "")}${path.startsWith("/") ? "" : "/"}${path}`;
}

function thumbnail(siteUrl: string, t: SeoTitle): string {
  const raw = t.ogImage || t.poster;
  return absolute(siteUrl, raw);
}

function videoFor(siteUrl: string, t: SeoTitle, no?: number): VideoInput | null {
  const ep = no ? t.episodes.find((e) => e.no === no) : t.episodes[0];
  const img = thumbnail(siteUrl, t);
  if (!img) return null;
  const minutes = parseDurationMinutes(ep?.dur, ep?.durationMinutes) ?? parseDurationMinutes(t.runtime, null);
  const description = (t.synopsis || t.blurb || `${t.title} (${t.year}) ${t.genre}`).slice(0, 2048);
  return {
    title: no && no > 1 ? `${t.title} ตอนที่ ${no}` : t.title,
    description,
    thumbnailLoc: img,
    durationSeconds: minutes ? minutes * 60 : undefined,
    publicationDate: cleanIsoDate(ep?.updatedAt ?? t.updatedAt ?? t.createdAt),
    familyFriendly: true,
  };
}

/** Movie sitemap: one URL per movie with the video extension for its playable episode. */
export function buildMovieSitemapUrls(siteUrl: string, titles: SeoTitle[]): SitemapUrl[] {
  return titles
    .filter((t) => titlePath(t.kind, t.slug).startsWith("/movie/"))
    .map((t) => {
      const video = videoFor(siteUrl, t);
      return {
        loc: absolute(siteUrl, titlePath(t.kind, t.slug)),
        lastmod: t.updatedAt || t.createdAt,
        changefreq: "weekly",
        priority: "0.8",
        videos: video ? [video] : undefined,
      };
    });
}

/**
 * Series sitemap: series overview URL (with episode 1 video) + one URL per
 * published episode (ep-2, ep-3, ...) with its own video extension.
 */
export function buildSeriesSitemapUrls(siteUrl: string, titles: SeoTitle[]): SitemapUrl[] {
  const urls: SitemapUrl[] = [];
  for (const t of titles) {
    if (!titlePath(t.kind, t.slug).startsWith("/series/")) continue;
    const base = absolute(siteUrl, titlePath(t.kind, t.slug));
    const firstVideo = videoFor(siteUrl, t, 1);
    urls.push({
      loc: base,
      lastmod: t.updatedAt || t.createdAt,
      changefreq: "weekly",
      priority: "0.8",
      videos: firstVideo ? [firstVideo] : undefined,
    });
    for (const ep of t.episodes) {
      if (ep.no <= 1 || !ep.isPublished) continue;
      const video = videoFor(siteUrl, t, ep.no);
      urls.push({
        loc: absolute(siteUrl, episodePath(t.kind, t.slug, ep.no)),
        lastmod: ep.updatedAt || t.updatedAt || t.createdAt,
        changefreq: "weekly",
        priority: "0.7",
        videos: video ? [video] : undefined,
      });
    }
  }
  return urls;
}

export function buildCategorySitemapUrls(
  siteUrl: string,
  categories: { slug: string; name: string; count: number; latestUpdatedAt: string | null }[],
): SitemapUrl[] {
  return categories.map((cat) => ({
    loc: absolute(siteUrl, `/category/${encodeURIComponent(cat.slug)}`),
    lastmod: cat.latestUpdatedAt,
    changefreq: "weekly",
    priority: "0.6",
  }));
}

export function buildPagesSitemapUrls(
  siteUrl: string,
  totalTitles: number,
  pageSize = HOME_PAGE_SIZE,
  genres: { slug: string; count: number }[] = [],
): SitemapUrl[] {
  const totalPages = Math.max(1, Math.ceil(totalTitles / pageSize));
  const urls: SitemapUrl[] = [
    { loc: absolute(siteUrl, "/"), changefreq: "daily", priority: "1.0" },
  ];
  for (let page = 2; page <= totalPages; page += 1) {
    urls.push({ loc: absolute(siteUrl, `/page/${page}`), changefreq: "daily", priority: "0.7" });
  }
  urls.push({ loc: absolute(siteUrl, "/genres"), changefreq: "weekly", priority: "0.6" });
  for (const genre of genres) {
    const base = genrePath(genre.slug);
    urls.push({ loc: absolute(siteUrl, base), changefreq: "weekly", priority: "0.6" });
    const genrePages = Math.ceil(genre.count / GENRE_PAGE_SIZE);
    for (let page = 2; page <= genrePages; page += 1) {
      urls.push({ loc: absolute(siteUrl, `${base}?page=${page}`), changefreq: "weekly", priority: "0.4" });
    }
  }
  urls.push({ loc: absolute(siteUrl, "/privacy"), changefreq: "monthly", priority: "0.3" });
  return urls;
}

export function buildRssItems(siteUrl: string, titles: SeoTitle[]): RssItem[] {
  type Dated = RssItem & { _ts: number };
  const items: Dated[] = [];
  for (const t of titles) {
    const titleLink = absolute(siteUrl, titlePath(t.kind, t.slug));
    const titleDate = t.updatedAt || t.createdAt;
    items.push({
      title: `${t.title} (${t.year})`,
      link: titleLink,
      description: t.synopsis || t.blurb || `${t.kind} ${t.cat} ปี ${t.year}`,
      pubDate: titleDate,
      _ts: titleDate ? new Date(titleDate).getTime() : 0,
    });
    for (const ep of t.episodes) {
      if (ep.no <= 1 || !ep.isPublished) continue;
      const epLink = absolute(siteUrl, episodePath(t.kind, t.slug, ep.no));
      const epDate = ep.updatedAt || titleDate;
      items.push({
        title: `${t.title} ตอนที่ ${ep.no}`,
        link: epLink,
        description: `${ep.title || `ตอนที่ ${ep.no}`} — ${t.synopsis || t.blurb || t.title}`,
        pubDate: epDate,
        _ts: epDate ? new Date(epDate).getTime() : 0,
      });
    }
  }
  items.sort((a, b) => b._ts - a._ts);
  return items.slice(0, RSS_MAX_ITEMS).map(({ _ts: _drop, ...rest }) => rest);
}
