import { createServerFn } from "@tanstack/react-start";
import { absoluteUrl, getSiteConfig } from "./config";
import type { CategorySummary, SeoTitle } from "./model";
import { listSlugRedirects, loadSeoCatalog } from "./queries.server";

export type SeoConfig = {
  siteUrl: string;
  siteName: string;
  defaultOgImage: string;
  gscToken: string;
  logoUrl: string;
};

export type SeoCatalogPayload = {
  titles: SeoTitle[];
  categories: CategorySummary[];
  redirects: Record<string, { slug: string; kind: string }>;
  config: SeoConfig;
};

function configFromEnv(): SeoConfig {
  const cfg = getSiteConfig();
  return {
    siteUrl: cfg.siteUrl,
    siteName: cfg.siteName,
    defaultOgImage: cfg.defaultOgImage,
    gscToken: cfg.gscVerificationToken,
    logoUrl: absoluteUrl(cfg.siteUrl, "/__grok/icon-180.png"),
  };
}

/**
 * Public published-only catalog + site config for all SEO route loaders.
 * Runs on the server (createServerFn) so SITE_URL/env stays server-side and
 * the client navigation receives serialized public data only.
 */
export const getSeoCatalogFn = createServerFn({ method: "GET" }).handler(async (): Promise<SeoCatalogPayload> => {
  const [catalog, redirects] = await Promise.all([loadSeoCatalog(), listSlugRedirects()]);
  return {
    titles: catalog.titles,
    categories: catalog.categories,
    redirects,
    config: configFromEnv(),
  };
});

export const getSeoConfigFn = createServerFn({ method: "GET" }).handler(async (): Promise<SeoConfig> => {
  return configFromEnv();
});
