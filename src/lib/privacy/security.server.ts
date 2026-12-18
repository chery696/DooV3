import type { Sql } from "../db";

export type SecurityEvent = {
  kind:
    | "admin_denied"
  | "admin_stepup_failed"
    | "rate_limited"
    | "login_failed"
    | "account_deleted"
    | "retention_pruned"
    | "restore_rejected"
    | "password_reset_by_admin";
  actorId?: string;
  detail?: string;
};

/**
 * Security log that is safe to keep.
 *
 * Deliberately stores NO IP, user agent, session token, password or e-mail —
 * just what happened and which account did it. Rows are pruned by the retention
 * job (default 30 days).
 */
export async function logSecurityEvent(sql: Sql, event: SecurityEvent): Promise<void> {
  try {
    await sql`
      insert into security_logs (kind, actor_id, detail)
      values (${event.kind}, ${event.actorId ?? ""}, (${event.detail ?? ""}).slice(0, 300))
    `;
  } catch (err) {
    console.error("[security-log] write failed:", err);
  }
}

export async function listSecurityLogs(
  sql: Sql,
  limit = 100,
): Promise<{ id: number; kind: string; actor_id: string; detail: string; time: string }[]> {
  const capped = Math.min(Math.max(Math.floor(limit) || 100, 1), 500);
  return sql`
    select id, kind, actor_id, detail, to_char(created_at, 'DD/MM/YYYY HH24:MI') as time
    from security_logs order by id desc limit ${capped}
  `;
}
