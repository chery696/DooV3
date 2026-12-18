import { createMiddleware } from "@tanstack/react-start";

/**
 * Auth middleware for server functions — the standard way to get the caller's
 * verified user id. When deployed the session cookie is same-origin and rides
 * along automatically. In the live preview the client also forwards the bearer
 * token (partitioned cookies) via the `.client` hook below — call sites do not
 * thread it themselves.
 *
 * It also enforces a general per-IP/per-user request ceiling and sanitizes
 * unexpected technical errors before they reach the browser.
 */
export const authMiddleware = createMiddleware({ type: "function" })
  .client(async ({ next }) => {
    // Live preview (partitioned iframe): the session rides a bearer token, not a
    // cookie, so forward it to the server. Null when deployed (cookie auth), so
    // this is a no-op there.
    const { getBearerToken } = await import("./client");
    return next({ sendContext: { bearerToken: getBearerToken() ?? undefined } });
  })
  .server(async ({ next, context }) => {
    // ONLY import `*.server` modules here. This file is dual client/server
    // (bearer hook on the client). Keep imports `*.server` so Vite never ships
    // `@tanstack/react-start/server` to the browser.
    const { assertSameSiteRequest } = await import("./isolation.server");
    const { requireUserId } = await import("./verify.server");
    const { enforceRequestMemoryRateLimit } = await import("@/lib/security/rate-limit.server");
    const { sanitizeServerFnError } = await import("@/lib/resilience.server");
    // Reject scripted cross-site/sibling requests before touching per-user data.
    assertSameSiteRequest();
    const userId = await requireUserId(context.bearerToken);
    // Broad ceiling for every authenticated server function. Sensitive actions
    // add their own tighter limits inside `api.ts`.
    enforceRequestMemoryRateLimit("api-authenticated", 1200, 60, {
      userId,
      userLimit: 600,
    });
    try {
      return await next({ context: { userId } });
    } catch (err) {
      throw sanitizeServerFnError(err);
    }
  });
