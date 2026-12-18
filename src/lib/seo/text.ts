/**
 * Text helpers for SEO titles/descriptions. Pure — safe to unit test with
 * `node --experimental-strip-types`.
 */
export function escapeHtml(value: string): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** XML text escape for sitemap / RSS. */
export function escapeXml(value: string): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

/** Collapse whitespace/control chars so metadata stays on one line. */
export function cleanText(value: string): string {
  const stripped = Array.from(String(value ?? ""))
    .map((ch) => {
      const code = ch.charCodeAt(0);
      return code < 32 || code === 127 ? " " : ch;
    })
    .join("");
  return stripped.replace(/\s+/g, " ").trim();
}

/**
 * Truncate by visible characters without cutting mid-word when a natural break
 * exists near the limit. Thai has no spaces, so it falls back to a clean cut.
 */
export function truncateSeo(value: string, max: number, ellipsis = "…"): string {
  const text = cleanText(value);
  const chars = Array.from(text);
  if (chars.length <= max) return text;
  const budget = Math.max(1, max - Array.from(ellipsis).length);
  const head = chars.slice(0, budget).join("");
  const lastSpace = head.lastIndexOf(" ");
  const cut = lastSpace >= Math.floor(budget * 0.6) ? head.slice(0, lastSpace) : head;
  return `${cut.trimEnd()}${ellipsis}`;
}

/** Slugify that keeps Thai characters, lowercase Latin/digits and single dashes. */
export function seoSlugify(raw: string): string {
  return String(raw ?? "")
    .normalize("NFKC")
    .trim()
    .toLowerCase()
    .replace(/[\s_]+/g, "-")
    .replace(/[^\p{L}\p{N}\p{M}-]+/gu, "")
    .replace(/-+/g, "-")
    .replace(/^-+|-+$/g, "");
}
