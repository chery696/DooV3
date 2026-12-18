import { createMiddleware, createStart } from "@tanstack/react-start";

/**
 * Apply security and cache headers on every app response, in dev and in
 * production. The Nitro middleware in `server/middleware/security-headers.ts`
 * uses the same header function for responses that do not pass through Start.
 *
 * The same wrapper also:
 * - refuses oversized non-streaming request bodies (the chunked upload route
 *   enforces its own per-chunk limit and is skipped here),
 * - catches unexpected server errors and answers with a clean generic page or
 *   JSON body (never a stack trace), while logging the details server-side.
 */
function requestProto(request: Request): string {
  const url = new URL(request.url);
  const forwarded = request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim();
  return forwarded || url.protocol.replace(":", "");
}

export const securityHeaders = createMiddleware({ type: "request" }).server(
  async ({ request, pathname, next }) => {
    const resilience = await import("./lib/resilience.server");
    resilience.installProcessGuards();
    const proto = requestProto(request);

    if (resilience.exceedsRequestSizeLimit(request, pathname)) {
      return resilience.cleanErrorResponse(
        request,
        pathname,
        413,
        "ข้อมูลที่ส่งมามีขนาดใหญ่เกินกำหนด",
        "PAYLOAD_TOO_LARGE",
      );
    }

    try {
      const result = await next();
      const headers = resilience.securityHeadersFor(result.response.headers, pathname, proto);
      if (result.response.status === 429 && !headers.has("retry-after")) {
        // TanStack's server-function error handler keeps only the response
        // status; recover Retry-After from the request event headers so 429
        // replies from server functions carry it too.
        try {
          const { getResponseHeader } = await import("@tanstack/react-start/server");
          const retryAfter = getResponseHeader("retry-after");
          if (retryAfter) headers.set("retry-after", retryAfter);
          headers.set("cache-control", "no-store");
        } catch {
          /* no response context */
        }
      }
      return {
        ...result,
        response: new Response(result.response.body, {
          status: result.response.status,
          statusText: result.response.statusText,
          headers,
        }),
      };
    } catch (err) {
      resilience.logServerError(`request failed (${pathname})`, err);
      return resilience.cleanErrorResponse(
        request,
        pathname,
        500,
        "ระบบขัดข้องชั่วคราว กรุณาลองใหม่อีกครั้ง",
        "INTERNAL_ERROR",
      );
    }
  },
);

export const startInstance = createStart(() => ({
  requestMiddleware: [securityHeaders],
}));
