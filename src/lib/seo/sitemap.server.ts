import { getSiteConfig } from "./config";
import { getPublicGenres } from "../genres/genre-store.server.ts";
import { getSql } from "../db.ts";
import {
  buildCategorySitemapUrls,
  buildMovieSitemapUrls,
  buildPagesSitemapUrls,
  buildRssItems,
  buildRssXml,
  buildSitemapIndex,
  buildSeriesSitemapUrls,
  buildUrlSet,
  chunkUrls,
  buildRobotsTxt,
  SITEMAP_MAX_URLS,
} from "./feeds";
import { loadSeoCatalog, listPublishedTitles } from "./queries.server";
import { seoCacheGet, seoCacheSet } from "./cache.server";

const XML_TYPE = "application/xml; charset=utf-8";
const SITEMAP_LAST_MOD_KEY = "sitemap:lastmod";

function latestDate(values: (string | null | undefined)[]): string | null {
  let best: string | null = null;
  for (const value of values) {
    if (!value) continue;
    if (!best || value > best) best = value;
  }
  return best;
}

async function catalogWithLastMod() {
  const config = getSiteConfig();
  const catalog = await loadSeoCatalog();
  const lastmod = latestDate(catalog.titles.map((t) => t.updatedAt || t.createdAt));
  return { config, catalog, lastmod };
}

/** Public helper: sitemap index + child URLs (chunked when a part exceeds 50k). */
export async function getSitemapIndex() {
  const key = "sitemap:index";
  const hit = seoCacheGet(key);
  if (hit) return hit;
  const { config, catalog, lastmod } = await catalogWithLastMod();
  const movies = buildMovieSitemapUrls(config.siteUrl, catalog.titles);
  const series = buildSeriesSitemapUrls(config.siteUrl, catalog.titles);
  const movieChunks = chunkUrls(movies);
  const seriesChunks = chunkUrls(series);
  const entries: { loc: string; lastmod?: string | null }[] = [];
  movieChunks.forEach((_, i) => {
    const part = i === 0 ? "/sitemap-movies.xml" : `/sitemap-movies.xml?part=${i + 1}`;
    entries.push({ loc: `${config.siteUrl}${part}`, lastmod });
  });
  seriesChunks.forEach((_, i) => {
    const part = i === 0 ? "/sitemap-series.xml" : `/sitemap-series.xml?part=${i + 1}`;
    entries.push({ loc: `${config.siteUrl}${part}`, lastmod });
  });
  entries.push({ loc: `${config.siteUrl}/sitemap-categories.xml`, lastmod });
  entries.push({ loc: `${config.siteUrl}/sitemap-pages.xml`, lastmod });
  return seoCacheSet(key, buildSitemapIndex(entries), XML_TYPE);
}

export async function getMovieSitemap(part = 1): Promise<{ body: string; contentType: string; etag: string } | null> {
  const key = `sitemap:movies:${part}`;
  const hit = seoCacheGet(key);
  if (hit) return hit;
  const { config, catalog } = await catalogWithLastMod();
  const chunks = chunkUrls(buildMovieSitemapUrls(config.siteUrl, catalog.titles));
  if (part < 1 || part > chunks.length) return null;
  return seoCacheSet(key, buildUrlSet(chunks[part - 1]), XML_TYPE);
}

export async function getSeriesSitemap(part = 1): Promise<{ body: string; contentType: string; etag: string } | null> {
  const key = `sitemap:series:${part}`;
  const hit = seoCacheGet(key);
  if (hit) return hit;
  const { config, catalog } = await catalogWithLastMod();
  const chunks = chunkUrls(buildSeriesSitemapUrls(config.siteUrl, catalog.titles));
  if (part < 1 || part > chunks.length) return null;
  return seoCacheSet(key, buildUrlSet(chunks[part - 1]), XML_TYPE);
}

export async function getCategorySitemap() {
  const key = "sitemap:categories";
  const hit = seoCacheGet(key);
  if (hit) return hit;
  const { config, catalog } = await catalogWithLastMod();
  return seoCacheSet(key, buildUrlSet(buildCategorySitemapUrls(config.siteUrl, catalog.categories)), XML_TYPE);
}

export async function getPagesSitemap() {
  const key = "sitemap:pages";
  const hit = seoCacheGet(key);
  if (hit) return hit;
  const { config, catalog } = await catalogWithLastMod();
  const genres = await getPublicGenres(await getSql()).catch(() => []);
  return seoCacheSet(
    key,
    buildUrlSet(buildPagesSitemapUrls(config.siteUrl, catalog.titles.length, undefined, genres)),
    XML_TYPE,
  );
}

export async function getRobots() {
  const key = "robots";
  const hit = seoCacheGet(key);
  if (hit) return hit;
  const config = getSiteConfig();
  return seoCacheSet(key, buildRobotsTxt(config.siteUrl), "text/plain; charset=utf-8");
}

export async function getRss() {
  const key = "rss";
  const hit = seoCacheGet(key);
  if (hit) return hit;
  const config = getSiteConfig();
  const titles = await listPublishedTitles();
  const items = buildRssItems(config.siteUrl, titles);
  const lastBuildDate = latestDate(titles.map((t) => t.updatedAt || t.createdAt));
  const body = buildRssXml({ siteName: config.siteName, siteUrl: config.siteUrl, items, lastBuildDate });
  return seoCacheSet(key, body, "application/rss+xml; charset=utf-8");
}

export { SITEMAP_MAX_URLS, SITEMAP_LAST_MOD_KEY };
