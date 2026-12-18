/**
 * SEO site configuration — absolute URLs always come from SITE_URL.
 * ต้องตั้ง SITE_URL ใน 환경변수 (เช่น https://example.com) เพื่อให้ canonical,
 * og:url, JSON-LD, sitemap และ RSS ใช้โดเมนจริงเดียวกันทั้งหมด.
 */
export const DEFAULT_SITE_NAME = "ChemStream+";
export const DEFAULT_OG_IMAGE_PATH = "/og.jpg";
/**
 * Dev fallback only: production env-check warns when SITE_URL is missing.
 * Must match the dev server port, otherwise og:image / og:url / JSON-LD point
 * at a dead origin and every share card breaks locally.
 */
export const DEV_SITE_URL = "http://localhost:8080";

export type SiteConfig = {
  siteUrl: string;
  siteName: string;
  defaultOgImage: string;
  gscVerificationToken: string;
  locale: string;
};

export function normalizeSiteUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, "");
  if (!trimmed) return "";
  try {
    const url = new URL(trimmed);
    if (url.protocol !== "http:" && url.protocol !== "https:") return "";
    return `${url.origin}${url.pathname.replace(/\/+$/, "")}`;
  } catch {
    return "";
  }
}

export function getSiteConfig(env: Record<string, string | undefined> = process.env): SiteConfig {
  const explicit = normalizeSiteUrl(env.SITE_URL ?? "");
  const authFallback = normalizeSiteUrl(env.BETTER_AUTH_URL ?? "");
  const siteUrl = explicit || authFallback || DEV_SITE_URL;
  const siteName = (env.SITE_NAME ?? "").trim() || DEFAULT_SITE_NAME;
  const ogRaw = (env.OG_DEFAULT_IMAGE ?? "").trim() || DEFAULT_OG_IMAGE_PATH;
  const defaultOgImage = /^https?:\/\//i.test(ogRaw)
    ? ogRaw
    : absoluteUrl(siteUrl, ogRaw);
  return {
    siteUrl,
    siteName,
    defaultOgImage,
    gscVerificationToken: (env.GSC_VERIFICATION_TOKEN ?? "").trim(),
    locale: "th_TH",
  };
}

/** Turn a root-relative path into an absolute URL; absolute URLs pass through. */
export function absoluteUrl(siteUrl: string, pathOrUrl: string): string {
  const value = (pathOrUrl || "").trim();
  if (/^https?:\/\//i.test(value)) return value;
  const base = siteUrl.replace(/\/+$/, "");
  if (!value) return `${base}/`;
  return `${base}${value.startsWith("/") ? "" : "/"}${value}`;
}
