import { verifyPassword } from "better-auth/crypto";
import type { Sql } from "@/lib/db";
import { logSecurityEvent } from "@/lib/privacy/security.server";

/**
 * Step-up re-authentication for dangerous admin actions: require the admin's
 * current account password again (and rate-limit failures). Throws a clean
 * Thai error when the password is missing or wrong.
 */
export async function requireAdminStepUp(
  sql: Sql,
  userId: string,
  password: string | undefined,
): Promise<void> {
  const candidate = String(password ?? "");
  if (!candidate) throw new Error("กรุณากรอกรหัสผ่านเพื่อยืนยันตัวตนอีกครั้ง");
  if (candidate.length > 200) throw new Error("รหัสผ่านไม่ถูกต้อง");
  const rows = await sql<{ password: string | null }>`
    select password from "account"
    where "userId" = ${userId} and "providerId" = 'credential' limit 1
  `;
  const hash = rows[0]?.password;
  const ok = hash ? await verifyPassword({ hash, password: candidate }) : false;
  if (!ok) {
    await logSecurityEvent(sql, { kind: "admin_stepup_failed", actorId: userId });
    throw new Error("รหัสผ่านไม่ถูกต้อง กรุณาลองใหม่");
  }
}
