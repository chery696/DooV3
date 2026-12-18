/**
 * Admin gate for raw media routes (server-only).
 *
 * The media routes are plain HTTP handlers, not server functions, so they check
 * the Better Auth session themselves. An admin must have finished TOTP
 * enrollment: the same rule the admin server functions enforce. Same-origin
 * check + rate limit run before any disk/database work.
 */
import { auth } from "@/lib/auth/server";
import { CrossSiteRequestError, assertSameSiteRequest } from "@/lib/auth/isolation.server";
import { getSql } from "@/lib/db";
import {
  RateLimitError,
  enforceMemoryRateLimit,
  enforceRequestMemoryRateLimit,
} from "@/lib/security/rate-limit.server";
import { MediaError } from "./errors";

export type AdminRequest = { userId: string; email: string };

export async function requireAdminRequest(request: Request): Promise<AdminRequest> {
  assertSameSiteRequest(request);
  let session: Awaited<ReturnType<typeof auth.api.getSession>> | null = null;
  try {
    session = await auth.api.getSession({ headers: request.headers });
  } catch {
    session = null;
  }
  if (!session?.user) throw new MediaError(401, "unauthorized", "ต้องเข้าสู่ระบบก่อน");
  try {
    const sql = await getSql();
    const rows = await sql<{ role: string; banned: boolean; twoFactorEnabled: boolean }>`
      select p.role, p.banned, coalesce(u."twoFactorEnabled", false) as "twoFactorEnabled"
      from profiles p join "user" u on u.id = p.user_id
      where p.user_id = ${session.user.id}
    `;
    const row = rows[0];
    if (!row || row.banned || row.role !== "admin") {
      throw new MediaError(403, "admin-only", "เฉพาะแอดมิน");
    }
    if (!row.twoFactorEnabled) {
      throw new MediaError(403, "mfa-required", "ต้องเปิดใช้การยืนยันตัวตน 2 ขั้นก่อนใช้เครื่องมือมีเดีย");
    }
  } catch (err) {
    if (err instanceof MediaError) throw err;
    throw new MediaError(503, "db", "ตรวจสอบสิทธิ์ไม่สำเร็จ กรุณาลองใหม่");
  }
  // Broad ceiling for admin media traffic (uploads/chunks). Per-action limits
  // live in the upload route; this keeps an authenticated flood off disk/DB.
  enforceRequestMemoryRateLimit("media-admin", 1800, 60, {
    request,
    userId: session.user.id,
    userLimit: 1500,
  });
  enforceMemoryRateLimit(`media-admin:${session.user.id}`, 1500, 60);
  return { userId: session.user.id, email: session.user.email ?? "" };
}

/** JSON reply for a media error that never includes a server path. */
export function mediaErrorResponse(error: unknown): Response {
  if (error instanceof RateLimitError) {
    const headers = new Headers({ "content-type": "application/json; charset=utf-8" });
    headers.set("retry-after", String(error.retryAfterSeconds));
    headers.set("cache-control", "no-store");
    headers.set("x-content-type-options", "nosniff");
    return new Response(
      JSON.stringify({ ok: false, error: error.message, code: "rate_limited" }),
      { status: 429, headers },
    );
  }
  if (error instanceof CrossSiteRequestError) {
    return Response.json(
      { ok: false, error: "คำขอข้ามไซต์ถูกปฏิเสธ", code: "cross_site_blocked" },
      { status: 403, headers: { "cache-control": "no-store" } },
    );
  }
  if (error instanceof MediaError) {
    return Response.json(
      { ok: false, error: error.message, code: error.code },
      { status: error.status, headers: { "cache-control": "no-store" } },
    );
  }
  console.error("[media] unexpected route error:", error instanceof Error ? error.message : error);
  return Response.json(
    { ok: false, error: "ทำรายการไม่สำเร็จ", code: "internal" },
    { status: 500, headers: { "cache-control": "no-store" } },
  );
}
