/**
 * "Trending" ordering: real plays first, editorial score as the tie-break so a
 * catalogue with no views yet still shows a sensible row instead of nothing.
 */
export type Trendable = {
  id: number;
  score: number;
  year?: number;
  viewCount?: number;
};

export function sortTrending<T extends Trendable>(list: T[], limit = 8): T[] {
  return [...list]
    .sort(
      (a, b) =>
        (b.viewCount ?? 0) - (a.viewCount ?? 0) ||
        b.score - a.score ||
        (b.year ?? 0) - (a.year ?? 0) ||
        a.id - b.id,
    )
    .slice(0, Math.max(0, limit));
}
