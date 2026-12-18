import { beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import type { Sql } from "../db";
import {
  loadCardRow,
  markCardStatus,
  readCardStatus,
  saveCard,
  titlesMissingCard,
} from "./og-store.server.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const MIGRATIONS = [
  "0002_chemstream.sql",
  "0003_admin_desk.sql",
  "0004_production.sql",
  "0007_media.sql",
  "0008_episode_management.sql",
  "0012_seo.sql",
  "0013_featured_items.sql",
  "0014_og_images.sql",
  "0015_og_backfill_runs.sql",
];

function wrap(pg: PGlite): Sql {
  const run =
    (q: { query: (text: string, params?: unknown[]) => Promise<{ rows: unknown[] }> }) =>
    async <T>(text: string, params: unknown[] = []) =>
      (await q.query(text, params)).rows as T[];

  const build = (query: <T>(text: string, params?: unknown[]) => Promise<T[]>): Sql => {
    const sql = (async <T>(strings: TemplateStringsArray, ...values: unknown[]) => {
      let text = strings[0];
      for (let i = 0; i < values.length; i += 1) text += `$${i + 1}${strings[i + 1]}`;
      return query<T>(text, values);
    }) as Sql;
    sql.query = query;
    sql.transaction = async (fn) => {
      throw new Error("nested transaction");
    };
    return sql;
  };

  return build(run(pg));
}

async function freshDb(): Promise<{ sql: Sql; pg: PGlite }> {
  const pg = new PGlite();
  await pg.waitReady;
  for (const name of MIGRATIONS) {
    await pg.exec(readFileSync(join(root, "migrations", name), "utf8"));
  }
  return { sql: wrap(pg), pg };
}

async function seed(sql: Sql, slug: string, poster: string, status = "published"): Promise<number> {
  const rows = await sql<{ id: number }>`
    insert into titles (slug, title, year, kind, region, cat, genre, vip, audio, score, poster, blurb, status)
    values (${slug}, ${`เรื่อง ${slug}`}, 2024, 'ซีรี่ย์', 'เกาหลี', 'ซีรี่ย์เกาหลี', 'Romance', false, 'พากย์ไทย', 8.1,
            ${poster}, 'โปรย', ${status})
    returning id
  `;
  return Number(rows[0].id);
}

describe("share card storage", () => {
  let sql: Sql;
  let pg: PGlite;

  beforeEach(async () => {
    ({ sql, pg } = await freshDb());
    return async () => {
      await pg.close();
    };
  });

  it("starts idle with no card and no version", async () => {
    const id = await seed(sql, "seoul", "/posters/seoul.jpg");
    const status = await readCardStatus(sql, id);
    assert.equal(status?.status, "idle");
    assert.equal(status?.ogImage, "");
    assert.equal(status?.version, 0);
  });

  it("stores the card path and bumps the version on every rebuild", async () => {
    const id = await seed(sql, "seoul", "/posters/seoul.jpg");
    const first = await saveCard(sql, { id, storageKey: "og/series-1.jpg", previousVersion: 0 });
    assert.equal(first, 1);
    let status = await readCardStatus(sql, id);
    assert.equal(status?.ogImage, "og/series-1.jpg");
    assert.equal(status?.status, "ready");
    assert.equal(status?.version, 1);

    const second = await saveCard(sql, { id, storageKey: "og/series-1.jpg", previousVersion: first });
    assert.equal(second, 2);
    status = await readCardStatus(sql, id);
    assert.equal(status?.version, 2, "a rebuild changes the URL so caches refetch");
  });

  it("records a readable failure without losing the previous card", async () => {
    const id = await seed(sql, "seoul", "/posters/seoul.jpg");
    await saveCard(sql, { id, storageKey: "og/series-1.jpg", previousVersion: 0 });
    await markCardStatus(sql, id, "error", "โปสเตอร์เสีย");
    const status = await readCardStatus(sql, id);
    assert.equal(status?.status, "error");
    assert.equal(status?.error, "โปสเตอร์เสีย");
    assert.equal(status?.ogImage, "og/series-1.jpg", "a failed rebuild keeps the old card");
  });

  it("exposes the fields the renderer needs", async () => {
    const id = await seed(sql, "seoul", "/posters/seoul.jpg");
    await sql`update titles set original_title = 'Seoul Nights' where id = ${id}`;
    const row = await loadCardRow(sql, id);
    assert.equal(row?.poster, "/posters/seoul.jpg");
    assert.equal(row?.originalTitle, "Seoul Nights");
    assert.equal(row?.kind, "ซีรี่ย์");
  });

  it("lists only published titles that still need a card", async () => {
    const a = await seed(sql, "a", "/posters/a.jpg");
    const b = await seed(sql, "b", "/posters/b.jpg");
    const draft = await seed(sql, "draft", "/posters/d.jpg", "draft");
    await saveCard(sql, { id: a, storageKey: "og/series-a.jpg", previousVersion: 0 });
    const missing = await titlesMissingCard(sql);
    assert.ok(missing.includes(b), "a published title without a card is queued");
    assert.ok(!missing.includes(a), "a title that already has a card is skipped");
    assert.ok(!missing.includes(draft), "drafts are left alone");
  });

  it("returns null for a title that no longer exists", async () => {
    assert.equal(await readCardStatus(sql, 9999), null);
    assert.equal(await loadCardRow(sql, 9999), null);
  });
});
