import type { Sql } from "../db";

export type RetentionPlan = {
  noticesDays: number;
  securityDays: number;
  auditDays: number;
  presenceDays: number;
  chatDays: number;
};

export const DEFAULT_RETENTION: RetentionPlan = {
  noticesDays: 180,
  securityDays: 30,
  auditDays: 365,
  presenceDays: 90,
  chatDays: 180,
};

/** Read the owner-configured windows, clamped to sane bounds. */
export async function readRetention(sql: Sql): Promise<RetentionPlan> {
  const rows = await sql<{ key: string; value: string }>`
    select key, value from site_settings
    where key in ('retention_notices_days', 'retention_security_days', 'retention_audit_days', 'retention_presence_days', 'retention_chat_days')
  `;
  const map = Object.fromEntries(rows.map((r) => [r.key, Number(r.value)]));
  const clamp = (n: number | undefined, fallback: number, min: number, max: number) =>
    Number.isFinite(n) ? Math.min(Math.max(Number(n), min), max) : fallback;
  return {
    noticesDays: clamp(map.retention_notices_days, DEFAULT_RETENTION.noticesDays, 7, 3650),
    securityDays: clamp(map.retention_security_days, DEFAULT_RETENTION.securityDays, 7, 365),
    auditDays: clamp(map.retention_audit_days, DEFAULT_RETENTION.auditDays, 30, 3650),
    presenceDays: clamp(map.retention_presence_days, DEFAULT_RETENTION.presenceDays, 1, 3650),
    chatDays: clamp(map.retention_chat_days, DEFAULT_RETENTION.chatDays, 7, 3650),
  };
}

export type PruneResult = {
  notices: number;
  security: number;
  audit: number;
  rateLimits: number;
  presence: number;
  chat: number;
};

/**
 * Delete data past its retention window. Only operational rows are touched —
 * movies, episodes, points ledger and members are never pruned.
 */
export async function prunePrivacyData(sql: Sql): Promise<PruneResult> {
  const plan = await readRetention(sql);
  return sql.transaction(async (tx) => {
    const notices = await tx<{ id: number }>`
      delete from notices where created_at < now() - (${plan.noticesDays} || ' days')::interval
      returning id
    `;
    const security = await tx<{ id: number }>`
      delete from security_logs where created_at < now() - (${plan.securityDays} || ' days')::interval
      returning id
    `;
    const audit = await tx<{ id: number }>`
      delete from audit_logs where created_at < now() - (${plan.auditDays} || ' days')::interval
      returning id
    `;
    const rateLimits = await tx<{ key: string }>`
      delete from rate_limits where window_start < now() - interval '1 day'
      returning key
    `;
    const presence = await tx<{ session_key: string }>`
      delete from presence where last_seen < now() - (${plan.presenceDays} || ' days')::interval
      returning session_key
    `;
    const chat = await tx<{ id: number }>`
      delete from chat_messages where created_at < now() - (${plan.chatDays} || ' days')::interval
      returning id
    `;
    return {
      notices: notices.length,
      security: security.length,
      audit: audit.length,
      rateLimits: rateLimits.length,
      presence: presence.length,
      chat: chat.length,
    };
  });
}
