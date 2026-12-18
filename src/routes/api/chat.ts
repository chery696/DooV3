import { createFileRoute } from "@tanstack/react-router";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { auth } from "@/lib/auth/server";
import { assertSameSiteRequest } from "@/lib/auth/isolation.server";
import { getSql } from "@/lib/db";
import { logServerError } from "@/lib/resilience.server";
import {
  RateLimitError,
  clientIpKey,
  enforceMemoryRateLimit,
  enforceRateLimit,
} from "@/lib/security/rate-limit.server";
import {
  CHAT_MAX_BODY,
  CHAT_MAX_CONTACT,
  CHAT_MAX_NAME,
  guestThreadKey,
  memberThreadKey,
  normalizeChatDraft,
} from "@/lib/chat/policy";
import { ANON_COOKIE, isValidAnonId } from "@/lib/presence/presence";

const MAX_BODY_BYTES = 4096;
const ANON_MAX_AGE = 60 * 60 * 24 * 365;

const chatInputSchema = z.object({
  body: z.string().max(CHAT_MAX_BODY * 2).optional(),
  name: z.string().max(CHAT_MAX_NAME * 2).optional(),
  contact: z.string().max(CHAT_MAX_CONTACT * 2).optional(),
});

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

type ChatRow = {
  id: number;
  sender: string;
  body: string;
  sender_name: string;
  created_at: string;
};

async function chatEnabled(sql: Awaited<ReturnType<typeof getSql>>): Promise<{
  enabled: boolean;
  welcome: string;
}> {
  const rows = await sql<{ key: string; value: string }>`
    select key, value from site_settings where key in ('chat_enabled', 'chat_welcome')
  `;
  const map = Object.fromEntries(rows.map((r) => [r.key, r.value]));
  const enabled = (map.chat_enabled ?? "1") !== "0";
  const welcome = (map.chat_welcome ?? "").slice(0, 500);
  return { enabled, welcome };
}

async function handle(request: Request): Promise<Response> {
  const json = (body: unknown, status = 200, extra?: HeadersInit) =>
    Response.json(body, {
      status,
      headers: { "cache-control": "no-store", ...(extra ?? {}) },
    });
  try {
    assertSameSiteRequest(request);
    enforceMemoryRateLimit(`ip:chat:${clientIpKey(request)}`, 180, 60);
    const sql = await getSql();
    const session = await auth.api
      .getSession({ headers: request.headers })
      .catch(() => null);
    const userId = session?.user?.id ?? null;
    const existingAnon = readAnonCookie(request);
    const anonId = existingAnon ?? randomUUID();
    const headers = new Headers();
    if (!existingAnon) {
      headers.set(
        "set-cookie",
        `${ANON_COOKIE}=${anonId}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${ANON_MAX_AGE}${
          new URL(request.url).protocol === "https:" ? "; Secure" : ""
        }`,
      );
    }
    const threadKey = userId ? memberThreadKey(userId) : guestThreadKey(anonId);
    const { enabled, welcome } = await chatEnabled(sql);

    if (request.method === "GET") {
      enforceMemoryRateLimit(`chat-read:${userId ?? anonId}`, 120, 60);
      const rows = enabled
        ? await sql<ChatRow>`
            select id, sender, body, sender_name,
                   to_char(created_at, 'DD/MM/YYYY HH24:MI') as created_at
            from (
              select id, sender, body, sender_name, created_at
              from chat_messages where thread_key = ${threadKey}
              order by id desc limit 100
            ) t order by id asc
          `
        : [];
      return json(
        {
          ok: true,
          enabled,
          welcome,
          signedIn: Boolean(userId),
          messages: rows.map((row) => ({
            id: Number(row.id),
            sender: row.sender,
            body: row.body,
            name: row.sender_name,
            time: row.created_at,
          })),
        },
        200,
        headers,
      );
    }

    if (request.method !== "POST") return json({ ok: false, error: "method" }, 405);
    if (!enabled) return json({ ok: false, error: "ปิดรับข้อความชั่วคราว" }, 403, headers);

    await enforceRateLimit(sql, `chat-send:${clientIpKey(request)}`, 20, 60);
    if (userId) await enforceRateLimit(sql, `chat-send-user:${userId}`, 10, 60);

    const length = Number(request.headers.get("content-length") ?? "0");
    if (Number.isFinite(length) && length > MAX_BODY_BYTES) {
      return json({ ok: false, error: "ข้อความยาวเกินกำหนด" }, 413, headers);
    }
    const raw = (await request.text()).slice(0, MAX_BODY_BYTES + 1);
    if (raw.length > MAX_BODY_BYTES) {
      return json({ ok: false, error: "ข้อความยาวเกินกำหนด" }, 413, headers);
    }
    let parsedJson: unknown;
    try {
      parsedJson = raw ? JSON.parse(raw) : {};
    } catch {
      return json({ ok: false, error: "รูปแบบข้อมูลไม่ถูกต้อง" }, 400, headers);
    }
    const parsed = chatInputSchema.safeParse(parsedJson);
    if (!parsed.success) {
      return json({ ok: false, error: "รูปแบบข้อมูลไม่ถูกต้อง" }, 400, headers);
    }
    const draft = normalizeChatDraft(parsed.data);
    if (!draft.body) return json({ ok: false, error: "กรุณาพิมพ์ข้อความ" }, 400, headers);

    let displayName = draft.name;
    if (userId) {
      const profile = await sql<{ display_name: string; email: string }>`
        select display_name, email from profiles where user_id = ${userId} limit 1
      `;
      displayName =
        profile[0]?.display_name || session?.user?.name || draft.name || "สมาชิก";
    }

    const inserted = await sql<ChatRow>`
      insert into chat_messages (thread_key, user_id, anon_id, sender, sender_name, contact, body)
      values (
        ${threadKey}, ${userId}, ${userId ? null : anonId}, ${userId ? "user" : "guest"},
        ${displayName.slice(0, CHAT_MAX_NAME)}, ${userId ? "" : draft.contact},
        ${draft.body}
      )
      returning id, sender, body, sender_name,
                to_char(created_at, 'DD/MM/YYYY HH24:MI') as created_at
    `;
    const row = inserted[0];
    return json(
      {
        ok: true,
        message: {
          id: Number(row.id),
          sender: row.sender,
          body: row.body,
          name: row.sender_name,
          time: row.created_at,
        },
      },
      201,
      headers,
    );
  } catch (error) {
    if (error instanceof RateLimitError) {
      return json(
        { ok: false, error: "ส่งข้อความถี่เกินไป กรุณารอสักครู่" },
        429,
        { "retry-after": String(error.retryAfterSeconds) },
      );
    }
    if ((error as { name?: string })?.name === "CrossSiteRequestError") {
      return json({ ok: false, error: "คำขอข้ามไซต์ถูกปฏิเสธ" }, 403);
    }
    logServerError("chat route", error);
    return json({ ok: false, error: "ส่งข้อความไม่สำเร็จ กรุณาลองใหม่" }, 503);
  }
}

export const Route = createFileRoute("/api/chat")({
  server: {
    handlers: {
      GET: ({ request }) => handle(request),
      POST: ({ request }) => handle(request),
    },
  },
});
