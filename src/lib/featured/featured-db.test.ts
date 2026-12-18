import { afterEach, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import {
  FeaturedError,
  addFeaturedItem,
  featuredCount,
  getPublicFeatured,
  invalidateFeaturedCache,
  listAdminFeatured,
  listFeaturedRows,
  moveFeaturedItem,
  removeFeaturedItem,
  searchTitlesForFeatured,
  toggleFeaturedItem,
  updateFeaturedItem,
} from "./featured.server.ts";
import { MAX_FEATURED_ITEMS } from "./featured-core.ts";
import type { Sql } from "../db";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const MIGRATIONS = [
  "0002_chemstream.sql",
  "0003_admin_desk.sql",
  "0004_production.sql",
  "0007_media.sql",
  "0008_episode_management.sql",
  "0012_seo.sql",
  "0013_featured_items.sql",
];

type TestSql = Sql;

function wrap(pg: PGlite): TestSql {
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
  return { sql: wrap(pg), pg };
}

async function seedTitle(sql: Sql, slug: string, name: string, status = "published"): Promise<number> {
  const rows = await sql<{ id: number }>`
    insert into titles (slug, title, year, kind, region, cat, genre, vip, audio, score, poster, blurb, status)
    values (${slug}, ${name}, 2025, 'หนัง', 'ไทย', 'หนัง', 'Action', false, 'พากย์ไทย', 8.2, ${`/posters/${slug}.jpg`}, ${`โปรย ${name}`}, ${status})
    returning id
  `;
  const id = Number(rows[0].id);
  await sql`
    insert into episodes (title_id, no, dur, sort, is_published)
    values (${id}, 1, '90 นาที', 1, true)
  `;
  return id;
}

describe("featured items in the database", () => {
  let sql: Sql;
  let pg: PGlite;

  beforeEach(async () => {
    ({ sql, pg } = await freshDb());
    invalidateFeaturedCache();
  });

  it("adds at the bottom and at the top with contiguous positions", async () => {
    const a = await seedTitle(sql, "a", "เรื่อง A");
    const b = await seedTitle(sql, "b", "เรื่อง B");
    await addFeaturedItem(sql, a, "bottom");
    await addFeaturedItem(sql, b, "top");
    const rows = await listFeaturedRows(sql);
    assert.deepEqual(rows.map((r) => r.media_id), [b, a]);
    assert.deepEqual(rows.map((r) => r.position), [0, 1]);
  });

  it("rejects duplicates, unknown ids and going past the limit", async () => {
    const a = await seedTitle(sql, "a", "เรื่อง A");
    await addFeaturedItem(sql, a, "bottom");
    await assert.rejects(() => addFeaturedItem(sql, a, "bottom"), FeaturedError);
    await assert.rejects(() => addFeaturedItem(sql, 999_999, "bottom"), FeaturedError);

    await removeFeaturedItem(sql, (await listFeaturedRows(sql))[0].id);
    const ids: number[] = [];
    for (let i = 0; i < MAX_FEATURED_ITEMS; i += 1) {
      ids.push(await seedTitle(sql, `fill-${i}`, `เรื่อง ${i}`));
    }
    for (const id of ids) await addFeaturedItem(sql, id, "bottom");
    assert.equal(await featuredCount(sql), MAX_FEATURED_ITEMS);
    const extra = await seedTitle(sql, "extra", "เกินกำหนด");
    await assert.rejects(() => addFeaturedItem(sql, extra, "bottom"), /สูงสุด/);
  });

  it("keeps positions a valid permutation under concurrent moves", async () => {
    const ids: number[] = [];
    for (let i = 0; i < 6; i += 1) {
      const titleId = await seedTitle(sql, `c-${i}`, `เรื่อง ${i}`);
      ids.push(titleId);
      await addFeaturedItem(sql, titleId, "bottom");
    }
    const rows = await listFeaturedRows(sql);
    await Promise.all(
      rows.flatMap((row, index) => [
        moveFeaturedItem(sql, row.id, "up"),
        moveFeaturedItem(sql, rows[(index + 1) % rows.length].id, "down"),
      ]),
    );
    const after = await listFeaturedRows(sql);
    const positions = after.map((r) => r.position).sort((a, b) => a - b);
    assert.deepEqual(positions, [0, 1, 2, 3, 4, 5]);
    assert.equal(new Set(after.map((r) => r.id)).size, 6);
  });

  it("serves active rows in order and drops deleted titles without breaking", async () => {
    const a = await seedTitle(sql, "a", "เรื่อง A");
    const b = await seedTitle(sql, "b", "เรื่อง B");
    await addFeaturedItem(sql, a, "bottom");
    await addFeaturedItem(sql, b, "bottom");
    const first = await getPublicFeatured(sql);
    assert.deepEqual(first.items.map((c) => c.titleId), [a, b]);
    assert.equal(first.usingFallback, false);

    await sql`delete from titles where id = ${a}`;
    invalidateFeaturedCache();
    const second = await getPublicFeatured(sql);
    assert.deepEqual(second.items.map((c) => c.titleId), [b]);
  });

  it("excludes inactive rows and falls back to the newest published title", async () => {
    const a = await seedTitle(sql, "a", "เรื่อง A");
    const row = await addFeaturedItem(sql, a, "bottom");
    await toggleFeaturedItem(sql, row.id, false);
    invalidateFeaturedCache();
    const result = await getPublicFeatured(sql);
    assert.equal(result.usingFallback, true);
    // Newest published first — the freshly seeded title — capped at five cards.
    assert.equal(result.items[0].titleId, a);
    assert.ok(result.items.length > 0 && result.items.length <= 5);
    assert.ok(result.items.every((card) => card.isFallback));

    const admin = await listAdminFeatured(sql);
    assert.equal(admin.items.length, 1);
    assert.equal(admin.items[0].isActive, false);
    assert.equal(admin.usingFallback, true);
  });

  it("stores custom text as plain text and can clear it again", async () => {
    const a = await seedTitle(sql, "a", "เรื่อง A");
    const row = await addFeaturedItem(sql, a, "bottom");
    const evil = '<script>alert("x")</script>';
    await updateFeaturedItem(sql, row.id, evil, "  คำอธิบาย  ");
    const admin = await listAdminFeatured(sql);
    assert.equal(admin.items[0].customTitle, evil);
    assert.equal(admin.items[0].title, evil);
    assert.equal(admin.items[0].customDescription, "คำอธิบาย");

    await updateFeaturedItem(sql, row.id, null, null);
    const cleared = await listAdminFeatured(sql);
    assert.equal(cleared.items[0].customTitle, "");
    assert.equal(cleared.items[0].title, "เรื่อง A");
  });

  it("searches Thai title, original title and slug, flagging existing rows", async () => {
    const a = await seedTitle(sql, "seeded-original", "Crash Landing on You");
    await sql`update titles set original_title = '사랑의 불시착' where id = ${a}`;
    await seedTitle(sql, "other", "เรื่องอื่น");
    await addFeaturedItem(sql, a, "bottom");

    const byOriginal = await searchTitlesForFeatured(sql, "사랑");
    assert.equal(byOriginal.length, 1);
    assert.equal(byOriginal[0].id, a);
    assert.equal(byOriginal[0].alreadyFeatured, true);

    const bySlug = await searchTitlesForFeatured(sql, "seeded-original");
    assert.equal(bySlug[0].id, a);
    const empty = await searchTitlesForFeatured(sql, "   ");
    assert.deepEqual(empty, []);
  });

  it("renumbers after a delete so the list stays contiguous", async () => {
    const ids: number[] = [];
    for (let i = 0; i < 3; i += 1) {
      const titleId = await seedTitle(sql, `d-${i}`, `เรื่อง ${i}`);
      ids.push(titleId);
      await addFeaturedItem(sql, titleId, "bottom");
    }
    const rows = await listFeaturedRows(sql);
    await removeFeaturedItem(sql, rows[1].id);
    const after = await listFeaturedRows(sql);
    assert.deepEqual(after.map((r) => r.position), [0, 1]);
    assert.deepEqual(after.map((r) => r.media_id), [ids[0], ids[2]]);
  });

  afterEach(async () => {
    await pg.close();
  });
});
