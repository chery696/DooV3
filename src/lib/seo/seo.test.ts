import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { absoluteUrl, getSiteConfig, normalizeSiteUrl } from "./config.ts";
import { escapeHtml, escapeXml, seoSlugify, truncateSeo } from "./text.ts";
import { buildPageMeta, composeTitle, serializeJsonLd } from "./meta.ts";
import {
  breadcrumbForTitle,
  episodeJsonLd,
  isoDuration,
  parseDurationMinutes,
  titleJsonLd,
  videoJsonLd,
  websiteJsonLd,
  organizationJsonLd,
  collectionPageJsonLd,
} from "./jsonld.ts";
import {
  buildMovieSitemapUrls,
  buildRssXml,
  buildRobotsTxt,
  buildSitemapIndex,
  buildSeriesSitemapUrls,
  buildUrlSet,
  buildPagesSitemapUrls,
  chunkUrls,
  SITEMAP_MAX_URLS,
} from "./feeds.ts";
import { lookupTitleBySlug, resolveTitleRoute, legacyTarget } from "./route-logic.ts";
import type { SeoCatalogPayload } from "./seo-fns.ts";
import type { SeoTitle } from "./model.ts";

function makeTitle(over: Partial<SeoTitle> = {}): SeoTitle {
  return {
    id: 1,
    slug: "crash-landing",
    title: "Crash Landing on You",
    originalTitle: "Crash Landing on You",
    year: 2019,
    kind: "ซีรี่ย์",
    region: "เกาหลี",
    cat: "ซีรี่ย์เกาหลี",
    parentCat: "",
    genre: "Romance",
    audio: ["พากย์ไทย", "ซับไทย"],
    score: 9.1,
    poster: "/posters/crash.jpg",
    ogImage: "",
    ogImageVersion: 0,
    blurb: "blurb",
    synopsis: "เรื่องย่อ",
    runtime: "1 ชม. 5 นาที",
    status: "published",
    createdAt: "2026-01-02T03:04:05.000Z",
    updatedAt: "2026-02-03T04:05:06.000Z",
    episodes: [
      { id: 11, no: 1, slug: "ep-1", title: "ตอนที่ 1", dur: "1 ชม. 5 นาที", durationMinutes: null, isPublished: true, subtitleLangs: ["th"], updatedAt: "2026-02-03T04:05:06.000Z" },
      { id: 12, no: 2, slug: "ep-2", title: "ตอนที่ 2", dur: "1 ชม.", durationMinutes: 60, isPublished: true, subtitleLangs: [], updatedAt: "2026-02-04T04:05:06.000Z" },
    ],
    ...over,
  };
}

function makeCatalog(titles: SeoTitle[] = [makeTitle(), makeTitle({ id: 2, slug: "hanuman", title: "หนุมานล้างแค้น", kind: "หนัง", cat: "หนัง", originalTitle: "" })]): SeoCatalogPayload {
  return {
    titles,
    categories: [{ slug: "หนัง", name: "หนัง", count: 1, latestUpdatedAt: null }],
    redirects: { "old-hanuman": { slug: "hanuman", kind: "หนัง" } },
    config: { siteUrl: "https://example.com", siteName: "ChemStream+", defaultOgImage: "https://example.com/og.jpg", gscToken: "tok", logoUrl: "https://example.com/logo.png" },
  };
}

describe("SEO config", () => {
  it("builds every absolute URL from SITE_URL", () => {
    const cfg = getSiteConfig({ SITE_URL: "https://movies.example/", SITE_NAME: "MySite", OG_DEFAULT_IMAGE: "/og.jpg", GSC_VERIFICATION_TOKEN: "v" });
    assert.equal(cfg.siteUrl, "https://movies.example");
    assert.equal(cfg.defaultOgImage, "https://movies.example/og.jpg");
    assert.equal(cfg.siteName, "MySite");
    assert.equal(cfg.gscVerificationToken, "v");
    assert.equal(absoluteUrl(cfg.siteUrl, "/movie/x"), "https://movies.example/movie/x");
  });

  it("falls back to the dev server port so dev share cards resolve", () => {
    const cfg = getSiteConfig({});
    assert.equal(cfg.siteUrl, "http://localhost:8080");
    assert.equal(cfg.defaultOgImage, "http://localhost:8080/og.jpg");
  });

  it("normalizes only http/https URLs", () => {
    assert.equal(normalizeSiteUrl("javascript:alert(1)"), "");
    assert.equal(normalizeSiteUrl("https://a.example///"), "https://a.example");
  });
});

describe("SEO text helpers", () => {
  it("keeps Thai marks in category slugs", () => {
    assert.equal(seoSlugify("หนัง"), "หนัง");
    assert.equal(seoSlugify("ซีรี่ย์เกาหลี"), "ซีรี่ย์เกาหลี");
    assert.equal(seoSlugify(" Sci-Fi 2026 "), "sci-fi-2026");
  });

  it("truncates titles/descriptions without exceeding the limit", () => {
    const long = "ก".repeat(200);
    assert.ok(Array.from(truncateSeo(long, 60)).length <= 60);
    assert.ok(Array.from(truncateSeo(long, 155)).length <= 155);
    assert.equal(composeTitle("ดูหนัง ทดสอบ (2026)", "ChemStream+"), "ดูหนัง ทดสอบ (2026) | ChemStream+");
    const t = composeTitle(long, "ChemStream+");
    assert.ok(Array.from(t).length <= 60);
    assert.ok(t.endsWith(" | ChemStream+"));
  });

  it("escapes HTML/XML entities", () => {
    assert.equal(escapeHtml(`<script>"x" & 'y'</script>`), "&lt;script&gt;&quot;x&quot; &amp; &#39;y&#39;&lt;/script&gt;");
    assert.equal(escapeXml(`<&>"'`), "&lt;&amp;&gt;&quot;&apos;");
  });
});

describe("JSON-LD + meta safety", () => {
  it("serializes JSON-LD with <, >, /, U+2028/2029 escaped", () => {
    const raw = serializeJsonLd({ name: "</script><script>alert(1)</script>", line: "\u2028\u2029" });
    assert.ok(!raw.includes("<"));
    assert.ok(!raw.includes(">"));
    assert.ok(!raw.includes("</"));
    assert.ok(raw.includes("\\/"));
    assert.ok(!/(?<!\\)\//.test(raw));
    assert.ok(!raw.includes("\u2028"));
    assert.ok(!raw.includes("\u2029"));
    assert.equal(JSON.parse(raw).name, "</script><script>alert(1)</script>");
  });

  it("builds standard meta, Open Graph, Twitter, canonical, robots", () => {
    const head = buildPageMeta({
      title: composeTitle("ดูหนัง หนุมานล้างแค้น (2024) พากย์ไทย/ซับไทย เต็มเรื่อง HD", "ChemStream+"),
      description: "ก".repeat(300),
      canonical: "https://example.com/movie/hanuman",
      image: "https://example.com/og.jpg",
      imageWidth: 1200,
      imageHeight: 630,
      type: "video.movie",
      siteName: "ChemStream+",
      noindex: true,
      gscToken: "verify-token",
      jsonLd: [{ "@type": "Movie", name: "<x>" }],
    });
    const metas = Object.fromEntries(head.meta.map((m) => [("name" in m && m.name) || ("property" in m && m.property) || "title", "content" in m ? m.content : "title" in m ? m.title : ""]));
    assert.ok(Array.from(metas.title).length <= 60);
    assert.ok(Array.from(String(metas.description)).length <= 155);
    assert.equal(metas.robots, "noindex,follow");
    assert.equal(metas["og:type"], "video.movie");
    assert.equal(metas["og:url"], "https://example.com/movie/hanuman");
    assert.equal(metas["og:image:width"], "1200");
    assert.equal(metas["og:locale"], "th_TH");
    assert.equal(metas["twitter:card"], "summary_large_image");
    assert.equal(metas["google-site-verification"], "verify-token");
    assert.ok(head.links.some((l) => l.rel === "canonical" && l.href === "https://example.com/movie/hanuman"));
    assert.equal(head.scripts[0].type, "application/ld+json");
    assert.ok(!head.scripts[0].children.includes("<x>"));
  });

  it("builds Movie/TVSeries/TVEpisode/VideoObject/BreadcrumbList/WebSite/Organization without fake ratings", () => {
    const ctx = { siteUrl: "https://example.com", siteName: "ChemStream+", logoUrl: "https://example.com/logo.png" };
    const movie = makeTitle({ kind: "หนัง", slug: "hanuman", title: "หนุมานล้างแค้น", cat: "หนัง", originalTitle: "Hanuman" });
    const series = makeTitle();
    const canonical = "https://example.com/movie/hanuman";
    const movieLd = titleJsonLd(ctx, movie, canonical);
    assert.equal(movieLd["@type"], "Movie");
    assert.equal(movieLd.alternateName, "Hanuman");
    assert.equal(movieLd.aggregateRating, undefined);
    const seriesLd = titleJsonLd(ctx, series, "https://example.com/series/crash-landing");
    assert.equal(seriesLd["@type"], "TVSeries");
    assert.equal(seriesLd.numberOfEpisodes, 2);
    const epLd = episodeJsonLd(ctx, series, series.episodes[1], "https://example.com/series/crash-landing/ep-2");
    assert.equal(epLd["@type"], "TVEpisode");
    assert.equal(epLd.episodeNumber, 2);
    const video = videoJsonLd(ctx, series, series.episodes[1], "https://example.com/series/crash-landing/ep-2");
    assert.equal(video["@type"], "VideoObject");
    assert.equal(video.duration, "PT1H");
    assert.equal(video.subtitleLanguage, "th");
    assert.ok(!String(video.embedUrl).includes("sig="));
    const crumb = breadcrumbForTitle(ctx, series, 2);
    assert.equal(crumb["@type"], "BreadcrumbList");
    assert.equal((crumb.itemListElement as unknown[]).length, 4);
    const site = websiteJsonLd(ctx) as { potentialAction: { target: { urlTemplate: string } } };
    assert.equal(site.potentialAction.target.urlTemplate, "https://example.com/search?q={search_term_string}");
    assert.equal(organizationJsonLd(ctx)["@type"], "Organization");
  });

  it("publishes aggregateRating only when members actually rated", () => {
    const ctx = { siteUrl: "https://example.com", siteName: "ChemStream+", logoUrl: "https://example.com/logo.png" };
    const unrated = titleJsonLd(ctx, makeTitle(), "https://example.com/series/crash-landing");
    assert.equal(unrated.aggregateRating, undefined);
    assert.ok(!JSON.stringify(unrated).includes("aggregateRating"));

    const rated = titleJsonLd(
      ctx,
      makeTitle({ ratingAvg: 4.3, ratingCount: 12 }),
      "https://example.com/series/crash-landing",
    );
    assert.deepEqual(rated.aggregateRating, {
      "@type": "AggregateRating",
      ratingValue: 4.3,
      ratingCount: 12,
      bestRating: 5,
      worstRating: 1,
    });
  });

  it("parses Thai/DB durations into ISO 8601", () => {
    assert.equal(parseDurationMinutes("1 ชม. 5 นาที"), 65);
    assert.equal(parseDurationMinutes("38 นาที"), 38);
    assert.equal(parseDurationMinutes("", 105), 105);
    assert.equal(isoDuration(105), "PT1H45M");
    assert.equal(isoDuration(45), "PT45M");
    assert.equal(isoDuration(120), "PT2H");
  });
});

describe("sitemap / robots / RSS builders", () => {
  const site = "https://example.com";
  const movie = makeTitle({ id: 2, slug: "hanuman", title: "หนุมาน <ล้างแค้น>", kind: "หนัง", cat: "หนัง", originalTitle: "", episodes: [{ id: 21, no: 1, slug: "ep-1", title: "ตอนที่ 1", dur: "1 ชม. 52 นาที", durationMinutes: null, isPublished: true, subtitleLangs: [], updatedAt: "2026-03-01T00:00:00.000Z" }] });
  const series = makeTitle();

  it("builds absolute video sitemap URLs with real lastmod and escaping", () => {
    const xml = buildUrlSet(buildMovieSitemapUrls(site, [movie]));
    assert.ok(xml.includes('xmlns:video="http://www.google.com/schemas/sitemap-video/1.1"'));
    assert.ok(xml.includes("<loc>https://example.com/movie/hanuman</loc>"));
    assert.ok(xml.includes("<video:duration>6720</video:duration>"));
    assert.ok(xml.includes("<video:family_friendly>yes</video:family_friendly>"));
    assert.ok(xml.includes("&lt;ล้างแค้น&gt;"));
    assert.ok(xml.includes("<lastmod>2026-02-03T04:05:06.000Z</lastmod>"));
  });

  it("includes series overview + episode pages (ep-2+) only", () => {
    const urls = buildSeriesSitemapUrls(site, [series]);
    assert.deepEqual(urls.map((u) => u.loc), [
      "https://example.com/series/crash-landing",
      "https://example.com/series/crash-landing/ep-2",
    ]);
    assert.equal(urls[1].videos?.[0]?.title, "Crash Landing on You ตอนที่ 2");
  });

  it("chunks lists above 50,000 URLs", () => {
    assert.equal(SITEMAP_MAX_URLS, 50000);
    const chunks = chunkUrls(Array.from({ length: 50001 }, (_, i) => i));
    assert.equal(chunks.length, 2);
    assert.equal(chunks[0].length, 50000);
    assert.equal(chunks[1].length, 1);
  });

  it("builds sitemap index and robots.txt correctly", () => {
    const index = buildSitemapIndex([{ loc: `${site}/sitemap-movies.xml`, lastmod: "2026-01-01T00:00:00.000Z" }]);
    assert.ok(index.includes("<sitemapindex"));
    const robots = buildRobotsTxt(site);
    assert.ok(robots.includes("Disallow: /api/"));
    assert.ok(robots.includes("Disallow: /api/media/stream"));
    assert.ok(robots.includes("Disallow: /admin"));
    assert.ok(robots.includes(`Sitemap: ${site}/sitemap.xml`));
    assert.ok(!robots.includes("Disallow: /search"));
    assert.ok(!robots.includes("Disallow: /login"));
  });

  it("builds valid RSS with absolute links", () => {
    const rss = buildRssXml({
      siteName: "ChemStream+",
      siteUrl: site,
      lastBuildDate: "2026-01-01T00:00:00.000Z",
      items: [{ title: "A & B", link: `${site}/movie/a`, description: "<desc>", pubDate: "2026-01-01T00:00:00.000Z" }],
    });
    assert.ok(rss.includes("<rss version=\"2.0\""));
    assert.ok(rss.includes("<link>https://example.com/movie/a</link>"));
    assert.ok(rss.includes("A &amp; B"));
    assert.ok(rss.includes("&lt;desc&gt;"));
    assert.ok(rss.includes("<pubDate>Thu, 01 Jan 2026 00:00:00 GMT</pubDate>"));
  });
});

describe("canonical route logic", () => {
  it("redirects old slugs, wrong section, ep-1 and builds canonical ep URLs", () => {
    const cat = makeCatalog();
    assert.deepEqual(resolveTitleRoute(cat, "old-hanuman", "movie"), { action: "redirect", href: "/movie/hanuman" });
    assert.deepEqual(resolveTitleRoute(cat, "crash-landing", "movie"), { action: "redirect", href: "/series/crash-landing" });
    assert.deepEqual(resolveTitleRoute(cat, "hanuman", "series"), { action: "redirect", href: "/movie/hanuman" });
    assert.deepEqual(resolveTitleRoute(cat, "crash-landing", "series", "ep-1"), { action: "redirect", href: "/series/crash-landing" });
    const ok = resolveTitleRoute(cat, "crash-landing", "series", "ep-2");
    assert.equal(ok.action, "ok");
    if (ok.action === "ok") {
      assert.equal(ok.data.epNo, 2);
      assert.equal(ok.data.canonical, "https://example.com/series/crash-landing/ep-2");
    }
  });

  it("returns 404 for unknown slug, unknown episode or invalid episode format", () => {
    const cat = makeCatalog();
    assert.deepEqual(resolveTitleRoute(cat, "nope", "movie"), { action: "notFound" });
    assert.deepEqual(resolveTitleRoute(cat, "crash-landing", "series", "ep-99"), { action: "notFound" });
    assert.deepEqual(resolveTitleRoute(cat, "crash-landing", "series", "ep-abc"), { action: "notFound" });
  });

  it("resolves legacy id targets and slug lookups", () => {
    const cat = makeCatalog();
    const hanuman = cat.titles[1];
    assert.equal(legacyTarget(hanuman), "/movie/hanuman");
    assert.equal(legacyTarget(cat.titles[0], 3), "/series/crash-landing/ep-3");
    assert.equal(lookupTitleBySlug(cat, "crash-landing").kind, "title");
    assert.equal(lookupTitleBySlug(cat, "old-hanuman").kind, "redirect");
  });
});

describe("genre listing pages", () => {
  it("adds the genre hub and every active genre page to the pages sitemap", () => {
    const urls = buildPagesSitemapUrls("https://example.com", 3, 24, [{ slug: "drama", count: 30 }]);
    const locs = urls.map((u) => u.loc);
    assert.ok(locs.includes("https://example.com/genres"));
    assert.ok(locs.includes("https://example.com/genre/drama"));
    assert.ok(locs.includes("https://example.com/genre/drama?page=2"));
  });

  it("keeps only the genre hub in the sitemap when no genres exist", () => {
    const urls = buildPagesSitemapUrls("https://example.com", 3, 24);
    assert.equal(urls.filter((u) => u.loc.includes("/genre/")).length, 0);
    assert.equal(urls.filter((u) => u.loc.endsWith("/genres")).length, 1);
  });

  it("builds a CollectionPage whose ItemList follows display order", () => {
    const catalog = makeCatalog();
    const jsonLd = collectionPageJsonLd({
      siteUrl: "https://example.com",
      name: "ดูซีรีส์พากย์ไทย",
      url: "https://example.com/genre/series",
      titles: catalog.titles,
    });
    assert.equal(jsonLd["@type"], "CollectionPage");
    const list = jsonLd.mainEntity as { "@type": string; itemListElement: { position: number; url: string }[] };
    assert.equal(list["@type"], "ItemList");
    assert.equal(list.itemListElement[0].position, 1);
    assert.equal(list.itemListElement[0].url, "https://example.com/series/crash-landing");
    assert.equal(list.itemListElement[1].url, "https://example.com/movie/hanuman");
  });

  it("omits blank optional fields from the CollectionPage", () => {
    const jsonLd = collectionPageJsonLd({
      siteUrl: "https://example.com",
      name: "ว่าง",
      description: "   ",
      url: "https://example.com/genre/empty",
      titles: [],
    });
    assert.equal("description" in jsonLd, false);
  });
});
