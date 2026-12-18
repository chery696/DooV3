/**
 * Database layer for the home-page featured carousel.
 *
 * Every write renumbers the whole list inside one transaction, so rapid
 * clicking (or two admins) can never leave duplicate or gapped positions.
 * Reads always join `titles`, so a deleted title can never leave a broken card.
 */
import type { Sql } from "../db";
import {
  FEATURED_CACHE_TTL_MS,
  MAX_FEATURED_ITEMS,
  canAddFeatured,
  buildFeaturedCards,
  fallbackCards,
  moveId,
  nextPositions,
  sortFeatured,
  type FeaturedCard,
  type FeaturedRow,
  type FeaturedTitleRow,
} from "./featured-core.ts";

const ROW_SQL = `
  select id, media_type, media_id, position, is_active, custom_title, custom_description
  from featured_items
  order by position, id
`;

const TITLE_SQL = `
  select t.id, t.slug, t.title, t.year, t.kind, t.genre, t.audio, t.score, t.poster,
         t.blurb, t.synopsis, t.vip, t.runtime, t.status,
         (select count(*) from episodes e where e.title_id = t.id and e.is_published is not false) as episode_count
  from titles t
`;

export async function listFeaturedRows(sql: Sql): Promise<FeaturedRow[]> {
  return sortFeatured(await sql.query<FeaturedRow>(ROW_SQL));
}

async function titlesById(sql: Sql, ids: number[]): Promise<Map<number, FeaturedTitleRow>> {
  if (ids.length === 0) return new Map();
  const rows = await sql.query<FeaturedTitleRow>(`${TITLE_SQL} where t.id = any($1::int[])`, [ids]);
  return new Map(rows.map((row) => [Number(row.id), row]));
}

export type AdminFeaturedItem = FeaturedCard & {
  position: number;
  isActive: boolean;
  rawTitle: string;
  rawDescription: string;
  posterFallback: string;
};

export type AdminFeaturedPayload = {
  items: AdminFeaturedItem[];
  max: number;
  /** True when the public list is empty and the home page shows the fallback. */
  usingFallback: boolean;
};

/** Admin view: every row, active or not, with the real title data for previews. */
export async function listAdminFeatured(sql: Sql): Promise<AdminFeaturedPayload> {
  const rows = await listFeaturedRows(sql);
  const titles = await titlesById(sql, rows.map((row) => Number(row.media_id)));
  const items: AdminFeaturedItem[] = [];
  for (const row of rows) {
    const title = titles.get(Number(row.media_id));
    if (!title) continue;
    const card = buildFeaturedCards([{ ...row, is_active: true }], titles)[0];
    if (!card) continue;
    items.push({
      ...card,
      position: row.position,
      isActive: row.is_active,
      rawTitle: title.title,
      rawDescription: title.blurb || title.synopsis || "",
      posterFallback: title.poster || "",
    });
  }
  return {
    items,
    max: MAX_FEATURED_ITEMS,
    usingFallback: !items.some((item) => item.isActive),
  };
}

export type FeaturedSearchResult = {
  id: number;
  slug: string;
  title: string;
  year: number;
  kind: string;
  poster: string;
  vip: boolean;
  alreadyFeatured: boolean;
};

/** Admin picker: match Thai/English/original title and slug. */
export async function searchTitlesForFeatured(sql: Sql, query: string, limit = 10): Promise<FeaturedSearchResult[]> {
  const q = query.trim().slice(0, 100);
  if (!q) return [];
  const like = `%${q.replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`;
  const rows = await sql<FeaturedSearchResult>`
    select t.id, t.slug, t.title, t.year, t.kind, t.poster, t.vip,
           exists (select 1 from featured_items f where f.media_type = 'title' and f.media_id = t.id) as "alreadyFeatured"
    from titles t
    where t.title ilike ${like}
       or coalesce(t.original_title, '') ilike ${like}
       or t.slug ilike ${like}
    order by t.updated_at desc, t.id desc
    limit ${Math.min(Math.max(Math.floor(limit) || 10, 1), 25)}
  `;
  return rows.map((row) => ({ ...row, alreadyFeatured: Boolean(row.alreadyFeatured) }));
}

async function renumber(tx: Sql, ids: number[]): Promise<void> {
  const positions = nextPositions(ids.length);
  for (let i = 0; i < ids.length; i += 1) {
    await tx`update featured_items set position = ${positions[i]}, updated_at = now() where id = ${ids[i]}`;
  }
}

export class FeaturedError extends Error {}

export async function addFeaturedItem(
  sql: Sql,
  mediaId: number,
  placement: "top" | "bottom",
): Promise<{ id: number; position: number }> {
  return sql.transaction(async (tx) => {
    const title = await tx<{ id: number }>`select id from titles where id = ${mediaId}`;
    if (!title[0]) throw new FeaturedError("ไม่พบเรื่องนี้ในฐานข้อมูล");
    const existing = await tx<{ id: number }>`
      select id from featured_items where media_type = 'title' and media_id = ${mediaId}
    `;
    if (existing[0]) throw new FeaturedError("เรื่องนี้อยู่ในรายการแนะนำแล้ว");
    const rows = await tx<{ id: number }>`
      select id from featured_items order by position, id for update
    `;
    if (!canAddFeatured(rows.length)) {
      throw new FeaturedError(`แนะนำได้สูงสุด ${MAX_FEATURED_ITEMS} เรื่อง — ลบรายการเก่าก่อน`);
    }
    const inserted = await tx<{ id: number }>`
      insert into featured_items (media_type, media_id, position, is_active)
      values ('title', ${mediaId}, ${rows.length}, true)
      returning id
    `;
    const id = Number(inserted[0]?.id ?? 0);
    const ids = rows.map((row) => Number(row.id));
    const ordered = placement === "top" ? [id, ...ids] : [...ids, id];
    await renumber(tx, ordered);
    const placed = await tx<{ position: number }>`select position from featured_items where id = ${id}`;
    return { id, position: Number(placed[0]?.position ?? 0) };
  });
}

export async function updateFeaturedItem(
  sql: Sql,
  id: number,
  customTitle: string | null,
  customDescription: string | null,
): Promise<void> {
  const rows = await sql<{ id: number }>`
    update featured_items
    set custom_title = ${customTitle}, custom_description = ${customDescription}, updated_at = now()
    where id = ${id}
    returning id
  `;
  if (!rows[0]) throw new FeaturedError("ไม่พบรายการแนะนำนี้");
}

export async function moveFeaturedItem(sql: Sql, id: number, direction: "up" | "down"): Promise<void> {
  await sql.transaction(async (tx) => {
    const rows = await tx<{ id: number }>`select id from featured_items order by position, id for update`;
    const ids = rows.map((row) => Number(row.id));
    if (!ids.includes(id)) throw new FeaturedError("ไม่พบรายการแนะนำนี้");
    const ordered = moveId(ids, id, direction);
    if (ordered.every((value, index) => value === ids[index])) return;
    await renumber(tx, ordered);
  });
}

export async function toggleFeaturedItem(sql: Sql, id: number, isActive: boolean): Promise<void> {
  const rows = await sql<{ id: number }>`
    update featured_items set is_active = ${isActive}, updated_at = now() where id = ${id} returning id
  `;
  if (!rows[0]) throw new FeaturedError("ไม่พบรายการแนะนำนี้");
}

export async function removeFeaturedItem(sql: Sql, id: number): Promise<void> {
  await sql.transaction(async (tx) => {
    const removed = await tx<{ id: number }>`delete from featured_items where id = ${id} returning id`;
    if (!removed[0]) throw new FeaturedError("ไม่พบรายการแนะนำนี้");
    const rows = await tx<{ id: number }>`select id from featured_items order by position, id for update`;
    await renumber(tx, rows.map((row) => Number(row.id)));
  });
}

type CacheEntry = { items: FeaturedCard[]; expiresAt: number; usingFallback: boolean };
let cache: CacheEntry | null = null;

export function invalidateFeaturedCache(): void {
  cache = null;
}

/** Newest published titles — the fallback order (updated_at desc, id desc). */
async function newestPublished(sql: Sql, limit: number): Promise<FeaturedTitleRow[]> {
  return sql.query<FeaturedTitleRow>(
    `${TITLE_SQL} where t.status = 'published' order by t.updated_at desc, t.id desc limit $1`,
    [limit],
  );
}

/**
 * Public list. Never throws: a database hiccup returns the last good cache (or
 * an empty list) so the rest of the home page keeps rendering.
 */
export async function getPublicFeatured(sql: Sql): Promise<{ items: FeaturedCard[]; usingFallback: boolean }> {
  if (cache && cache.expiresAt > Date.now()) {
    return { items: cache.items, usingFallback: cache.usingFallback };
  }
  try {
    const rows = await listFeaturedRows(sql);
    const active = rows.filter((row) => row.is_active);
    let items = buildFeaturedCards(active, await titlesById(sql, active.map((row) => Number(row.media_id))));
    let usingFallback = false;
    if (items.length === 0) {
      items = fallbackCards(await newestPublished(sql, 5));
      usingFallback = true;
    }
    cache = { items, usingFallback, expiresAt: Date.now() + FEATURED_CACHE_TTL_MS };
    return { items, usingFallback };
  } catch (err) {
    console.error("[featured] read failed — serving the cached/empty list:", err);
    return { items: cache?.items ?? [], usingFallback: cache?.usingFallback ?? false };
  }
}

/** Count helper used by the admin add guard and its tests. */
export async function featuredCount(sql: Sql): Promise<number> {
  const rows = await sql<{ count: number }>`select count(*)::int as count from featured_items`;
  return Number(rows[0]?.count ?? 0);
}
