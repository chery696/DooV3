/** Rating rules shared by the server functions, the UI and the tests. */

export const MAX_STARS = 5;
export const REVIEW_MAX = 1000;

export type RatingAggregate = {
  /** Mean stars rounded to one decimal; 0 when nobody has rated yet. */
  avg: number;
  count: number;
};

/** Returns a whole 1–5 star value, or null when the input is not valid. */
export function validStars(value: unknown): number | null {
  const stars = Number(value);
  if (!Number.isInteger(stars) || stars < 1 || stars > MAX_STARS) return null;
  return stars;
}

/** Drops control characters except tab and newline — they break JSON-LD. */
function stripControl(value: string): string {
  let out = "";
  for (const char of value) {
    const code = char.codePointAt(0) ?? 0;
    const control = (code < 0x20 && code !== 0x09 && code !== 0x0a) || code === 0x7f;
    if (!control) out += char;
  }
  return out;
}

/**
 * Reviews come from members, so strip control characters (they would break
 * JSON-LD and the share card), normalise line endings and cap the length.
 */
export function normalizeReview(raw: string | null | undefined): string {
  if (!raw) return "";
  return stripControl(raw)
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, REVIEW_MAX);
}

export function aggregateRatings(stars: number[]): RatingAggregate {
  if (stars.length === 0) return { avg: 0, count: 0 };
  const sum = stars.reduce((total, value) => total + value, 0);
  return { avg: Math.round((sum / stars.length) * 10) / 10, count: stars.length };
}

/** `4.25` → "4.3", `4` → "4.0" — one decimal keeps the layout from jumping. */
export function formatAvg(avg: number): string {
  return (Math.round(avg * 10) / 10).toFixed(1);
}

/** One visible review as the UI receives it. */
export type ReviewRow = {
  id: number;
  user: string;
  stars: number;
  review: string;
  spoiler: boolean;
  time: string;
  /** True for the signed-in member's own review, so the UI can mark it. */
  mine: boolean;
};

export type MyRating = {
  stars: number;
  review: string;
  spoiler: boolean;
};

export type TitleRatings = {
  avg: number;
  count: number;
  mine: MyRating | null;
  reviews: ReviewRow[];
  /** How many visible reviews exist in total, for the "load more" button. */
  total: number;
};

/** Moderation row: hidden reviews included so they can be restored. */
export type AdminRatingRow = {
  id: number;
  titleId: number;
  title: string;
  author: string;
  stars: number;
  review: string;
  spoiler: boolean;
  hidden: boolean;
  time: string;
};
