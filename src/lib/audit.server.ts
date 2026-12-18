import type { Sql } from "./db";

export type AuditInput = {
  actorId: string;
  actorLabel?: string;
  action: string;
  target?: string;
  detail?: string;
};

/**
 * Write one audit row. Auditing never blocks the user action: a logging failure
 * is reported to the server log, not thrown at the caller.
 */
export async function writeAudit(sql: Sql, input: AuditInput): Promise<void> {
  try {
    await sql`
      insert into audit_logs (actor_id, actor_label, action, target, detail)
      values (
        ${input.actorId},
        ${input.actorLabel ?? ""},
        ${input.action},
        ${input.target ?? ""},
        ${input.detail ?? ""}
      )
    `;
  } catch (err) {
    console.error("[audit] write failed:", err);
  }
}

export type AuditRow = {
  id: number;
  actor_id: string;
  actor_label: string;
  action: string;
  target: string;
  detail: string;
  time: string;
};

export async function listAudit(sql: Sql, limit = 100): Promise<AuditRow[]> {
  const capped = Math.min(Math.max(Math.floor(limit) || 100, 1), 500);
  return sql<AuditRow>`
    select id, actor_id, actor_label, action, target, detail,
           to_char(created_at, 'DD/MM/YYYY HH24:MI') as time
    from audit_logs order by id desc limit ${capped}
  `;
}
