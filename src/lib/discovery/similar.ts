/**
 * "More like this" ranking.
 *
 * Weighted overlap on the fields a viewer actually recognises (genre, category,
 * region, kind) plus a small bonus for a nearby release year. Ties fall back to
 * the editorial score so the list stays stable between renders.
 */
export type SimilarCandidate = {
  id: number;
  cat: string;
  genre: string;
  region: string;
  type: string;
  year: number;
  score: number;
};

export function similarityScore(current: SimilarCandidate, candidate: SimilarCandidate): number {
  let score = 0;
  if (candidate.genre && candidate.genre === current.genre) score += 40;
  if (candidate.cat && candidate.cat === current.cat) score += 25;
  if (candidate.region && candidate.region === current.region) score += 15;
  if (candidate.type && candidate.type === current.type) score += 10;
  const gap = Math.abs(Number(candidate.year) - Number(current.year));
  if (Number.isFinite(gap)) score += Math.max(0, 10 - gap);
  return score;
}

export function similarTitles<T extends SimilarCandidate>(
  list: T[],
  current: SimilarCandidate,
  limit = 8,
): T[] {
  return list
    .filter((movie) => movie.id !== current.id)
    .map((movie) => ({ movie, score: similarityScore(current, movie) }))
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score || b.movie.score - a.movie.score || a.movie.id - b.movie.id)
    .slice(0, Math.max(0, limit))
    .map((entry) => entry.movie);
}
