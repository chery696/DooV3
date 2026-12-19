import { beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import type { Sql } from "../db";
import {
  deleteRatingById,
  listRecentRatings,
  loadTitleRatings,
  removeRating,
  saveRating,
  setRatingHidden,
} from "./rating.server.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const MIGRATIONS = [
  "0002_chemstream.sql",
  "0003_admin_desk.sql",
  "0004_production.sql",
  "0018_ratings.sql",
];

function wrap(pg: PGlite): Sql {
  const run =
    (q: { query: (text: string, params?: unknown[]) => Promise<{ rows: unknown[] }> }) =>
    async <T>(text: string, params: unknown[] = []) =>
      (await q.query(text, params)).rows as T[];

  const query = run(pg);
  const sql = (async <T>(strings: TemplateStringsArray, ...values: unknown[]) => {
    let text = strings[0];
    for (let i = 0; i < values.length; i += 1) text += `$${i + 1}${strings[i + 1]}`;
    return query<T>(text, values);
  }) as Sql;
  sql.query = query;
  sql.transaction = async (_fn) => {
    throw new Error("nested transaction");
  };
  return sql;
}

let sql: Sql;
let pg: PGlite;
let titleId: number;

beforeEach(async () => {
  pg = new PGlite();
  await pg.waitReady;
  for (const name of MIGRATIONS) {
    await pg.exec(readFileSync(join(root, "migrations", name), "utf8"));
  }
  sql = wrap(pg);
  const rows = await sql<{ id: number }>`
    insert into titles (slug, title, year, kind, region, cat, genre, vip, audio, score, poster, blurb, status)
    values ('rated-title', 'เรื่องทดสอบ', 2024, 'หนัง', 'ไทย', 'หนังไทย', 'Drama', false, 'พากย์ไทย', 7.5, '/p.jpg', 'โปรย', 'published')
    returning id
  `;
  titleId = Number(rows[0].id);
});

describe("saveRating", () => {
  it("rejects stars outside 1–5 and unknown titles", async () => {
    await assert.rejects(() => saveRating(sql, { userId: "u1", titleId, stars: 6 }), /1–5 ดาว/);
    await assert.rejects(() => saveRating(sql, { userId: "u1", titleId: 9999, stars: 4 }), /ไม่พบเรื่องนี้/);
  });

  it("keeps one row per member and updates it in place", async () => {
    await saveRating(sql, { userId: "u1", titleId, stars: 5, review: "สนุกมาก" });
    await saveRating(sql, { userId: "u1", titleId, stars: 3, review: "ดูอีกรอบ" });
    const rows = await sql<{ stars: number; review: string }>`
      select stars, review from title_ratings where user_id = 'u1' and title_id = ${titleId}
    `;
    assert.equal(rows.length, 1);
    assert.equal(Number(rows[0].stars), 3);
    assert.equal(rows[0].review, "ดูอีกรอบ");
  });

  it("keeps a moderated review hidden when the member edits it", async () => {
    await saveRating(sql, { userId: "u1", titleId, stars: 5, review: "แย่" });
    await sql`update title_ratings set hidden = true where user_id = 'u1'`;
    await saveRating(sql, { userId: "u1", titleId, stars: 4, review: "แก้ข้อความ" });
    const ratings = await loadTitleRatings(sql, titleId, { userId: "u1" });
    assert.equal(ratings.count, 0);
    assert.equal(ratings.mine?.stars, 4);
  });
});

describe("loadTitleRatings", () => {
  it("averages visible rows only and reports the member's own rating", async () => {
    await saveRating(sql, { userId: "u1", titleId, stars: 5 });
    await saveRating(sql, { userId: "u2", titleId, stars: 4 });
    await saveRating(sql, { userId: "u3", titleId, stars: 1 });
    await sql`update title_ratings set hidden = true where user_id = 'u3'`;

    const seen = await loadTitleRatings(sql, titleId, { userId: "u1" });
    assert.equal(seen.count, 2);
    assert.equal(seen.avg, 4.5);
    assert.equal(seen.mine?.stars, 5);
    assert.deepEqual(seen.reviews.map((r) => r.stars), [4, 5]);
    assert.deepEqual(seen.reviews.map((r) => r.mine), [false, true]);
  });

  it("returns 0/0 and no reviews for a title nobody rated", async () => {
    const empty = await loadTitleRatings(sql, titleId, {});
    assert.equal(empty.count, 0);
    assert.equal(empty.avg, 0);
    assert.deepEqual(empty.reviews, []);
    assert.equal(empty.mine, null);
  });

  it("pages the list without changing the average", async () => {
    for (const [index, stars] of [5, 4, 3, 2, 1].entries()) {
      await saveRating(sql, { userId: `p${index}`, titleId, stars });
    }
    const first = await loadTitleRatings(sql, titleId, { limit: 2, offset: 0 });
    const second = await loadTitleRatings(sql, titleId, { limit: 2, offset: 2 });
    assert.equal(first.reviews.length, 2);
    assert.equal(second.reviews.length, 2);
    assert.equal(first.avg, 3);
    assert.equal(second.avg, 3);
    assert.equal(first.total, 5);
    assert.notDeepEqual(
      first.reviews.map((r) => r.id),
      second.reviews.map((r) => r.id),
    );
  });
});

describe("removeRating", () => {
  it("deletes only the caller's row", async () => {
    await saveRating(sql, { userId: "u1", titleId, stars: 5 });
    await saveRating(sql, { userId: "u2", titleId, stars: 2 });
    assert.equal(await removeRating(sql, "u1", titleId), true);
    assert.equal(await removeRating(sql, "u1", titleId), false);
    const left = await loadTitleRatings(sql, titleId, {});
    assert.equal(left.count, 1);
    assert.equal(left.avg, 2);
  });
});

describe("moderation", () => {
  it("hides, restores and deletes a rating", async () => {
    await saveRating(sql, { userId: "u1", titleId, stars: 5, review: "รีวิว" });
    const recent = await listRecentRatings(sql, 10);
    assert.equal(recent.length, 1);
    const id = recent[0].id;

    await setRatingHidden(sql, id, true);
    assert.equal((await loadTitleRatings(sql, titleId, {})).count, 0);
    assert.equal((await listRecentRatings(sql, 10))[0].hidden, true);

    await setRatingHidden(sql, id, false);
    assert.equal((await loadTitleRatings(sql, titleId, {})).count, 1);

    await deleteRatingById(sql, id);
    assert.equal((await listRecentRatings(sql, 10)).length, 0);
  });

  it("drops ratings with the title (foreign key cascade)", async () => {
    await saveRating(sql, { userId: "u1", titleId, stars: 5 });
    await sql`delete from titles where id = ${titleId}`;
    const rows = await sql<{ n: number }>`select count(*)::int as n from title_ratings`;
    assert.equal(Number(rows[0].n), 0);
  });
});
