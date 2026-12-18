/** Check-in date/points policy (pure — Asia/Bangkok fixed UTC+7). */

export const CHECKIN_TZ_OFFSET_MS = 7 * 3600 * 1000;

export function checkinDateString(ms = Date.now()): string {
  return new Date(ms + CHECKIN_TZ_OFFSET_MS).toISOString().slice(0, 10);
}

export function shiftDateString(date: string, days: number): string {
  const base = Date.parse(`${date}T00:00:00Z`);
  return new Date(base + days * 86400000).toISOString().slice(0, 10);
}

export type CheckinConfig = { basePoints: number; streakBonus: number; bonusCap: number };

export function checkinPointsFor(streak: number, config: CheckinConfig): number {
  return (
    config.basePoints +
    Math.min(Math.max(streak - 1, 0), config.bonusCap) * config.streakBonus
  );
}

/** Compute the next streak from the previous check-in date (server dates only). */
export function nextCheckinStreak(
  lastDate: string | null,
  lastStreak: number,
  today: string,
  yesterday: string,
): { already: boolean; streak: number } {
  if (lastDate === today) return { already: true, streak: lastStreak || 1 };
  return {
    already: false,
    streak: lastDate === yesterday ? Math.max(1, lastStreak) + 1 : 1,
  };
}
