import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { restoreBackupData } from "./restore.server.ts";
import type { BackupPayload } from "../backup.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const MIGRATIONS = ["0002_chemstream.sql", "0003_admin_desk.sql", "0004_production.sql"];

type Sql = {
  <T = Record<string, unknown>>(s: TemplateStringsArray, ...v: unknown[]): Promise<T[]>;
  query<T = Record<string, unknown>>(text: string, params?: unknown[]): Promise<T[]>;
  transaction<T>(fn: (tx: Sql) => Promise<T>): Promise<T>;
};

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

  const base = build(run(pg), async (fn) =>
    pg.transaction((tx) => fn(build(run(tx), async () => {
      throw new Error("nested transaction");
    }))),
  );
  return base;
}

async function freshDb(): Promise<{ sql: Sql; pg: PGlite }> {
  const pg = new PGlite();
  await pg.waitReady;
  for (const name of MIGRATIONS) {
    await pg.exec(readFileSync(join(root, "migrations", name), "utf8"));
  }
  return { sql: wrap(pg), pg };
}

async function snapshot(sql: Sql, titleId: number): Promise<BackupPayload> {
  const titles = await sql<Record<string, unknown>>`select * from titles where id = ${titleId}`;
  const episodes = await sql<Record<string, unknown>>`
    select id, title_id, no, dur, src, subtitle, sort from episodes where title_id = ${titleId}
  `;
  const settings = await sql<Record<string, unknown>>`select key, value from site_settings`;
  return {
    generatedAt: new Date().toISOString(),
    instanceId: "test",
    titles,
    episodes,
    redirects: [],
    settings,
  };
}

describe("restoreBackupData", () => {
  it("brings back a deleted title with all of its episodes", async () => {
    const { sql, pg } = await freshDb();
    const created = await sql<{ id: number }>`
      insert into titles (slug, title, year, kind, region, cat, genre)
      values ('restore-test', 'Restore Test', 2024, 'หนัง', 'ไทย', 'หนัง', 'Action')
      returning id
    `;
    const titleId = Number(created[0]?.id);
    for (const no of [1, 2, 3]) {
      await sql`
        insert into episodes (title_id, no, dur, src, sort)
        values (${titleId}, ${no}, ${`${no * 10} นาที`}, ${`https://cdn.example.com/${no}.m3u8`}, ${no})
      `;
    }
    const backup = await snapshot(sql, titleId);

    // Simulate loss + edits after the backup.
    await sql`delete from titles where id = ${titleId}`;
    await sql`update titles set blurb = 'changed' where id = 1`;

    const result = await restoreBackupData(sql, backup);
    assert.deepEqual(result.skipped, []);
    assert.equal(result.titles, 1);
    assert.equal(result.episodes, 3);

    const restored = await sql<{ title: string; blurb: string }>`
      select title, blurb from titles where id = ${titleId}
    `;
    assert.equal(restored[0]?.title, "Restore Test");
    const eps = await sql<{ n: number }>`
      select count(*)::int as n from episodes where title_id = ${titleId}
    `;
    assert.equal(Number(eps[0]?.n), 3);
    await pg.close();
  });

  it("skips a slug already owned by another title instead of failing the whole restore", async () => {
    const { sql, pg } = await freshDb();
    const owner = await sql<{ id: number }>`select id from titles where slug = 'hanuman'`;
    const ownerId = Number(owner[0]?.id);
    const backup: BackupPayload = {
      generatedAt: new Date().toISOString(),
      instanceId: "test",
      titles: [
        // collides with "hanuman" owned by ownerId
        { id: ownerId + 500, slug: "hanuman", title: "Collision", year: 2024 },
        // clean row that must still restore
        { id: ownerId + 501, slug: "second-restore", title: "Second", year: 2025 },
      ],
      episodes: [
        { id: 1, title_id: ownerId + 501, no: 1, dur: "45 นาที" },
        { id: 2, title_id: ownerId + 501, no: 2, dur: "46 นาที" },
      ],
      redirects: [],
      settings: [{ key: "ads", value: "restored ads" }],
    };

    const result = await restoreBackupData(sql, backup);
    assert.equal(result.titles, 1, "clean title still restored");
    assert.equal(result.episodes, 2, "episodes of the clean title restored");
    assert.equal(result.skipped.length, 1);
    assert.match(result.skipped[0] ?? "", /slug ถูกใช้โดย/);

    const keep = await sql<{ n: number }>`select count(*)::int as n from titles where id = ${ownerId + 501}`;
    assert.equal(Number(keep[0]?.n), 1);
    const setting = await sql<{ value: string }>`select value from site_settings where key = 'ads'`;
    assert.equal(setting[0]?.value, "restored ads");
    await pg.close();
  });

  it("is safe to run twice", async () => {
    const { sql, pg } = await freshDb();
    const backup = await snapshot(sql, 1);
    await restoreBackupData(sql, backup);
    const again = await restoreBackupData(sql, backup);
    assert.deepEqual(again.skipped, []);
    const count = await sql<{ n: number }>`select count(*)::int as n from titles where id = 1`;
    assert.equal(Number(count[0]?.n), 1);
    await pg.close();
  });

  it("skips episodes of titles that were skipped", async () => {
    const { sql, pg } = await freshDb();
    const backup: BackupPayload = {
      generatedAt: new Date().toISOString(),
      instanceId: "test",
      titles: [{ id: 9001, slug: "hanuman", title: "Collision", year: 2024 }],
      episodes: [{ id: 1, title_id: 9001, no: 1 }],
      redirects: [],
      settings: [],
    };
    const result = await restoreBackupData(sql, backup);
    assert.equal(result.titles, 0);
    assert.equal(result.episodes, 0);
    const eps = await sql<{ n: number }>`select count(*)::int as n from episodes where title_id = 9001`;
    assert.equal(Number(eps[0]?.n), 0);
    await pg.close();
  });
});
