/**
 * Pure same-origin / Fetch-Metadata checks (no request-context import) so the
 * CSRF rules can be unit tested without a TanStack server.
 */

export class CrossSiteRequestError extends Error {
  readonly status = 403;
  constructor() {
    super("Forbidden: cross-site request blocked");
    this.name = "CrossSiteRequestError";
  }
}

function expectedOrigins(request: Request): Set<string> {
  const out = new Set<string>();
  try {
    out.add(new URL(request.url).origin);
  } catch {
    /* ignore malformed request URL */
  }
  const headers = request.headers;
  const host = headers.get("x-forwarded-host") ?? headers.get("host");
  if (host) {
    const protoHeader = headers.get("x-forwarded-proto");
    const urlProto = (() => {
      try {
        return new URL(request.url).protocol.replace(":", "");
      } catch {
        return "https";
      }
    })();
    const protos = new Set<string>();
    if (protoHeader) {
      for (const p of protoHeader.split(",")) {
        const value = p.trim().toLowerCase();
        if (value === "http" || value === "https") protos.add(value);
      }
    }
    protos.add(urlProto);
    for (const proto of protos) {
      for (const h of host.split(",")) {
        const value = h.trim();
        if (value) out.add(`${proto}://${value}`);
      }
    }
  }
  return out;
}

/** Throw `CrossSiteRequestError` for a scripted cross-site/sibling request. */
export function assertSameSiteRequestFor(request: Request): void {
  const h = request.headers;
  const site = h.get("sec-fetch-site");
  if (site && site !== "same-origin" && site !== "none") {
    // A top-level GET navigation (e.g. a redirect or normal page load) is fine
    // even when it is cross-site; scripted requests never set navigate mode.
    const dest = h.get("sec-fetch-dest");
    const isTopLevelGet =
      h.get("sec-fetch-mode") === "navigate" &&
      request.method === "GET" &&
      dest !== "object" &&
      dest !== "embed";
    if (!isTopLevelGet) throw new CrossSiteRequestError();
  }

  const method = request.method.toUpperCase();
  if (method === "GET" || method === "HEAD" || method === "OPTIONS") return;
  const originHeader = h.get("origin");
  if (!originHeader) return; // non-browser client or same-origin GET-like fetch
  // Modern browsers mark same-origin requests explicitly; accepting that when a
  // reverse proxy rewrites Host avoids false positives without weakening CSRF
  // (a cross-site request already failed the Sec-Fetch-Site check above).
  if (site === "same-origin") return;
  let origin: string;
  try {
    origin = new URL(originHeader).origin;
  } catch {
    throw new CrossSiteRequestError();
  }
  const allowed = expectedOrigins(request);
  if (!allowed.has(origin)) throw new CrossSiteRequestError();
}
