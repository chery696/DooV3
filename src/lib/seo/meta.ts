import { absoluteUrl, type SiteConfig } from "./config.ts";
import { cleanText, truncateSeo } from "./text.ts";

export const TITLE_MAX = 60;
export const DESCRIPTION_MAX = 155;
/** Share cards wrap, so the social headline can breathe past the 60-char <title>. */
export const OG_TITLE_MAX = 110;

export type MetaEntry =
  | { title: string }
  | { name: string; content: string }
  | { property: string; content: string }
  | { charSet: string };

export type LinkEntry = Record<string, string>;
export type HeadScript = { type: string; children: string };

export type PageMetaInput = {
  title: string;
  description: string;
  /** Absolute canonical URL. */
  canonical: string;
  /** Absolute image URL; defaults to the site default OG image. */
  image?: string;
  imageWidth?: number;
  imageHeight?: number;
  /**
   * Share-card headline when it should differ from <title> (for example the
   * Thai name plus the original title). Never changes the document title.
   */
  ogTitle?: string;
  /** og:type — website | video.movie | video.tv_show | video.episode | article */
  type?: string;
  siteName: string;
  locale?: string;
  noindex?: boolean;
  prev?: string;
  next?: string;
  rssUrl?: string;
  preloadImage?: string;
  /** JSON-LD objects; serialized by serializeJsonLd (never raw JSON.stringify). */
  jsonLd?: Record<string, unknown>[];
  extraRobots?: string;
  /** Google Search Console verification meta tag (public token). */
  gscToken?: string;
};

export type PageHead = {
  meta: MetaEntry[];
  links: LinkEntry[];
  scripts: HeadScript[];
};

/** Keep " | SiteName" intact while trimming the main part to the SEO budget. */
export function composeTitle(main: string, siteName: string, max = TITLE_MAX): string {
  const suffix = ` | ${siteName}`;
  const cleanMain = cleanText(main);
  if (Array.from(suffix).length >= max) return truncateSeo(cleanMain, max);
  const budget = max - Array.from(suffix).length;
  if (Array.from(cleanMain).length <= budget) return `${cleanMain}${suffix}`;
  return `${truncateSeo(cleanMain, budget)}${suffix}`;
}

/**
 * JSON-LD serializer: escapes `<`, `>`, `/`, U+2028 and U+2029 so a title such
 * as `</script><script>alert(1)</script>` can never break out of the script tag.
 */
export function serializeJsonLd(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/\//g, "\\/")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

/** Serialize an array of JSON-LD nodes, skipping undefined nodes. */
export function serializeJsonLdList(nodes: (Record<string, unknown> | null | undefined)[]): HeadScript[] {
  return nodes
    .filter((node): node is Record<string, unknown> => Boolean(node))
    .map((node) => ({ type: "application/ld+json", children: serializeJsonLd(node) }));
}

/**
 * Central head builder used by every route. Absolute URLs must be built with
 * the SITE_URL config before calling. Values stay raw here because React/TanStack
 * escapes meta attributes on SSR; XML/sitemap builders escape explicitly.
 */
export function buildPageMeta(input: PageMetaInput, config?: Pick<SiteConfig, "defaultOgImage">): PageHead {
  const title = truncateSeo(input.title, TITLE_MAX);
  const shareTitle = truncateSeo(input.ogTitle?.trim() || input.title, OG_TITLE_MAX);
  const description = truncateSeo(input.description, DESCRIPTION_MAX);
  const image = input.image || config?.defaultOgImage || "";
  const type = input.type || "website";
  const locale = input.locale || "th_TH";
  const robots = input.noindex
    ? "noindex,follow"
    : `index,follow${input.extraRobots ? `,${input.extraRobots}` : ""}`;

  const meta: MetaEntry[] = [
    { title },
    { name: "description", content: description },
    { name: "robots", content: robots },
    { property: "og:title", content: shareTitle },
    { property: "og:description", content: description },
    { property: "og:type", content: type },
    { property: "og:url", content: input.canonical },
    { property: "og:site_name", content: input.siteName },
    { property: "og:locale", content: locale },
    { name: "twitter:card", content: "summary_large_image" },
    { name: "twitter:title", content: shareTitle },
    { name: "twitter:description", content: description },
  ];
  if (image) {
    meta.push(
      { property: "og:image", content: image },
      { property: "og:image:alt", content: shareTitle },
      { name: "twitter:image", content: image },
      { name: "twitter:image:alt", content: shareTitle },
    );
    if (input.imageWidth) meta.push({ property: "og:image:width", content: String(input.imageWidth) });
    if (input.imageHeight) meta.push({ property: "og:image:height", content: String(input.imageHeight) });
  }

  if (input.gscToken) meta.push({ name: "google-site-verification", content: input.gscToken });

  const links: LinkEntry[] = [{ rel: "canonical", href: input.canonical }];
  if (input.prev) links.push({ rel: "prev", href: input.prev });
  if (input.next) links.push({ rel: "next", href: input.next });
  if (input.rssUrl) {
    links.push({ rel: "alternate", type: "application/rss+xml", title: `${input.siteName} RSS`, href: input.rssUrl });
  }
  if (input.preloadImage) {
    links.push({
      rel: "preload",
      as: "image",
      href: input.preloadImage,
      fetchPriority: "high",
    });
  }

  const jsonLdNodes = input.jsonLd ?? [];
  return {
    meta,
    links,
    scripts: serializeJsonLdList(jsonLdNodes),
  };
}

/** Helper for site-relative images and paths with SITE_URL as the base. */
export function siteAbsolute(siteUrl: string, pathOrUrl: string): string {
  return absoluteUrl(siteUrl, pathOrUrl);
}
