import { absoluteUrl } from "./config.ts";
import type { TitleRouteData } from "./title-types.ts";
import { buildPageMeta, composeTitle } from "./meta.ts";
import {
  breadcrumbForTitle,
  episodeJsonLd,
  titleJsonLd,
  videoJsonLd,
} from "./jsonld.ts";
import { episodePath, isSeriesKind, titlePath } from "./paths.ts";
import { cleanText } from "./text.ts";
import { composeOgTitle, ogImageHref } from "../og/og-core.ts";
import { ogServeBaseFromEnv } from "../og/og-s3.ts";

export function titleMainTitle(data: TitleRouteData): string {
  const { title, epNo } = data;
  const series = isSeriesKind(title.kind);
  if (series && epNo > 1) return `${title.title} ตอนที่ ${epNo} พากย์ไทย/ซับไทย ดูออนไลน์ HD`;
  if (series) return `ดูซีรีย์ ${title.title} (${title.year}) พากย์ไทย/ซับไทย ทุกตอน HD`;
  return `ดูหนัง ${title.title} (${title.year}) พากย์ไทย/ซับไทย เต็มเรื่อง HD`;
}

export function buildTitleHead(data: TitleRouteData) {
  const { title, episode, epNo, canonical, config } = data;
  const series = isSeriesKind(title.kind);
  const ctx = { siteUrl: config.siteUrl, siteName: config.siteName, logoUrl: config.logoUrl };
  const synopsis =
    title.synopsis || title.blurb ||
    `${title.kind}${title.cat} แนว ${title.genre} ปี ${title.year} ดูได้ที่ ${config.siteName}`;
  const descMain = cleanText(
    `${synopsis} ดู${title.title}${series && epNo > 1 ? ` ตอนที่ ${epNo}` : ""} (${title.year}) พากย์ไทย/ซับไทย ชัดเจน HD`,
  );
  const card = ogImageHref({
    siteUrl: config.siteUrl,
    ogImage: title.ogImage,
    version: title.ogImageVersion,
    serveBase: ogServeBaseFromEnv(),
  });
  const image = card || absoluteUrl(config.siteUrl, title.poster || "/og.jpg");
  // Only a generated 1200x630 card can honestly declare those dimensions; a
  // poster keeps its own ratio and crawlers measure it themselves.
  const imageIsCard = Boolean(card) || /\/og\.(jpg|png)$/.test(image);

  const jsonLd: Record<string, unknown>[] = [];
  if (series && epNo > 1) {
    jsonLd.push(episodeJsonLd(ctx, title, episode, canonical));
  } else {
    jsonLd.push(titleJsonLd(ctx, title, canonical));
  }
  jsonLd.push(videoJsonLd(ctx, title, episode, canonical));
  jsonLd.push(breadcrumbForTitle(ctx, title, series ? epNo : undefined));

  const prevPath =
    series && epNo > 1
      ? epNo === 2
        ? titlePath(title.kind, title.slug)
        : episodePath(title.kind, title.slug, epNo - 1)
      : null;
  const next = series ? title.episodes.find((e) => e.no === epNo + 1) : undefined;
  const nextPath = next ? episodePath(title.kind, title.slug, next.no) : null;

  return buildPageMeta(
    {
      title: composeTitle(titleMainTitle(data), config.siteName),
      // Shares lead with the Thai name plus the original title; <title> stays put.
      ogTitle: composeOgTitle({
        title: title.title,
        originalTitle: title.originalTitle,
        year: title.year,
      }),
      description: descMain,
      canonical,
      image,
      imageWidth: imageIsCard ? 1200 : undefined,
      imageHeight: imageIsCard ? 630 : undefined,
      type: series ? (epNo > 1 ? "video.episode" : "video.tv_show") : "video.movie",
      siteName: config.siteName,
      prev: prevPath ? absoluteUrl(config.siteUrl, prevPath) : undefined,
      next: nextPath ? absoluteUrl(config.siteUrl, nextPath) : undefined,
      // Same-origin path on purpose: an absolute URL built from SITE_URL would
      // preload the wrong host whenever the app is served somewhere else.
      preloadImage: card || title.poster || "/og.jpg",
      gscToken: config.gscToken,
      extraRobots: "max-image-preview:large",
      jsonLd,
    },
    { defaultOgImage: config.defaultOgImage },
  );
}
