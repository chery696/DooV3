/**
 * Database layer for the genre taxonomy.
 *
 * Writes that touch ordering run inside one transaction and renumber the whole
 * list, so rapid clicking can never leave duplicate or gapped sort orders.
 * `titles.genre` is kept in sync on rename/merge because the rest of the app
 * (filters, cards, legacy SEO text) still reads that single label.
 */
import type { Sql } from "../db";
import {
  GenreError,
  genreSlug,
  moveId,
  normalizeGenreName,
  orderPositions,
  sortGenres,
  type GenreRow,
  type GenreSummary,
} from "./genre-core.ts";

const ROW_SQL = `
  select id, name, slug, sort_order, is_active, seo_title, seo_description
  from genres
`;

export async function listGenreRows(sql: Sql): Promise<GenreRow[]> {
  return sortGenres(await sql.query<GenreRow>(ROW_SQL));
}

export async function listGenreSummaries(sql: Sql): Promise<GenreSummary[]> {
  const rows = await sql.query<GenreSummary>(`
    select g.id, g.name, g.slug, g.sort_order, g.is_active, g.seo_title, g.seo_description,
           (select count(*) from title_genres tg
              join titles t on t.id = tg.title_id
             where tg.genre_id = g.id and t.status = 'published')::int as count
    from genres g
  `);
  return sortGenres(rows).map((row) => ({ ...row, count: Number(row.count ?? 0) }));
}

export async function getGenreBySlug(sql: Sql, slug: string): Promise<GenreRow | null> {
  const rows = await sql.query<GenreRow>(`${ROW_SQL} where slug = $1 limit 1`, [slug]);
  return rows[0] ?? null;
}

async function assertNameFree(sql: Sql, name: string, exceptId = 0): Promise<void> {
  const rows = await sql<{ id: number }>`
    select id from genres where lower(name) = lower(${name}) and id <> ${exceptId} limit 1
  `;
  if (rows[0]) throw new GenreError("มีหมวดชื่อนี้อยู่แล้ว");
}

/** Slugs are unique: append -2, -3 … until free. */
async function freeSlug(sql: Sql, name: string, exceptId = 0): Promise<string> {
  const base = genreSlug(name) || `genre-${Date.now()}`;
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const candidate = attempt === 0 ? base : `${base}-${attempt + 1}`;
    const rows = await sql<{ id: number }>`
      select id from genres where slug = ${candidate} and id <> ${exceptId} limit 1
    `;
    if (!rows[0]) return candidate;
  }
  throw new GenreError("สร้าง slug ไม่สำเร็จ กรุณาเปลี่ยนชื่อหมวด");
}

export async function createGenre(
  sql: Sql,
  name: string,
  seoTitle = "",
  seoDescription = "",
): Promise<GenreRow> {
  const clean = normalizeGenreName(name);
  await assertNameFree(sql, clean);
  const slug = await freeSlug(sql, clean);
  const rows = await sql<GenreRow>`
    insert into genres (name, slug, sort_order, is_active, seo_title, seo_description)
    values (
      ${clean}, ${slug},
      (select coalesce(max(sort_order) + 1, 0) from genres),
      true, ${seoTitle}, ${seoDescription}
    )
    returning id, name, slug, sort_order, is_active, seo_title, seo_description
  `;
  return rows[0];
}

export async function updateGenre(
  sql: Sql,
  id: number,
  patch: { name?: string; seoTitle?: string; seoDescription?: string },
): Promise<GenreRow> {
  const current = await sql.query<GenreRow>(`${ROW_SQL} where id = $1`, [id]);
  const existing = current[0];
  if (!existing) throw new GenreError("ไม่พบหมวดหมู่นี้");

  const nextName = patch.name === undefined ? existing.name : normalizeGenreName(patch.name);
  const nextSlug = nextName === existing.name ? existing.slug : await freeSlug(sql, nextName, id);
  if (nextName !== existing.name) await assertNameFree(sql, nextName, id);

  return sql.transaction(async (tx) => {
    const rows = await tx<GenreRow>`
      update genres
      set name = ${nextName},
          slug = ${nextSlug},
          seo_title = ${patch.seoTitle ?? existing.seo_title},
          seo_description = ${patch.seoDescription ?? existing.seo_description},
          updated_at = now()
      where id = ${id}
      returning id, name, slug, sort_order, is_active, seo_title, seo_description
    `;
    if (nextName !== existing.name) {
      await tx`update titles set genre = ${nextName}, updated_at = now() where genre = ${existing.name}`;
    }
    return rows[0];
  });
}

export async function moveGenre(sql: Sql, id: number, direction: "up" | "down"): Promise<void> {
  await sql.transaction(async (tx) => {
    const rows = await tx<{ id: number }>`select id from genres order by sort_order, name for update`;
    const ids = rows.map((row) => Number(row.id));
    if (!ids.includes(id)) throw new GenreError("ไม่พบหมวดหมู่นี้");
    const ordered = moveId(ids, id, direction);
    if (ordered.every((value, index) => value === ids[index])) return;
    const positions = orderPositions(ordered.length);
    for (let index = 0; index < ordered.length; index += 1) {
      await tx`update genres set sort_order = ${positions[index]}, updated_at = now() where id = ${ordered[index]}`;
    }
  });
}

export async function toggleGenre(sql: Sql, id: number, isActive: boolean): Promise<void> {
  const rows = await sql<{ id: number }>`
    update genres set is_active = ${isActive}, updated_at = now() where id = ${id} returning id
  `;
  if (!rows[0]) throw new GenreError("ไม่พบหมวดหมู่นี้");
}

/** Deleting a genre only detaches it: titles keep their legacy label and stay live. */
export async function deleteGenre(sql: Sql, id: number): Promise<void> {
  await sql.transaction(async (tx) => {
    const removed = await tx<{ id: number }>`delete from genres where id = ${id} returning id`;
    if (!removed[0]) throw new GenreError("ไม่พบหมวดหมู่นี้");
    const rows = await tx<{ id: number }>`select id from genres order by sort_order, name for update`;
    const positions = orderPositions(rows.length);
    for (let index = 0; index < rows.length; index += 1) {
      await tx`update genres set sort_order = ${positions[index]} where id = ${rows[index].id}`;
    }
  });
}

/** Merges `sourceId` into `targetId`: links move over, the source row goes away. */
export async function mergeGenres(sql: Sql, sourceId: number, targetId: number): Promise<{ moved: number }> {
  return sql.transaction(async (tx) => {
    const rows = await tx<{ id: number; name: string }>`
      select id, name from genres where id = any(${[sourceId, targetId]}::int[]) for update
    `;
    const source = rows.find((row) => Number(row.id) === sourceId);
    const target = rows.find((row) => Number(row.id) === targetId);
    if (!source || !target) throw new GenreError("ไม่พบหมวดหมู่ที่เลือก");
    const links = await tx<{ count: number }>`
      select count(*)::int as count from title_genres where genre_id = ${sourceId}
    `;
    await tx`
      insert into title_genres (title_id, genre_id)
      select title_id, ${targetId} from title_genres where genre_id = ${sourceId}
      on conflict do nothing
    `;
    await tx`delete from title_genres where genre_id = ${sourceId}`;
    await tx`delete from genres where id = ${sourceId}`;
    await tx`update titles set genre = ${target.name}, updated_at = now() where genre = ${source.name}`;
    const renumbered = await tx<{ id: number }>`select id from genres order by sort_order, name`;
    const positions = orderPositions(renumbered.length);
    for (let index = 0; index < renumbered.length; index += 1) {
      await tx`update genres set sort_order = ${positions[index]} where id = ${renumbered[index].id}`;
    }
    return { moved: Number(links[0]?.count ?? 0) };
  });
}

export async function genreIdsForTitle(sql: Sql, titleId: number): Promise<number[]> {
  const rows = await sql<{ genre_id: number }>`
    select genre_id from title_genres where title_id = ${titleId} order by genre_id
  `;
  return rows.map((row) => Number(row.genre_id));
}

/**
 * Replaces a title's genres. `titles.genre` is set to the first selected genre
 * so legacy views (cards, filters, old meta) keep a sensible primary label.
 */
export async function setTitleGenres(sql: Sql, titleId: number, genreIds: number[]): Promise<void> {
  const unique = [...new Set(genreIds.map(Number).filter((id) => Number.isInteger(id) && id > 0))];
  await sql.transaction(async (tx) => {
    const title = await tx<{ id: number }>`select id from titles where id = ${titleId}`;
    if (!title[0]) throw new GenreError("ไม่พบเรื่องนี้");
    if (unique.length > 0) {
      const found = await tx<{ id: number; name: string }>`
        select id, name from genres where id = any(${unique}::int[]) order by sort_order, name
      `;
      if (found.length !== unique.length) throw new GenreError("มีหมวดหมู่ที่ไม่มีอยู่ในระบบ");
      await tx`delete from title_genres where title_id = ${titleId}`;
      for (const genre of found) {
        await tx`insert into title_genres (title_id, genre_id) values (${titleId}, ${Number(genre.id)}) on conflict do nothing`;
      }
      await tx`update titles set genre = ${found[0].name}, updated_at = now() where id = ${titleId}`;
      return;
    }
    await tx`delete from title_genres where title_id = ${titleId}`;
  });
}

export type GenreTitle = {
  id: number;
  slug: string;
  title: string;
  year: number;
  kind: string;
  cat: string;
  genre: string;
  poster: string;
  score: number;
  vip: boolean;
  audio: string;
  blurb: string;
  synopsis: string;
};

/** Published titles in a genre, newest first — the source for the public page. */
export async function titlesInGenre(sql: Sql, genreId: number): Promise<GenreTitle[]> {
  return sql.query<GenreTitle>(`
    select t.id, t.slug, t.title, t.year, t.kind, t.cat, t.genre, t.poster, t.score, t.vip, t.audio, t.blurb, t.synopsis
    from titles t
    join title_genres tg on tg.title_id = t.id
    where tg.genre_id = ${genreId} and t.status = 'published'
    order by t.updated_at desc, t.id desc
  `);
}

export async function genresForTitles(sql: Sql, titleIds: number[]): Promise<Map<number, GenreSummary[]>> {
  const map = new Map<number, GenreSummary[]>();
  if (titleIds.length === 0) return map;
  const rows = await sql.query<GenreSummary & { title_id: number }>(`
    select tg.title_id, g.id, g.name, g.slug, g.sort_order, g.is_active, g.seo_title, g.seo_description, 0 as count
    from title_genres tg
    join genres g on g.id = tg.genre_id
    where tg.title_id = any($1::int[])
  `, [titleIds]);
  for (const row of rows) {
    const key = Number(row.title_id);
    const list = map.get(key) ?? [];
    list.push({ ...row, id: Number(row.id), count: 0 });
    map.set(key, list);
  }
  for (const [key, list] of map) map.set(key, sortGenres(list));
  return map;
}

type CacheEntry = { summaries: GenreSummary[]; expiresAt: number };
let cache: CacheEntry | null = null;
const CACHE_TTL_MS = 30_000;

export function invalidateGenreCache(): void {
  cache = null;
}

/** Public list for the nav/footer/home filters. Never throws on a DB hiccup. */
export async function getPublicGenres(sql: Sql): Promise<GenreSummary[]> {
  if (cache && cache.expiresAt > Date.now()) return cache.summaries;
  try {
    const summaries = (await listGenreSummaries(sql)).filter((genre) => genre.is_active);
    cache = { summaries, expiresAt: Date.now() + CACHE_TTL_MS };
    return summaries;
  } catch (err) {
    console.error("[genres] read failed — serving the cached list:", err);
    return cache?.summaries ?? [];
  }
}
