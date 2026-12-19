import { afterEach, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import type { Sql } from "../db";
import {
  clearWatchHistoryRows,
  listWatchHistory,
  recordTitleView,
} from "./watch-history.server.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const MIGRATIONS = [
  "0002_chemstream.sql",
  "0003_admin_desk.sql",
  "0004_production.sql",
  "0007_media.sql",
  "0008_episode_management.sql",
  "0017_watch_history_views.sql",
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
  await pg.exec("delete from title_views; delete from progress; delete from episodes; delete from titles;");
  return { sql: wrap(pg), pg };
}

async function seedTitle(sql: Sql, slug: string, status = "published"): Promise<{ titleId: number; epIds: number[] }> {
  const rows = await sql<{ id: number }>`
    insert into titles (slug, title, year, kind, region, cat, genre, vip, audio, score, poster, blurb, synopsis, status)
    values (${slug}, ${`เรื่อง ${slug}`}, 2025, 'ซีรี่ย์', 'ไทย', 'ซีรี่ย์', 'Drama', false, 'พากย์ไทย', 8, '/posters/x.jpg', 'โปรย', 'เรื่องย่อ', ${status})
    returning id
  `;
  const titleId = Number(rows[0].id);
  const epIds: number[] = [];
  for (const no of [1, 2]) {
    const ep = await sql<{ id: number }>`
      insert into episodes (title_id, no, title, dur, duration_minutes, is_published)
      values (${titleId}, ${no}, ${`ตอนที่ ${no}`}, '45 นาที', 45, true)
      returning id
    `;
    epIds.push(Number(ep[0].id));
  }
  return { titleId, epIds };
}

async function saveProgress(sql: Sql, userId: string, episodeId: number, seconds: number, at: string) {
  await sql`
    insert into progress (user_id, episode_id, seconds, updated_at)
    values (${userId}, ${episodeId}, ${seconds}, ${at})
    on conflict (user_id, episode_id) do update set seconds = excluded.seconds, updated_at = excluded.updated_at
  `;
}

describe("watch history in the database", () => {
  let sql: Sql;
  let pg: PGlite;

  beforeEach(async () => {
    ({ sql, pg } = await freshDb());
  });

  afterEach(async () => {
    await pg.close();
  });

  it("returns the most recent play first with title details", async () => {
    const a = await seedTitle(sql, "a");
    const b = await seedTitle(sql, "b");
    await saveProgress(sql, "u1", a.epIds[0], 600, "2026-01-01T00:00:00Z");
    await saveProgress(sql, "u1", b.epIds[1], 300, "2026-02-01T00:00:00Z");
    const rows = await listWatchHistory(sql, "u1");
    assert.deepEqual(rows.map((r) => r.slug), ["b", "a"]);
    assert.equal(rows[0].ep, 2);
    assert.equal(rows[0].durationMinutes, 45);
    assert.equal(rows[0].totalEps, 2);
    assert.equal(rows[0].seconds, 300);
  });

  it("never shows another member's history", async () => {
    const a = await seedTitle(sql, "a");
    await saveProgress(sql, "u1", a.epIds[0], 60, "2026-01-01T00:00:00Z");
    assert.deepEqual(await listWatchHistory(sql, "u2"), []);
  });

  it("hides drafts and clears one title at a time", async () => {
    const a = await seedTitle(sql, "a");
    const draft = await seedTitle(sql, "hidden", "draft");
    await saveProgress(sql, "u1", a.epIds[0], 60, "2026-01-01T00:00:00Z");
    await saveProgress(sql, "u1", draft.epIds[0], 60, "2026-02-01T00:00:00Z");
    assert.deepEqual((await listWatchHistory(sql, "u1")).map((r) => r.slug), ["a"]);

    await saveProgress(sql, "u1", a.epIds[1], 90, "2026-03-01T00:00:00Z");
    await clearWatchHistoryRows(sql, "u1", a.titleId);
    assert.deepEqual(await listWatchHistory(sql, "u1"), []);
  });

  it("clears the whole history without touching other members", async () => {
    const a = await seedTitle(sql, "a");
    await saveProgress(sql, "u1", a.epIds[0], 60, "2026-01-01T00:00:00Z");
    await saveProgress(sql, "u2", a.epIds[0], 60, "2026-01-01T00:00:00Z");
    await clearWatchHistoryRows(sql, "u1");
    assert.deepEqual(await listWatchHistory(sql, "u1"), []);
    assert.equal((await listWatchHistory(sql, "u2")).length, 1);
  });

  it("counts one view per viewer per day", async () => {
    const a = await seedTitle(sql, "a");
    assert.equal(await recordTitleView(sql, a.titleId, "u:1"), true);
    assert.equal(await recordTitleView(sql, a.titleId, "u:1"), false);
    assert.equal(await recordTitleView(sql, a.titleId, "a:abc"), true);
    const rows = await sql<{ view_count: number }>`
      select view_count from titles where id = ${a.titleId}
    `;
    assert.equal(Number(rows[0].view_count), 2);
  });
});
