/**
 * Privacy/security response headers + crash-safe error wrapping (global Nitro
 * middleware).
 *
 * The header rules live in `src/lib/security/headers.ts`, used through
 * `src/lib/resilience.server.ts`, which is also used by the TanStack Start
 * request middleware. Keeping one implementation means dev and the deployed
 * server cannot drift apart.
 */
import {
  cleanErrorResponse,
  exceedsRequestSizeLimit,
  installProcessGuards,
  logServerError,
  securityHeadersFor,
} from "../../src/lib/resilience.server";

installProcessGuards();

interface HeaderEvent {
  url: URL;
  req: { method: string; headers: Headers };
}

export default async function securityHeadersMiddleware(
  event: HeaderEvent,
  next: () => unknown | Promise<unknown>,
): Promise<unknown> {
  const proto = event.req.headers.get("x-forwarded-proto") ?? event.url.protocol.replace(":", "");
  const method = (event.req.method ?? "GET").toUpperCase();
  const requestMethod = ["GET", "HEAD", "OPTIONS", "POST", "PUT", "PATCH", "DELETE"].includes(method)
    ? method
    : "GET";
  // Only headers/URL are inspected here; no body is attached, so a streaming
  // upload is never reconstructed or buffered by this middleware.
  const request = new Request(event.url.toString(), {
    method: requestMethod,
    headers: event.req.headers,
  });

  if (exceedsRequestSizeLimit(request, event.url.pathname)) {
    return cleanErrorResponse(
      request,
      event.url.pathname,
      413,
      "ข้อมูลที่ส่งมามีขนาดใหญ่เกินกำหนด",
      "PAYLOAD_TOO_LARGE",
    );
  }

  let response: unknown;
  try {
    response = await next();
  } catch (err) {
    logServerError(`nitro request failed (${event.url.pathname})`, err);
    return cleanErrorResponse(
      request,
      event.url.pathname,
      500,
      "ระบบขัดข้องชั่วคราว กรุณาลองใหม่อีกครั้ง",
      "INTERNAL_ERROR",
    );
  }
  if (!(response instanceof Response)) return response;

  const headers = securityHeadersFor(response.headers, event.url.pathname, proto);
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}
