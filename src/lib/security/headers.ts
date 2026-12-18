/**
 * Security response headers, shared by the Nitro middleware (production edge /
 * node) and the TanStack Start request middleware (dev and SSR). One function
 * means a header rule cannot exist in one path and be missing in the other.
 *
 * Cache rules:
 * - member HTML and API replies are `private, no-store`, so a shared proxy never
 *   replays one member's page to another;
 * - hashed static assets may be cached for a year (`immutable`);
 * - `/health` is private and uncached (it reports live checks).
 *
 * Framing: `frame-ancestors` replaces `X-Frame-Options` and allows the live
 * preview hosts (the app runs inside an iframe there) plus the app itself.
 * `X-Frame-Options` is intentionally absent because a same-origin-only header
 * would break the preview iframe. Strong CSP also restricts base URIs, plugins,
 * form targets, workers and script/style sources while keeping the player's
 * blob workers, HTTPS/HTTP video sources and HLS segments working.
 */
const STATIC_ASSET = /\.(js|mjs|css|woff2?|ttf|png|jpe?g|webp|avif|svg|ico|mp4|m3u8|ts)$/i;

export const DEFAULT_FRAME_ANCESTORS = [
  "'self'",
  "https://*.grok-sandbox.com",
  "https://*.grok.me",
  "https://grok.com",
  "https://*.grok.com",
];

export function isStaticAssetPath(pathname: string): boolean {
  return STATIC_ASSET.test(pathname);
}

function contentSecurityPolicy(frameAncestors: string[], dev: boolean): string {
  const ancestors = frameAncestors.length ? frameAncestors.join(" ") : "'self'";
  // grok.com serves the optional platform extension script injected by the
  // deploy chrome; everything else must come from this origin.
  const scripts = dev
    ? "'self' 'unsafe-inline' 'unsafe-eval' https://grok.com"
    : "'self' 'unsafe-inline' https://grok.com";
  return [
    "default-src 'self'",
    "base-uri 'self'",
    "object-src 'none'",
    "form-action 'self'",
    `frame-ancestors ${ancestors}`,
    "img-src 'self' data: blob: https: http:",
    "media-src 'self' blob: data: https: http:",
    "font-src 'self' data:",
    "style-src 'self' 'unsafe-inline'",
    `script-src ${scripts}`,
    "worker-src 'self' blob:",
    "connect-src 'self' https: http: ws: wss: blob:",
    "frame-src 'self' https: http:",
    "manifest-src 'self'",
  ].join("; ");
}

/** Return a copy of `headers` with the security and cache rules applied. */
export function applySecurityHeaders(
  headers: Headers,
  opts: {
    pathname: string;
    proto: string;
    dev?: boolean;
    frameAncestors?: string[];
  },
): Headers {
  const next = new Headers(headers);
  next.set("x-content-type-options", "nosniff");
  next.set("referrer-policy", "strict-origin-when-cross-origin");
  next.set("permissions-policy", "camera=(), microphone=(), geolocation=()");
  next.set("x-permitted-cross-domain-policies", "none");
  next.set("x-dns-prefetch-control", "off");
  if (!next.has("content-security-policy")) {
    next.set(
      "content-security-policy",
      contentSecurityPolicy(opts.frameAncestors ?? DEFAULT_FRAME_ANCESTORS, Boolean(opts.dev)),
    );
  }
  next.delete("x-powered-by");

  const path = opts.pathname;
  if (path.startsWith("/api/") || path === "/health") {
    next.set("cache-control", "private, no-store");
  } else if (!next.has("cache-control")) {
    next.set(
      "cache-control",
      isStaticAssetPath(path) ? "public, max-age=31536000, immutable" : "private, no-store",
    );
  }

  if (opts.proto === "https") {
    next.set("strict-transport-security", "max-age=31536000; includeSubDomains");
  }

  return next;
}
