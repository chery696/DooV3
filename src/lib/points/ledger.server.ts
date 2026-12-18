import type { Sql } from "../db";

export type PointGrant = {
  userId: string;
  /** Signed change. Positive = grant, negative = spend. */
  delta: number;
  kind: string;
  ref?: string;
  detail?: string;
  actorId?: string | null;
  /** When set, the same key can only ever apply once. */
  idempotencyKey?: string | null;
  /** Admin corrections may pass true to record a deliberate negative balance history. */
  allowNegative?: boolean;
};

export type PointResult = { applied: boolean; balance: number };

/**
 * Apply one point change inside a database transaction.
 *
 * `select … for update` locks the profile row, so two concurrent spends cannot
 * both read the same balance. The ledger row records before/after balances and
 * an optional unique idempotency key, so retries and double clicks are safe.
 */
export async function applyPointDelta(tx: Sql, grant: PointGrant): Promise<PointResult> {
  const delta = Math.trunc(Number(grant.delta));
  if (!Number.isFinite(delta) || delta === 0) {
    throw new Error("จำนวนแต้มต้องไม่เป็นศูนย์");
  }

  const rows = await tx<{ coins: number }>`
    select coins from profiles where user_id = ${grant.userId} for update
  `;
  const row = rows[0];
  if (!row) throw new Error("ไม่พบโปรไฟล์สมาชิก");

  const before = Number(row.coins);
  const after = before + delta;

  if (grant.idempotencyKey) {
    const dup = await tx<{ id: number }>`
      select id from point_transactions where idempotency_key = ${grant.idempotencyKey} limit 1
    `;
    if (dup.length) return { applied: false, balance: before };
  }

  if (!grant.allowNegative && after < 0) {
    throw new Error("แต้มไม่พอสำหรับรายการนี้");
  }

  await tx`update profiles set coins = ${after}, updated_at = now() where user_id = ${grant.userId}`;
  await tx`
    insert into point_transactions
      (user_id, kind, delta, balance_before, balance_after, ref, detail, actor_id, idempotency_key)
    values
      (${grant.userId}, ${grant.kind}, ${delta}, ${before}, ${after}, ${grant.ref ?? ""},
       ${grant.detail ?? ""}, ${grant.actorId ?? null}, ${grant.idempotencyKey ?? null})
  `;

  return { applied: true, balance: after };
}

export type PointRow = {
  id: number;
  kind: string;
  delta: number;
  balance_after: number;
  detail: string;
  time: string;
};

export async function pointsHistory(sql: Sql, userId: string, limit = 50): Promise<PointRow[]> {
  const capped = Math.min(Math.max(Math.floor(limit) || 50, 1), 200);
  return sql<PointRow>`
    select id, kind, delta, balance_after, detail,
           to_char(created_at, 'DD/MM/YYYY HH24:MI') as time
    from point_transactions where user_id = ${userId}
    order by id desc limit ${capped}
  `;
}

export type VipRow = {
  id: number;
  starts_at: string;
  ends_at: string;
  status: string;
  source: string;
  time: string;
};

export async function vipHistory(sql: Sql, userId: string, limit = 20): Promise<VipRow[]> {
  const capped = Math.min(Math.max(Math.floor(limit) || 20, 1), 100);
  return sql<VipRow>`
    select id, starts_at::text as starts_at, ends_at::text as ends_at, status, source,
           to_char(created_at, 'DD/MM/YYYY HH24:MI') as time
    from vip_memberships where user_id = ${userId}
    order by id desc limit ${capped}
  `;
}
