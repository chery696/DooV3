import { createHash } from "node:crypto";
import {
  getRequest,
  getRequestIP,
  setResponseHeader,
  setResponseStatus,
} from "@tanstack/react-start/server";
import type { Sql } from "../db";
import {
  BoundedMemoryRateLimiter,
  ConcurrencyLimiter,
  RateLimitError,
  rateLimitHeaders,
} from "./rate-limit-core.ts";

export { RateLimitError, rateLimitHeaders };

/**
 * Rate limiting + abuse protection shared by server functions and HTTP routes.
 *
 * Two layers:
 *   1. A bounded in-memory fixed window runs first. It answers floods in O(1)
 *      and protects the database from being hammered by the limiter itself.
 *   2. Database-backed counters (`rate_limits`) keep the limit consistent
 *      across serverless instances. If the database is temporarily down, the
 *      in-memory window still enforces the limit, so the site stays protected
 *      instead of failing open.
 *
 * All limiters throw `RateLimitError` (status 429, `retryAfterSeconds`) so HTTP
 * routes can answer with `Retry-After` and server functions can show a clear
 * Thai message without crashing the request handler.
 */
/** Best effort: attach 429 + Retry-After to the current response (server fn / route). */
function markRateLimited(error: RateLimitError): RateLimitError {
  try {
    setResponseStatus(429);
    setResponseHeader("retry-after", String(error.retryAfterSeconds));
    setResponseHeader("cache-control", "no-store");
  } catch {
    /* outside a request context (e.g. unit test) — nothing to mark */
  }
  return error;
}

function failRateLimited(error: RateLimitError): never {
  throw markRateLimited(error);
}

const globalRef = globalThis as typeof globalThis & {
  __chemRateLimitMemoryV2__?: BoundedMemoryRateLimiter;
  __chemRateLimitConcurrencyV2__?: ConcurrencyLimiter;
};

const memory = (globalRef.__chemRateLimitMemoryV2__ ??= new BoundedMemoryRateLimiter(25_000));
const concurrency = (globalRef.__chemRateLimitConcurrencyV2__ ??= new ConcurrencyLimiter());

/** Consume one hit from an in-memory fixed window. Exported for callers/tests. */
export function consumeMemoryWindow(
  key: string,
  limit: number,
  windowSeconds: number,
  now = Date.now(),
): { allowed: boolean; hits: number; retryAfterSeconds: number } {
  return memory.consume(key, limit, windowSeconds, now);
}

/** Throw 429 when the in-memory window is over the limit. */
export function enforceMemoryRateLimit(key: string, limit: number, windowSeconds: number): void {
  const result = consumeMemoryWindow(key, limit, windowSeconds);
  if (!result.allowed) failRateLimited(new RateLimitError(result.retryAfterSeconds));
}

function hashValue(value: string): string {
  return createHash("sha256").update(value).digest("hex").slice(0, 32);
}

function validIp(raw: string): string {
  const value = raw.trim().replace(/^"|"$/g, "");
  if (!value || value.length > 80) return "";
  // IPv4 / IPv6 (optionally with a port) only. Anything else is ignored so a
  // forged header cannot inject log text or map keys.
  if (/^\[?[0-9a-fA-F:.]+\]?(?::\d{1,5})?$/.test(value)) return value;
  return "";
}

function firstHeader(request: Request, names: string[]): string {
  for (const name of names) {
    const value = request.headers.get(name);
    if (value && value.trim()) return value;
  }
  return "";
}

/**
 * Stable, privacy-preserving client key from proxy headers. Raw IP addresses are
 * never stored. Priority: CDN single-IP header → x-real-ip → the right-most
 * x-forwarded-for entry (the one appended by the nearest proxy, which a client
 * cannot choose when a proxy is present).
 */
export function clientIpKey(request?: Request | null): string {
  const req = request ?? safeRequest();
  if (!req) return "unknown";
  const cf = validIp(firstHeader(req, ["cf-connecting-ip"]));
  const real = validIp(firstHeader(req, ["x-real-ip"]));
  const xffRaw = firstHeader(req, ["x-forwarded-for"]);
  const xffParts = xffRaw
    .split(",")
    .map((part) => validIp(part))
    .filter(Boolean);
  let ip = cf || real || xffParts[xffParts.length - 1] || "";
  if (!ip) {
    // Direct Node/Termux deployments have no proxy headers; read the socket
    // address from the request context instead of pooling everyone as "unknown".
    try {
      const socketIp = validIp(getRequestIP({ xForwardedFor: false }) ?? "");
      if (socketIp) ip = socketIp;
    } catch {
      /* no request context */
    }
  }
  return ip ? hashValue(`ip:${ip}`) : "unknown";
}

function safeRequest(): Request | null {
  try {
    return getRequest() ?? null;
  } catch {
    return null;
  }
}

function requestIpFrom(request?: Request | null): string {
  return clientIpKey(request ?? safeRequest());
}

/**
 * Apply an in-memory limit by client IP, optionally also by verified user id.
 * `userId` must come from the verified session — never from client input.
 */
export function enforceRequestMemoryRateLimit(
  scope: string,
  limit: number,
  windowSeconds: number,
  options?: { request?: Request | null; userId?: string | null; userLimit?: number },
): void {
  const ip = requestIpFrom(options?.request);
  enforceMemoryRateLimit(`ip:${scope}:${ip}`, limit, windowSeconds);
  if (options?.userId) {
    const userLimit = options.userLimit ?? Math.max(1, Math.floor(limit * 2));
    enforceMemoryRateLimit(`user:${scope}:${options.userId}`, userLimit, windowSeconds);
  }
}

/**
 * Database-backed fixed-window limiter (with an in-memory fast gate).
 * If the database is unavailable, the in-memory gate still enforces the limit
 * so an outage cannot be used to bypass protection.
 */
export async function enforceRateLimit(
  sql: Sql,
  key: string,
  limit: number,
  windowSeconds: number,
): Promise<void> {
  const local = consumeMemoryWindow(`db:${key}`, limit, windowSeconds);
  if (!local.allowed) failRateLimited(new RateLimitError(local.retryAfterSeconds));

  const safeLimit = Math.max(1, Math.floor(limit));
  const windowMs = Math.max(1, Math.floor(windowSeconds)) * 1000;
  const now = Date.now();
  const bucket = Math.floor(now / windowMs) * windowMs;
  const retryAfterSeconds = Math.max(1, Math.ceil((bucket + windowMs - now) / 1000));
  const windowStart = new Date(bucket).toISOString();

  try {
    const rows = await sql<{ hits: number }>`
      insert into rate_limits (key, window_start, hits)
      values (${key}, ${windowStart}, 1)
      on conflict (key, window_start) do update set hits = rate_limits.hits + 1
      returning hits
    `;
    const hits = Number(rows[0]?.hits ?? 1);
    if (Math.random() < 0.02) {
      await sql`delete from rate_limits where window_start < now() - interval '1 day'`.catch(
        () => [],
      );
    }
    if (hits > safeLimit) failRateLimited(new RateLimitError(retryAfterSeconds));
  } catch (err) {
    if (err instanceof RateLimitError) throw err;
    // Database trouble must not take the endpoint down or fail open completely:
    // the in-memory gate above already accepted this hit against the limit.
    console.error("[rate-limit] counter store unavailable; memory gate kept active");
  }
}

/** Per-key concurrency slot; returns null when the caller already holds `max`. */
export function acquireConcurrencySlot(key: string, max: number): (() => void) | null {
  return concurrency.acquire(key, max);
}
