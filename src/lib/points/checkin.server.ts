import type { Sql } from "../db";
import { applyPointDelta } from "./ledger.server.ts";
import {
  checkinDateString,
  checkinPointsFor,
  nextCheckinStreak,
  shiftDateString,
  type CheckinConfig,
} from "./checkin-policy.ts";

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  const n = Math.floor(Number(value));
  if (!Number.isFinite(n)) return fallback;
  return Math.min(Math.max(n, min), max);
}

export async function readCheckinConfig(sql: Sql): Promise<CheckinConfig> {
  const rows = await sql<{ key: string; value: string }>`
    select key, value from site_settings
    where key in ('checkin_points', 'checkin_streak_bonus', 'checkin_streak_bonus_cap')
  `;
  const map = Object.fromEntries(rows.map((r) => [r.key, r.value]));
  return {
    basePoints: clampInt(map.checkin_points, 0, 1000, 5),
    streakBonus: clampInt(map.checkin_streak_bonus, 0, 100, 1),
    bonusCap: clampInt(map.checkin_streak_bonus_cap, 0, 365, 6),
  };
}

export type DailyCheckinResult = {
  already: boolean;
  granted: number;
  streak: number;
  today: string;
};

/**
 * Atomic daily check-in inside one database transaction:
 * row lock on the profile, unique (user_id, checkin_date), conditional points
 * update and an idempotent ledger row. Any failure rolls back everything.
 */
export async function applyDailyCheckin(
  tx: Sql,
  userId: string,
  nowMs = Date.now(),
): Promise<DailyCheckinResult> {
  const today = checkinDateString(nowMs);
  const yesterday = shiftDateString(today, -1);
  const config = await readCheckinConfig(tx);

  // Lock the profile row first so concurrent calls serialize even on databases
  // where the unique insert alone would be the only guard.
  const profile = await tx<{ coins: number }>`
    select coins from profiles where user_id = ${userId} for update
  `;
  if (!profile[0]) throw new Error("ไม่พบโปรไฟล์สมาชิก");

  const rows = await tx<{ d: string; streak: number }>`
    select checkin_date::text as d, streak from daily_checkins
    where user_id = ${userId} order by checkin_date desc limit 1
  `;
  const last = rows[0];
  const next = nextCheckinStreak(
    last?.d ?? null,
    Number(last?.streak ?? 0),
    today,
    yesterday,
  );
  if (next.already) {
    return { already: true, granted: 0, streak: next.streak, today };
  }

  const granted = checkinPointsFor(next.streak, config);
  const inserted = await tx<{ id: number }>`
    insert into daily_checkins (user_id, checkin_date, streak, points)
    values (${userId}, ${today}::date, ${next.streak}, ${granted})
    on conflict (user_id, checkin_date) do nothing
    returning id
  `;
  if (!inserted[0]) {
    return { already: true, granted: 0, streak: next.streak, today };
  }

  if (granted > 0) {
    const applied = await applyPointDelta(tx, {
      userId,
      delta: granted,
      kind: "checkin",
      ref: today,
      detail: `เช็คอินประจำวัน วันที่ ${next.streak} ต่อเนื่อง`,
      idempotencyKey: `checkin:${userId}:${today}`,
    });
    if (!applied.applied) throw new Error("เช็คอินวันนี้แล้ว");
  }
  return { already: false, granted, streak: next.streak, today };
}
