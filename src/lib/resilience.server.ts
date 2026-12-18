/**
 * Server resilience helpers (server-only).
 *
 * - Installs process-level guards for `unhandledRejection` and
 *   `uncaughtException` once per process, with bounded, safe log lines.
 * - Sanitizes errors thrown by server functions: expected Thai domain errors
 *   pass through, while raw database/driver errors are logged server-side and
 *   replaced with a generic message so table names, SQL or paths never reach
 *   the browser.
 */
import { CrossSiteRequestError } from "./auth/isolation.server";
import { applySecurityHeaders, DEFAULT_FRAME_ANCESTORS } from "./security/headers";
import { RateLimitError } from "./security/rate-limit.server";

const globalRef = globalThis as typeof globalThis & {
  __chemProcessGuardsInstalled__?: boolean;
};

function describeUnknown(value: unknown): string {
  if (value instanceof Error) {
    const code = (value as { code?: unknown }).code;
    const head = `${value.name}${code ? ` (${String(code)})` : ""}: ${value.message}`;
    const stack = value.stack ? `\n${value.stack.split("\n").slice(0, 8).join("\n")}` : "";
    return `${head}${stack}`.slice(0, 2000);
  }
  if (typeof value === "string") return value.slice(0, 2000);
  try {
    return JSON.stringify(value).slice(0, 2000);
  } catch {
    return String(value).slice(0, 2000);
  }
}

/** Log a server error safely: details stay in server logs, never in replies. */
export function logServerError(context: string, error: unknown): void {
  console.error(`[server] ${context}: ${describeUnknown(error)}`);
}

/** Keep the Node process alive on stray rejections/exceptions and log them. */
export function installProcessGuards(): void {
  if (typeof process === "undefined" || typeof process.on !== "function") return;
  if (globalRef.__chemProcessGuardsInstalled__) return;
  globalRef.__chemProcessGuardsInstalled__ = true;

  process.on("unhandledRejection", (reason) => {
    logServerError("unhandledRejection", reason);
  });
  process.on("uncaughtException", (error) => {
    logServerError("uncaughtException", error);
  });
}

const THAI_TEXT = /[\u0E00-\u0E7F]/;

function isKnownSafeError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  if (error instanceof RateLimitError || error instanceof CrossSiteRequestError) return true;
  // TanStack Router not-found responses (used to hide admin endpoints with 404).
  if ((error as { isNotFound?: unknown }).isNotFound === true) return true;
  const err = error as { name?: unknown; message?: unknown; status?: unknown };
  const name = typeof err.name === "string" ? err.name : "";
  if (name === "UnauthorizedError" || name === "MediaError") return true;
  const status = Number(err.status);
  if (status >= 400 && status < 500) return true;
  // Domain/validation errors in this app are written in Thai and short. Raw
  // database/driver errors are English technical strings (SQL, table names).
  const message = typeof err.message === "string" ? err.message : "";
  return Boolean(message) && message.length <= 300 && THAI_TEXT.test(message);
}

/**
 * Replace unexpected technical errors with a clear, safe message. The original
 * error is written to the server log for debugging.
 */
export function sanitizeServerFnError(error: unknown): Error {
  if (isKnownSafeError(error)) return error as Error;
  logServerError("unexpected server function error", error);
  return new Error("ทำรายการไม่สำเร็จ กรุณาลองใหม่อีกครั้ง");
}

const MAX_BODY_BYTES = 16 * 1024 * 1024;

/** Global request body cap (raw routes with their own streaming cap are skipped). */
export function exceedsRequestSizeLimit(request: Request, pathname: string): boolean {
  if (pathname.startsWith("/api/media/upload")) return false;
  const method = request.method.toUpperCase();
  if (method === "GET" || method === "HEAD" || method === "OPTIONS") return false;
  const raw = request.headers.get("content-length");
  if (!raw) return false;
  const length = Number(raw);
  return Number.isFinite(length) && length > MAX_BODY_BYTES;
}

export { MAX_BODY_BYTES };

function forwardedProto(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim();
  if (forwarded === "http" || forwarded === "https") return forwarded;
  try {
    return new URL(request.url).protocol.replace(":", "") || "http";
  } catch {
    return "http";
  }
}

function configuredFrameAncestors(): string[] {
  const raw = (process.env.FRAME_ANCESTORS ?? "").trim();
  if (!raw) return DEFAULT_FRAME_ANCESTORS;
  const list = raw
    .split(",")
    .map((item) => item.trim())
    .filter((item) => item && !/[;\r\n]/.test(item));
  return list.length ? list : DEFAULT_FRAME_ANCESTORS;
}

/** Apply the app's single source of security/cache headers to a response. */
export function securityHeadersFor(headers: Headers, pathname: string, proto: string): Headers {
  return applySecurityHeaders(headers, {
    pathname,
    proto,
    dev: process.env.NODE_ENV !== "production",
    frameAncestors: configuredFrameAncestors(),
  });
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** Clean, safe error reply for unexpected middleware failures or oversized bodies. */
export function cleanErrorResponse(
  request: Request,
  pathname: string,
  status: number,
  message: string,
  code: string,
): Response {
  const proto = forwardedProto(request);
  const accept = request.headers.get("accept") ?? "";
  const wantsHtml = accept.includes("text/html");
  const isJson =
    pathname.startsWith("/api/") ||
    pathname === "/health" ||
    accept.includes("application/json") ||
    !wantsHtml;
  if (isJson) {
    const headers = securityHeadersFor(
      new Headers({ "content-type": "application/json; charset=utf-8" }),
      pathname,
      proto,
    );
    headers.set("cache-control", "no-store");
    return new Response(JSON.stringify({ ok: false, error: message, code }), { status, headers });
  }
  const title = status === 413 ? "ข้อมูลใหญ่เกินกำหนด" : "ระบบขัดข้องชั่วคราว";
  const html = `<!doctype html><html lang="th"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeHtml(title)} — ChemStream+</title><style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0a0a11;color:#f5f5f7;font-family:system-ui,sans-serif;padding:24px;text-align:center}main{max-width:28rem}h1{font-size:1.25rem}a{color:#38bdf8}</style></head><body><main><h1>${escapeHtml(title)}</h1><p>${escapeHtml(message)}</p><p><a href="/">กลับหน้าแรก</a></p></main></body></html>`;
  const headers = securityHeadersFor(new Headers({ "content-type": "text/html; charset=utf-8" }), pathname, proto);
  headers.set("cache-control", "no-store");
  return new Response(html, { status, headers });
}
