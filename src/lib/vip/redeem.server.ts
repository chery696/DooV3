import type { Sql } from "../db";
import { checkVipCodeState, hashVipCode, VIP_CODE_INVALID_MESSAGE } from "./codes.ts";

export type RedeemResult =
  | { ok: true; vipDays: number; label: string; vipUntil: string }
  | { ok: false; error: string };

/**
 * Redeem a VIP code atomically. The conditional UPDATE locks the row and only
 * increments used_count when the code is still usable, so two concurrent
 * requests can never redeem a single-use code twice.
 */
export async function redeemVipCodeTx(
  tx: Sql,
  userId: string,
  rawCode: string,
  now = new Date(),
): Promise<RedeemResult> {
  const hash = hashVipCode(rawCode);
  const rows = await tx<{
    id: string;
    vip_days: number;
    label: string;
    used_count: number;
    max_uses: number;
    expires_at: string | null;
    revoked_at: string | null;
  }>`
    select id, vip_days, label, used_count, max_uses,
           expires_at::text as expires_at, revoked_at::text as revoked_at
    from vip_codes where code_hash = ${hash} for update
  `;
  const row = rows[0];
  if (!row) return { ok: false, error: VIP_CODE_INVALID_MESSAGE };
  const rejection = checkVipCodeState(row, now.getTime());
  if (rejection) return { ok: false, error: VIP_CODE_INVALID_MESSAGE };
  const already = await tx<{ id: number }>`
    select id from vip_code_redemptions where code_id = ${row.id} and user_id = ${userId} limit 1
  `;
  if (already[0]) return { ok: false, error: VIP_CODE_INVALID_MESSAGE };

  const claimed = await tx<{ id: string; vip_days: number; label: string }>`
    update vip_codes
    set used_count = used_count + 1
    where id = ${row.id}
      and revoked_at is null
      and (expires_at is null or expires_at > ${now.toISOString()})
      and used_count < max_uses
    returning id, vip_days, label
  `;
  if (!claimed[0]) return { ok: false, error: VIP_CODE_INVALID_MESSAGE };

  const days = Number(claimed[0].vip_days);
  const profile = await tx<{ vip_until: string | null }>`
    select vip_until::text as vip_until from profiles where user_id = ${userId} for update
  `;
  if (!profile[0]) throw new Error("ไม่พบโปรไฟล์สมาชิก");
  const baseMs = profile[0].vip_until
    ? Math.max(now.getTime(), new Date(profile[0].vip_until).getTime())
    : now.getTime();
  const untilIso = new Date(baseMs + days * 86400000).toISOString();

  await tx`
    update profiles set vip_until = ${untilIso}, updated_at = now() where user_id = ${userId}
  `;
  await tx`
    insert into vip_memberships (user_id, starts_at, ends_at, status, source, note)
    values (${userId}, now(), ${untilIso}, 'active', 'vip_code', ${claimed[0].label || ""})
  `;
  await tx`
    insert into vip_code_redemptions (code_id, user_id, vip_until)
    values (${row.id}, ${userId}, ${untilIso})
  `;
  return { ok: true, vipDays: days, label: claimed[0].label || "", vipUntil: untilIso };
}
