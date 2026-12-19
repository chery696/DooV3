import type { Sql } from "@/lib/db";
import {
  normalizeReview,
  validStars,
  type AdminRatingRow,
  type TitleRatings,
} from "./rating.ts";

export type { AdminRatingRow, MyRating, ReviewRow, TitleRatings } from "./rating.ts";

export const REVIEW_PAGE_SIZE = 20;

type ReviewDbRow = {
  id: number;
  user_id: string;
  stars: number;
  review: string;
  spoiler: boolean;
  time: string;
  author: string;
};

/**
 * Write or replace one member's rating for a title.
 *
 * `hidden` is deliberately untouched on update: once a moderator hid a review,
 * editing it must not silently republish it.
 */
export async function saveRating(
  sql: Sql,
  input: { userId: string; titleId: number; stars: number; review?: string; spoiler?: boolean },
): Promise<void> {
  const stars = validStars(input.stars);
  if (!stars) throw new Error("ให้คะแนน 1–5 ดาว");
  const found = await sql<{ id: number }>`select id from titles where id = ${input.titleId}`;
  if (!found.length) throw new Error("ไม่พบเรื่องนี้");
  const review = normalizeReview(input.review);
  await sql`
    insert into title_ratings (title_id, user_id, stars, review, spoiler)
    values (${input.titleId}, ${input.userId}, ${stars}, ${review}, ${Boolean(input.spoiler)})
    on conflict (user_id, title_id) do update
      set stars = excluded.stars,
          review = excluded.review,
          spoiler = excluded.spoiler,
          updated_at = now()
  `;
}

/** Delete the member's own rating. Returns false when there was nothing to delete. */
export async function removeRating(sql: Sql, userId: string, titleId: number): Promise<boolean> {
  const removed = await sql<{ id: number }>`
    delete from title_ratings where user_id = ${userId} and title_id = ${titleId} returning id
  `;
  return removed.length > 0;
}

/**
 * Aggregate plus one page of visible reviews.
 *
 * Hidden rows are excluded from both the average and the list, and the average
 * is computed over every visible row — not just the page — so paging cannot
 * change the score.
 */
export async function loadTitleRatings(
  sql: Sql,
  titleId: number,
  options: { userId?: string | null; limit?: number; offset?: number } = {},
): Promise<TitleRatings> {
  const limit = Math.min(Math.max(options.limit ?? REVIEW_PAGE_SIZE, 1), 50);
  const offset = Math.max(options.offset ?? 0, 0);
  const summary = await sql<{ count: number; avg: number }>`
    select count(*)::int as count,
           coalesce(round(avg(stars)::numeric, 1), 0)::float8 as avg
    from title_ratings where title_id = ${titleId} and hidden = false
  `;
  const rows = await sql<ReviewDbRow>`
    select r.id, r.user_id, r.stars, r.review, r.spoiler,
           to_char(r.created_at, 'DD/MM/YYYY HH24:MI') as time,
           coalesce(nullif(p.display_name, ''), p.email, 'สมาชิก') as author
    from title_ratings r
    left join profiles p on p.user_id = r.user_id
    where r.title_id = ${titleId} and r.hidden = false
    order by r.created_at desc, r.id desc
    limit ${limit} offset ${offset}
  `;
  const userId = options.userId ?? null;
  const mineRow = userId
    ? await sql<{ stars: number; review: string; spoiler: boolean }>`
        select stars, review, spoiler from title_ratings
        where title_id = ${titleId} and user_id = ${userId}
      `
    : [];
  const mine = mineRow[0];
  return {
    avg: Number(summary[0]?.avg ?? 0),
    count: Number(summary[0]?.count ?? 0),
    mine: mine
      ? { stars: Number(mine.stars), review: mine.review ?? "", spoiler: Boolean(mine.spoiler) }
      : null,
    reviews: rows.map((row) => ({
      id: Number(row.id),
      user: row.author,
      stars: Number(row.stars),
      review: row.review ?? "",
      spoiler: Boolean(row.spoiler),
      time: row.time,
      mine: Boolean(userId && row.user_id === userId),
    })),
    total: Number(summary[0]?.count ?? 0),
  };
}

export async function setRatingHidden(sql: Sql, id: number, hidden: boolean): Promise<void> {
  await sql`update title_ratings set hidden = ${hidden} where id = ${id}`;
}

export async function deleteRatingById(sql: Sql, id: number): Promise<void> {
  await sql`delete from title_ratings where id = ${id}`;
}

/** Moderation feed: newest first, hidden rows included so they can be restored. */
export async function listRecentRatings(sql: Sql, limit = 40): Promise<AdminRatingRow[]> {
  const rows = await sql<{
    id: number;
    title_id: number;
    title: string;
    author: string;
    stars: number;
    review: string;
    spoiler: boolean;
    hidden: boolean;
    time: string;
  }>`
    select r.id, r.title_id, t.title, r.stars, r.review, r.spoiler, r.hidden,
           to_char(r.created_at, 'DD/MM/YYYY HH24:MI') as time,
           coalesce(nullif(p.display_name, ''), p.email, 'สมาชิก') as author
    from title_ratings r
    join titles t on t.id = r.title_id
    left join profiles p on p.user_id = r.user_id
    order by r.id desc limit ${limit}
  `;
  return rows.map((row) => ({
    id: Number(row.id),
    titleId: Number(row.title_id),
    title: row.title,
    author: row.author,
    stars: Number(row.stars),
    review: row.review ?? "",
    spoiler: Boolean(row.spoiler),
    hidden: Boolean(row.hidden),
    time: row.time,
  }));
}
