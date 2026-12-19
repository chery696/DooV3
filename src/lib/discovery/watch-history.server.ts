import type { Sql } from "@/lib/db";

/** One resumable episode, joined with the title it belongs to. */
export type WatchHistoryRow = {
  titleId: number;
  ep: number;
  seconds: number;
  durationMinutes: number | null;
  dur: string;
  updatedAt: string;
  done: boolean;
  title: string;
  poster: string;
  kind: string;
  slug: string;
  totalEps: number;
};

type HistoryDbRow = {
  title_id: number;
  ep: number;
  seconds: number;
  duration_minutes: number | null;
  dur: string;
  updated_at: string;
  done: boolean;
  title: string;
  poster: string;
  kind: string;
  slug: string;
  total_eps: number;
};

/**
 * Everything the member has started, newest first. Drafts stay out so an
 * unpublished title never leaks into a member's history shelf.
 */
export async function listWatchHistory(sql: Sql, userId: string, limit = 50): Promise<WatchHistoryRow[]> {
  const rows = await sql<HistoryDbRow>`
    select t.id as title_id, e.no as ep, p.seconds, e.duration_minutes,
           coalesce(e.dur, '') as dur, p.updated_at, p.done,
           t.title, t.poster, t.kind, t.slug,
           (select count(*)::int from episodes x
             where x.title_id = t.id and x.is_published is not false) as total_eps
    from progress p
    join episodes e on e.id = p.episode_id
    join titles t on t.id = e.title_id
    where p.user_id = ${userId} and t.status <> 'draft'
    order by p.updated_at desc
    limit ${limit}
  `;
  return rows.map((r) => ({
    titleId: Number(r.title_id),
    ep: Number(r.ep),
    seconds: Number(r.seconds),
    durationMinutes: r.duration_minutes == null ? null : Number(r.duration_minutes),
    dur: r.dur,
    updatedAt: new Date(r.updated_at).toISOString(),
    done: Boolean(r.done),
    title: r.title,
    poster: r.poster,
    kind: r.kind,
    slug: r.slug,
    totalEps: Number(r.total_eps),
  }));
}

/** Remove one title from the history, or all of it when no id is given. */
export async function clearWatchHistoryRows(sql: Sql, userId: string, titleId?: number): Promise<void> {
  if (titleId) {
    await sql`
      delete from progress
      where user_id = ${userId}
        and episode_id in (select id from episodes where title_id = ${titleId})
    `;
    return;
  }
  await sql`delete from progress where user_id = ${userId}`;
}

/**
 * Count one play for `titleId` on behalf of `viewerKey`.
 *
 * `title_views` is unique per viewer per day, so only the insert that actually
 * created a row bumps the denormalised counter — reloading the page cannot
 * inflate it. Returns whether this call was the counted one.
 */
export async function recordTitleView(sql: Sql, titleId: number, viewerKey: string): Promise<boolean> {
  const inserted = await sql<{ id: number }>`
    insert into title_views (title_id, viewer_key) values (${titleId}, ${viewerKey})
    on conflict do nothing
    returning id
  `;
  if (!inserted.length) return false;
  await sql`update titles set view_count = view_count + 1 where id = ${titleId}`;
  return true;
}
