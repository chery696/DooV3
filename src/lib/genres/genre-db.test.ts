import { afterEach, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import type { Sql } from "../db";
import { GenreError } from "./genre-core.ts";
import {
  createGenre,
  deleteGenre,
  genreIdsForTitle,
  getPublicGenres,
  invalidateGenreCache,
  listGenreSummaries,
  mergeGenres,
  moveGenre,
  setTitleGenres,
  titlesInGenre,
  toggleGenre,
  updateGenre,
} from "./genre-store.server.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const MIGRATIONS = [
  "0002_chemstream.sql",
  "0003_admin_desk.sql",
  "0004_production.sql",
  "0007_media.sql",
  "0008_episode_management.sql",
  "0012_seo.sql",
  "0013_featured_items.sql",
  "0016_genres.sql",
];

function wrap(pg: PGlite): Sql {
  const run =
    (q: { query: (text: string, params?: unknown[]) => Promise<{ rows: unknown[] }> }) =>
    async <T>(text: string, params: unknown[] = []) =>
      (await q.query(text, params)).rows as T[];

  const build = (
    query: <T>(text: string, params?: unknown[]) => Promise<T[]>,
    transaction: Sql["transaction"],
  ): Sql => {
    const sql = (async <T>(strings: TemplateStringsArray, ...values: unknown[]) => {
      let text = strings[0];
      for (let i = 0; i < values.length; i += 1) text += `$${i + 1}${strings[i + 1]}`;
      return query<T>(text, values);
    }) as Sql;
    sql.query = query;
    sql.transaction = transaction;
    return sql;
  };

  return build(run(pg), async (fn) =>
    pg.transaction((tx) =>
      fn(
        build(run(tx), async () => {
          throw new Error("nested transaction");
        }),
      ),
    ),
  );
}

async function freshDb(): Promise<{ sql: Sql; pg: PGlite }> {
  const pg = new PGlite();
  await pg.waitReady;
  for (const name of MIGRATIONS) {
    await pg.exec(readFileSync(join(root, "migrations", name), "utf8"));
  }
  // The demo catalog ships with genres already seeded; start each test empty.
  await pg.exec("delete from title_genres; delete from genres; delete from episodes; delete from titles;");
  return { sql: wrap(pg), pg };
}

async function seedTitle(sql: Sql, slug: string, genre: string, status = "published"): Promise<number> {
  const rows = await sql<{ id: number }>`
    insert into titles (slug, title, year, kind, region, cat, genre, vip, audio, score, poster, blurb, synopsis, status)
    values (${slug}, ${`เรื่อง ${slug}`}, 2025, 'หนัง', 'ไทย', 'หนัง', ${genre}, false, 'พากย์ไทย', 8, '/posters/x.jpg', 'โปรย', 'เรื่องย่อ', ${status})
    returning id
  `;
  return Number(rows[0].id);
}

describe("genre taxonomy in the database", () => {
  let sql: Sql;
  let pg: PGlite;

  beforeEach(async () => {
    ({ sql, pg } = await freshDb());
    invalidateGenreCache();
  });

  afterEach(async () => {
    await pg.close();
  });

  it("seeds genres from the legacy column and links every title", async () => {
    await seedTitle(sql, "a", "Action");
    await seedTitle(sql, "b", "Action");
    await seedTitle(sql, "c", "Romance");
    // Re-running the seed migration must be idempotent.
    await pg.exec(readFileSync(join(root, "migrations", "0016_genres.sql"), "utf8"));
    const summaries = await listGenreSummaries(sql);
    assert.deepEqual(summaries.map((g) => g.name), ["Action", "Romance"]);
    assert.deepEqual(summaries.map((g) => g.count), [2, 1]);
  });

  it("creates, renames and keeps slugs unique", async () => {
    const action = await createGenre(sql, "Action");
    // Same name (any case) is a duplicate; a different name that slugifies the
    // same way gets a numbered slug instead of failing.
    await assert.rejects(() => createGenre(sql, "  ACTION "), /มีหมวดชื่อนี้อยู่แล้ว/);
    assert.equal(action.slug, "action");
    const scifi = await createGenre(sql, "Sci-Fi");
    const scifiSpaced = await createGenre(sql, "Sci Fi");
    assert.equal(scifi.slug, "sci-fi");
    assert.equal(scifiSpaced.slug, "sci-fi-2");

    const title = await seedTitle(sql, "x", "Action");
    const renamed = await updateGenre(sql, action.id, { name: "แอคชั่น" });
    assert.equal(renamed.name, "แอคชั่น");
    assert.equal(renamed.slug, "แอคชั่น");
    const row = await sql<{ genre: string }>`select genre from titles where id = ${title}`;
    assert.equal(row[0].genre, "แอคชั่น");
  });

  it("reorders and hides genres without breaking the order", async () => {
    const a = await createGenre(sql, "Action");
    const b = await createGenre(sql, "Romance");
    const c = await createGenre(sql, "Comedy");
    await moveGenre(sql, c.id, "up");
    assert.deepEqual((await listGenreSummaries(sql)).map((g) => g.name), ["Action", "Comedy", "Romance"]);
    await moveGenre(sql, a.id, "up"); // already first: no-op
    assert.deepEqual((await listGenreSummaries(sql)).map((g) => g.name), ["Action", "Comedy", "Romance"]);
    await toggleGenre(sql, b.id, false);
    const publicList = await getPublicGenres(sql);
    assert.deepEqual(publicList.map((g) => g.name), ["Action", "Comedy"]);
  });

  it("moves titles between genres on merge and detaches on delete", async () => {
    const action = await createGenre(sql, "Action");
    const scifi = await createGenre(sql, "Sci-Fi");
    const title = await seedTitle(sql, "m", "Action");
    await setTitleGenres(sql, title, [action.id, scifi.id]);
    assert.deepEqual(await genreIdsForTitle(sql, title), [action.id, scifi.id].sort((x, y) => x - y));

    const merged = await mergeGenres(sql, scifi.id, action.id);
    assert.equal(merged.moved, 1);
    assert.deepEqual(await genreIdsForTitle(sql, title), [action.id]);
    assert.deepEqual((await listGenreSummaries(sql)).map((g) => g.name), ["Action"]);

    await deleteGenre(sql, action.id);
    assert.deepEqual(await genreIdsForTitle(sql, title), []);
    const stillThere = await sql<{ id: number }>`select id from titles where id = ${title}`;
    assert.equal(stillThere.length, 1);
  });

  it("lists only published titles of the genre, newest first", async () => {
    const action = await createGenre(sql, "Action");
    const live = await seedTitle(sql, "live", "Action");
    const draft = await seedTitle(sql, "draft", "Action", "draft");
    await setTitleGenres(sql, live, [action.id]);
    await setTitleGenres(sql, draft, [action.id]);
    const titles = await titlesInGenre(sql, action.id);
    assert.deepEqual(titles.map((t) => t.id), [live]);
  });

  it("rejects unknown genre ids and keeps the legacy label in sync", async () => {
    const action = await createGenre(sql, "Action");
    const title = await seedTitle(sql, "sync", "Action");
    await assert.rejects(() => setTitleGenres(sql, title, [action.id, 9999]), GenreError);
    await setTitleGenres(sql, title, [action.id]);
    const row = await sql<{ genre: string }>`select genre from titles where id = ${title}`;
    assert.equal(row[0].genre, "Action");
  });
});
