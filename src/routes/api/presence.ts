import { createFileRoute } from "@tanstack/react-router";
import { randomUUID } from "node:crypto";
import { auth } from "@/lib/auth/server";
import { assertSameSiteRequest } from "@/lib/auth/isolation.server";
import { getSql } from "@/lib/db";
import { logServerError } from "@/lib/resilience.server";
import {
  RateLimitError,
  clientIpKey,
  enforceRequestMemoryRateLimit,
} from "@/lib/security/rate-limit.server";
import {
  ANON_COOKIE,
  isValidAnonId,
  maskIp,
  sanitizePresencePath,
} from "@/lib/presence/presence";

const MAX_BODY_BYTES = 2048;
const ANON_MAX_AGE = 60 * 60 * 24 * 365;

function readAnonCookie(request: Request): string | null {
  const header = request.headers.get("cookie") ?? "";
  for (const part of header.split(";")) {
    const [rawName, ...rest] = part.trim().split("=");
    if (rawName !== ANON_COOKIE) continue;
    const value = decodeURIComponent(rest.join("=") || "");
    return isValidAnonId(value) ? value : null;
  }
  return null;
}

function rawIp(request: Request): string {
  const headerKey = clientIpKey(request);
  const candidate =
    request.headers.get("cf-connecting-ip") ??
    request.headers.get("x-real-ip") ??
    (request.headers.get("x-forwarded-for") ?? "").split(",").pop()?.trim() ??
    "";
  // Prefer the readable address for the admin view, but never store more than
  // a masked form. Fall back to the hashed limiter key when no header exists.
  return maskIp(candidate || headerKey.slice(0, 12));
}

async function readPath(request: Request): Promise<string> {
  if (request.method === "GET") {
    const url = new URL(request.url);
    return sanitizePresencePath(url.searchParams.get("path") ?? "/");
  }
  try {
    const text = (await request.text()).slice(0, MAX_BODY_BYTES);
    if (!text) return "/";
    const body = JSON.parse(text) as { path?: unknown };
    return sanitizePresencePath(body?.path ?? "/");
  } catch {
    return "/";
  }
}

async function handle(request: Request): Promise<Response> {
  const json = (body: unknown, status = 200, extra?: HeadersInit) =>
    Response.json(body, {
      status,
      headers: { "cache-control": "no-store", ...(extra ?? {}) },
    });
  try {
    assertSameSiteRequest(request);
    enforceRequestMemoryRateLimit("presence", 240, 60, { request });
    const session = await auth.api
      .getSession({ headers: request.headers })
      .catch(() => null);
    const userId = session?.user?.id ?? null;
    const existingAnon = readAnonCookie(request);
    const anonId = existingAnon ?? randomUUID();
    const path = await readPath(request);
    const sql = await getSql();

    let displayName = "";
    if (userId) {
      const rows = await sql<{ display_name: string }>`
        select display_name from profiles where user_id = ${userId} limit 1
      `;
      displayName = rows[0]?.display_name || session?.user?.name || "สมาชิก";
    }

    const sessionKey = userId ? `user:${userId}` : `guest:${anonId}`;
    await sql`
      insert into presence (session_key, user_id, anon_id, display_name, ip, user_agent, path, last_seen)
      values (
        ${sessionKey}, ${userId}, ${userId ? null : anonId}, ${displayName.slice(0, 80)},
        ${rawIp(request)}, ${(request.headers.get("user-agent") ?? "").slice(0, 250)},
        ${path}, now()
      )
      on conflict (session_key) do update set
        user_id = excluded.user_id,
        anon_id = excluded.anon_id,
        display_name = case when excluded.display_name <> '' then excluded.display_name else presence.display_name end,
        ip = excluded.ip,
        user_agent = excluded.user_agent,
        path = excluded.path,
        last_seen = now()
    `;
    const online = await sql<{ n: number }>`
      select count(*)::int as n from presence where last_seen > now() - interval '5 minutes'
    `;
    const headers = new Headers();
    if (!existingAnon) {
      headers.set(
        "set-cookie",
        `${ANON_COOKIE}=${anonId}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${ANON_MAX_AGE}${
          new URL(request.url).protocol === "https:" ? "; Secure" : ""
        }`,
      );
    }
    return json({ ok: true, online: Number(online[0]?.n ?? 0), anonId }, 200, headers);
  } catch (error) {
    if (error instanceof RateLimitError) {
      return json(
        { ok: false, error: error.message },
        429,
        { "retry-after": String(error.retryAfterSeconds) },
      );
    }
    if ((error as { name?: string })?.name === "CrossSiteRequestError") {
      return json({ ok: false, error: "คำขอข้ามไซต์ถูกปฏิเสธ" }, 403);
    }
    logServerError("presence route", error);
    return json({ ok: false, error: "ไม่สามารถบันทึกสถานะออนไลน์ได้" }, 503);
  }
}

export const Route = createFileRoute("/api/presence")({
  server: {
    handlers: {
      GET: ({ request }) => handle(request),
      POST: ({ request }) => handle(request),
    },
  },
});
