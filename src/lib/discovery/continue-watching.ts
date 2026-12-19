/**
 * "Continue watching" shelf rules.
 *
 * A row is only worth resuming when the member started it, has not finished it,
 * and is not sitting in the last few percent (that is effectively watched). Rows
 * without a duration keep their place — we cannot judge them, so we do not hide
 * them.
 */
export type WatchHistoryLike = {
  titleId: number;
  ep: number;
  seconds: number;
  durationMinutes: number | null;
  done: boolean;
  updatedAt: string;
};

export type ContinueItem<T extends WatchHistoryLike> = T & { percent: number };

const NEAR_END = 0.95;

export function watchedPercent(seconds: number, durationMinutes: number | null): number {
  const total = Number(durationMinutes) * 60;
  if (!Number.isFinite(total) || total <= 0) return 0;
  const ratio = Number(seconds) / total;
  if (!Number.isFinite(ratio)) return 0;
  return Math.min(1, Math.max(0, ratio));
}

function timeOf(value: string): number {
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

export function buildContinueWatching<T extends WatchHistoryLike>(
  rows: T[],
  options: { limit?: number; nearEnd?: number } = {},
): ContinueItem<T>[] {
  const nearEnd = options.nearEnd ?? NEAR_END;
  const limit = Math.max(0, options.limit ?? 10);
  return rows
    .filter((row) => !row.done)
    .map((row) => ({ ...row, percent: watchedPercent(row.seconds, row.durationMinutes) }))
    .filter((row) => row.percent < nearEnd)
    .sort((a, b) => timeOf(b.updatedAt) - timeOf(a.updatedAt) || b.titleId - a.titleId)
    .slice(0, limit);
}
