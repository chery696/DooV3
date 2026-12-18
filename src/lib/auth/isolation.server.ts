import { getRequest } from "@tanstack/react-start/server";
import { assertSameSiteRequestFor, CrossSiteRequestError } from "./same-site.ts";

/**
 * Fetch-Metadata sibling isolation + same-origin check for state-changing calls.
 *
 * Apps deployed on `*.grok.me` are "same-site" to each other but MUTUALLY
 * UNTRUSTED, and a `SameSite=Lax` session cookie IS sent on same-site
 * subrequests — so without this, a malicious sibling could make a SCRIPTED
 * (fetch/XHR/form-POST) request to this app's server functions and ride this
 * app's session cookie.
 *
 * We allow only: same-origin requests (this app's own client), non-browser
 * requests (SSR / server-to-server, which send no `Sec-Fetch-Site`), and
 * top-level GET navigations. Every cross-site / same-site scripted request is
 * rejected. For unsafe methods that carry an `Origin` header, the origin must
 * also match this host (using proxy-forwarded headers), which blocks a form
 * post from another site even when Fetch Metadata is absent.
 *
 * Enforced at `authMiddleware`, `optionalAuth`, the media upload route and the
 * admin media guard.
 */
export { CrossSiteRequestError };

/** Read the active request (when there is one) and apply the CSRF rules. */
export function assertSameSiteRequest(requestArg?: Request): void {
  const request = requestArg ?? getRequest();
  if (!request) return; // no request context (e.g., build) — nothing to guard
  assertSameSiteRequestFor(request);
}
