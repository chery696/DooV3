import { createFileRoute } from "@tanstack/react-router";
import { createHash } from "node:crypto";
import { auth } from "@/lib/auth/server";
import { getSql } from "@/lib/db";
import {
  RateLimitError,
  clientIpKey,
  enforceMemoryRateLimit,
  enforceRateLimit,
  rateLimitHeaders,
} from "@/lib/security/rate-limit.server";
import { installProcessGuards, logServerError } from "@/lib/resilience.server";

installProcessGuards();

/** Auth payloads are small JSON documents; refuse anything larger up front. */
const AUTH_MAX_BODY_BYTES = 64 * 1024;

type AuthRule = {
  limit: number;
  window: number;
  /** Also limit by the login identifier (e-mail/username) across IPs. */
  identifier?: { limit: number; window: number };
  /** Persist in the shared `rate_limits` table as well as in memory. */
  persistent?: boolean;
};

function authPathOf(url: URL): string {
  const index = url.pathname.indexOf("/api/auth");
  const rest = index >= 0 ? url.pathname.slice(index + "/api/auth".length) : url.pathname;
  return rest.replace(/\/+$/, "").toLowerCase() || "/";
}

function ruleFor(path: string): AuthRule {
  const p = path.startsWith("/") ? path : `/${path}`;
  if (p === "/sign-in/email" || p === "/sign-in/username") {
    return { limit: 30, window: 300, identifier: { limit: 12, window: 300 }, persistent: true };
  }
  if (p === "/sign-up/email") {
    return { limit: 8, window: 600, identifier: { limit: 5, window: 600 }, persistent: true };
  }
  if (
    p === "/two-factor/verify-totp" ||
    p === "/two-factor/verify-backup-code" ||
    p === "/two-factor/enable" ||
    p === "/two-factor/disable" ||
    p === "/two-factor/generate-backup-codes"
  ) {
    return { limit: 12, window: 60, persistent: true };
  }
  if (
    p === "/change-password" ||
    p === "/set-password" ||
    p === "/forget-password" ||
    p === "/reset-password" ||
    p === "/update-user" ||
    p === "/change-email" ||
    p === "/delete-user" ||
    p === "/revoke-sessions" ||
    p === "/revoke-other-sessions" ||
    p === "/change-password" ||
    p.startsWith("/admin/")
  ) {
    return { limit: 12, window: 300, persistent: true };
  }
  // Session reads and sign-out are frequent; a generous per-IP ceiling still
  // stops floods without blocking normal navigation.
  return { limit: 600, window: 60 };
}

function jsonError(status: number, message: string, code: string, extra?: HeadersInit): Response {
  const headers = new Headers(extra);
  headers.set("content-type", "application/json; charset=utf-8");
  headers.set("cache-control", "no-store");
  headers.set("x-content-type-options", "nosniff");
  return new Response(JSON.stringify({ code, message, error: message }), { status, headers });
}

function rateLimitReply(error: RateLimitError): Response {
  return jsonError(429, error.message, "RATE_LIMITED", rateLimitHeaders(error));
}

async function identifierOf(request: Request): Promise<string> {
  const length = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(length) && length > AUTH_MAX_BODY_BYTES) return "";
  try {
    const body = (await request.clone().json()) as {
      email?: unknown;
      username?: unknown;
      login?: unknown;
    } | null;
    if (!body || typeof body !== "object") return "";
    const raw =
      typeof body.email === "string"
        ? body.email
        : typeof body.username === "string"
          ? body.username
          : typeof body.login === "string"
            ? body.login
            : "";
    const clean = raw.trim().toLowerCase().slice(0, 200);
    if (!clean) return "";
    return createHash("sha256").update(`id:${clean}`).digest("hex").slice(0, 32);
  } catch {
    return "";
  }
}

async function handle(request: Request): Promise<Response> {
  const method = request.method.toUpperCase();
  if (method !== "GET" && method !== "POST" && method !== "OPTIONS") {
    return jsonError(405, "ไม่รองรับคำสั่งนี้", "METHOD_NOT_ALLOWED", { allow: "GET, POST, OPTIONS" });
  }
  if (method === "POST") {
    const declared = Number(request.headers.get("content-length") ?? "0");
    if (Number.isFinite(declared) && declared > AUTH_MAX_BODY_BYTES) {
      return jsonError(413, "ข้อมูลที่ส่งมามีขนาดใหญ่เกินกำหนด", "PAYLOAD_TOO_LARGE");
    }
  }

  const url = new URL(request.url);
  const path = authPathOf(url);
  const rule = ruleFor(path);
  const ip = clientIpKey(request);

  try {
    // Layer 1: in-memory IP gate on every auth request (per path, so a
    // sign-in flood cannot consume another endpoint's allowance).
    enforceMemoryRateLimit(`auth-ip:${path}:${ip}`, rule.limit, rule.window);
    if (rule.identifier && method === "POST") {
      const identifier = await identifierOf(request);
      if (identifier) {
        // Layer 2: same identifier across many IPs (credential stuffing /
        // distributed password guessing). In-memory gate plus shared DB.
        enforceMemoryRateLimit(`auth-id:${path}:${identifier}`, rule.identifier.limit, rule.identifier.window);
        if (rule.persistent) {
          const sql = await getSql();
          await enforceRateLimit(
            sql,
            `auth-id:${path}:${identifier}`,
            rule.identifier.limit,
            rule.identifier.window,
          );
        }
      }
    }
    if (rule.persistent) {
      // Layer 3: shared counter across serverless instances.
      const sql = await getSql();
      await enforceRateLimit(sql, `auth-ip:${ip}:${path}`, rule.limit, rule.window);
    }
    const response = await auth.handler(request);
    // Ensure auth JSON is never cached by a shared cache.
    if (url.pathname.startsWith("/api/auth")) {
      const headers = new Headers(response.headers);
      headers.set("cache-control", "private, no-store");
      headers.set("x-content-type-options", "nosniff");
      if (response.status === 429) {
        // Better Auth emits x-retry-after; expose the standard header too so
        // clients/proxies can back off correctly.
        const raw = headers.get("retry-after") ?? headers.get("x-retry-after") ?? "";
        const seconds = Math.max(1, Math.ceil(Number(raw) || 60));
        headers.set("retry-after", String(Math.min(seconds, 3600)));
      }
      return new Response(response.body, {
        status: response.status,
        statusText: response.statusText,
        headers,
      });
    }
    return response;
  } catch (err) {
    if (err instanceof RateLimitError) return rateLimitReply(err);
    logServerError("auth route failed", err);
    return jsonError(500, "ระบบยืนยันตัวตนขัดข้องชั่วคราว กรุณาลองใหม่อีกครั้ง", "AUTH_UNAVAILABLE");
  }
}

export const Route = createFileRoute("/api/auth/$")({
  server: {
    handlers: {
      GET: ({ request }) => handle(request),
      POST: ({ request }) => handle(request),
      OPTIONS: ({ request }) => handle(request),
    },
  },
});
