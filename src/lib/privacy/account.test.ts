import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { ANON_NAME, purgeAccountData } from "./account.server.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const MIGRATIONS = [
  "0001_auth.sql",
  "0002_chemstream.sql",
  "0003_admin_desk.sql",
  "0004_production.sql",
  "0005_privacy.sql",
  "0009_daily_checkin.sql",
];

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

async function seedUser(sql: Sql, id: string, email: string): Promise<void> {
  await sql`
    insert into "user" (id, name, email, "emailVerified", "createdAt", "updatedAt")
    values (${id}, ${`ชื่อ ${id}`}, ${email}, true, now(), now())
  `;
  await sql`
    insert into "session" (id, "expiresAt", token, "createdAt", "updatedAt", "userId")
    values (${`s-${id}`}, now() + interval '1 day', ${`t-${id}`}, now(), now(), ${id})
  `;
  await sql`
    insert into "account" (id, "accountId", "providerId", "userId", "createdAt", "updatedAt")
    values (${`a-${id}`}, ${id}, 'credential', ${id}, now(), now())
  `;
  await sql`
    insert into profiles (user_id, display_name, email, coins, role)
    values (${id}, ${`ชื่อ ${id}`}, ${email}, 75, 'member')
  `;
}

async function seedActivity(sql: Sql, userId: string, titleId: number, episodeId: number): Promise<void> {
  await sql`insert into likes (user_id, title_id) values (${userId}, ${titleId})`;
  await sql`insert into watch_later (user_id, title_id) values (${userId}, ${titleId})`;
  await sql`insert into unlocks (user_id, title_id) values (${userId}, ${titleId})`;
  await sql`insert into progress (user_id, episode_id, seconds, done) values (${userId}, ${episodeId}, 42, true)`;
  await sql`
    insert into comments (title_id, user_id, author, body)
    values (${titleId}, ${userId}, 'ชื่อผู้ใช้', 'คอมเมนท์ส่วนตัว')
  `;
  await sql`insert into notices (user_id, body) values (${userId}, 'แจ้งเตือน')`;
  await sql`
    insert into film_requests (user_id, author, title, kind)
    values (${userId}, 'ชื่อผู้ใช้', 'หนังที่ขอ', 'หนัง')
  `;
  await sql`
    insert into reports (user_id, author, title_id, episode_no, movie_title, kind)
    values (${userId}, 'ชื่อผู้ใช้', ${titleId}, 1, 'หนังที่แจ้ง', 'เสียงหาย')
  `;
  await sql`
    insert into point_transactions (user_id, kind, delta, balance_before, balance_after, detail)
    values (${userId}, 'comment', 5, 70, 75, 'คอมเมนท์')
  `;
}

async function count(sql: Sql, table: string, userId: string): Promise<number> {
  const rows = await sql.query<{ n: number }>(
    `select count(*)::int as n from ${table} where user_id = $1`,
    [userId],
  );
  return Number(rows[0]?.n ?? 0);
}

describe("purgeAccountData", () => {
  it("removes every personal row but keeps the ledger and the anonymous shell", async () => {
    const { sql, pg } = await freshDb();
    try {
      const created = await sql<{ id: number }>`
        insert into titles (slug, title, year, kind, region, cat, genre)
        values ('delete-test', 'Delete Test', 2024, 'หนัง', 'ไทย', 'หนัง', 'Action')
        returning id
      `;
      const titleId = Number(created[0]?.id);
      const ep = await sql<{ id: number }>`
        insert into episodes (title_id, no, dur) values (${titleId}, 1, '10 นาที') returning id
      `;
      await seedUser(sql, "user-a", "a@example.com");
      await seedUser(sql, "user-b", "b@example.com");
      await seedActivity(sql, "user-a", titleId, Number(ep[0]?.id));

      const result = await purgeAccountData(sql, "user-a");
      assert.equal(result.likes, 1);
      assert.equal(result.watchLater, 1);
      assert.equal(result.unlocks, 1);
      assert.equal(result.progress, 1);
      assert.equal(result.comments, 1);
      assert.equal(result.notices, 1);
      assert.equal(result.requests, 1);
      assert.equal(result.reports, 1);
      assert.equal(result.removedIdentity, true);

      for (const table of ["likes", "watch_later", "unlocks", "progress", "comments", "notices"]) {
        assert.equal(await count(sql, table, "user-a"), 0, table);
      }

      const profile = await sql<{
        display_name: string;
        email: string;
        coins: number;
        vip_until: string | null;
        banned: boolean;
        role: string;
      }>`select display_name, email, coins, vip_until::text as vip_until, banned, role
         from profiles where user_id = 'user-a'`;
      assert.equal(profile[0]?.display_name, ANON_NAME);
      assert.equal(profile[0]?.email, "");
      assert.equal(Number(profile[0]?.coins), 0);
      assert.equal(profile[0]?.vip_until, null);
      assert.equal(profile[0]?.banned, true);
      assert.equal(profile[0]?.role, "member");

      const request = await sql<{ author: string; title: string }>`
        select author, title from film_requests where user_id = 'user-a'
      `;
      assert.equal(request[0]?.author, ANON_NAME);
      assert.equal(request[0]?.title, "หนังที่ขอ");
      const report = await sql<{ author: string }>`
        select author from reports where user_id = 'user-a'
      `;
      assert.equal(report[0]?.author, ANON_NAME);

      // Identity and its sessions/accounts are gone (cascade).
      const identity = await sql<{ n: number }>`select count(*)::int as n from "user" where id = 'user-a'`;
      assert.equal(Number(identity[0]?.n), 0);
      const sessions = await sql<{ n: number }>`select count(*)::int as n from "session" where "userId" = 'user-a'`;
      assert.equal(Number(sessions[0]?.n), 0);
      const accounts = await sql<{ n: number }>`select count(*)::int as n from "account" where "userId" = 'user-a'`;
      assert.equal(Number(accounts[0]?.n), 0);

      // The points ledger keeps its rows for accounting integrity.
      assert.equal(await count(sql, "point_transactions", "user-a"), 1);
    } finally {
      await pg.close();
    }
  });

  it("leaves other members untouched and is safe to run twice", async () => {
    const { sql, pg } = await freshDb();
    try {
      const created = await sql<{ id: number }>`
        insert into titles (slug, title, year, kind, region, cat, genre)
        values ('delete-test', 'Delete Test', 2024, 'หนัง', 'ไทย', 'หนัง', 'Action')
        returning id
      `;
      const titleId = Number(created[0]?.id);
      const ep = await sql<{ id: number }>`
        insert into episodes (title_id, no, dur) values (${titleId}, 1, '10 นาที') returning id
      `;
      await seedUser(sql, "user-a", "a@example.com");
      await seedUser(sql, "user-b", "b@example.com");
      await seedActivity(sql, "user-a", titleId, Number(ep[0]?.id));
      await seedActivity(sql, "user-b", titleId, Number(ep[0]?.id));

      await purgeAccountData(sql, "user-a");
      const second = await purgeAccountData(sql, "user-a");
      assert.equal(second.removedIdentity, false);
      assert.equal(second.likes, 0);

      assert.equal(await count(sql, "likes", "user-b"), 1);
      assert.equal(await count(sql, "comments", "user-b"), 1);
      assert.equal(await count(sql, "notices", "user-b"), 1);
      const bProfile = await sql<{ email: string; banned: boolean }>`
        select email, banned from profiles where user_id = 'user-b'
      `;
      assert.equal(bProfile[0]?.email, "b@example.com");
      assert.equal(bProfile[0]?.banned, false);
      const bIdentity = await sql<{ n: number }>`select count(*)::int as n from "user" where id = 'user-b'`;
      assert.equal(Number(bIdentity[0]?.n), 1);
    } finally {
      await pg.close();
    }
  });
});
