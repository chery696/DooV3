import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { reconcileSingleAdmin } from "../auth/single-admin.server.ts";
import { applyDailyCheckin, readCheckinConfig } from "../points/checkin.server.ts";
import { applyPointDelta } from "../points/ledger.server.ts";
import { generateVipCode, hashVipCode } from "../vip/codes.ts";
import { redeemVipCodeTx } from "../vip/redeem.server.ts";
import type { Sql } from "../db";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const BASE_MIGRATIONS = [
  "0001_auth.sql",
  "0002_chemstream.sql",
  "0003_admin_desk.sql",
  "0004_production.sql",
  "0005_privacy.sql",
  "0006_mfa.sql",
  "0009_daily_checkin.sql",
];
const ALL_MIGRATIONS = [...BASE_MIGRATIONS, "0010_resilience_features.sql"];

type TestSql = {
  <T = Record<string, unknown>>(s: TemplateStringsArray, ...v: unknown[]): Promise<T[]>;
  query<T = Record<string, unknown>>(text: string, params?: unknown[]): Promise<T[]>;
  transaction<T>(fn: (tx: TestSql) => Promise<T>): Promise<T>;
};

function wrap(pg: PGlite): TestSql {
  const run =
    (q: { query: (text: string, params?: unknown[]) => Promise<{ rows: unknown[] }> }) =>
    async <T>(text: string, params: unknown[] = []) =>
      (await q.query(text, params)).rows as T[];

  const build = (
    query: <T>(text: string, params?: unknown[]) => Promise<T[]>,
    transaction: TestSql["transaction"],
  ): TestSql => {
    const sql = (async <T>(strings: TemplateStringsArray, ...values: unknown[]) => {
      let text = strings[0];
      for (let i = 0; i < values.length; i += 1) text += `$${i + 1}${strings[i + 1]}`;
      return query<T>(text, values);
    }) as TestSql;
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

async function freshDb(names = ALL_MIGRATIONS, pg = new PGlite()): Promise<{ sql: TestSql; pg: PGlite }> {
  await pg.waitReady;
  for (const name of names) {
    await pg.exec(readFileSync(join(root, "migrations", name), "utf8"));
  }
  return { sql: wrap(pg), pg };
}

async function seedProfile(sql: TestSql, id: string, email: string, role = "member", coins = 100): Promise<void> {
  await sql`
    insert into "user" (id, name, email, "emailVerified", "createdAt", "updatedAt")
    values (${id}, ${`ชื่อ ${id}`}, ${email}, true, now(), now())
    on conflict (id) do nothing
  `;
  await sql`
    insert into profiles (user_id, display_name, email, coins, role)
    values (${id}, ${`ชื่อ ${id}`}, ${email}, ${coins}, ${role})
    on conflict (user_id) do nothing
  `;
}

describe("single admin database enforcement", () => {
  it("migration 0010 demotes duplicate admins and keeps one", async () => {
    const pg = new PGlite();
    await pg.waitReady;
    for (const name of BASE_MIGRATIONS) {
      await pg.exec(readFileSync(join(root, "migrations", name), "utf8"));
    }
    const sql = wrap(pg);
    await seedProfile(sql, "a1", "first@example.com", "admin");
    await sql`update profiles set created_at = now() - interval '2 days' where user_id = 'a1'`;
    await seedProfile(sql, "a2", "second@example.com", "admin");
    await pg.exec(readFileSync(join(root, "migrations", "0010_resilience_features.sql"), "utf8"));

    const admins = await sql<{ user_id: string }>`select user_id from profiles where role = 'admin'`;
    assert.deepEqual(admins.map((r) => r.user_id), ["a1"]);
    const a2 = await sql<{ role: string }>`select role from profiles where user_id = 'a2'`;
    assert.equal(a2[0].role, "member");

    // The partial unique index blocks a second admin row at the DB level.
    await assert.rejects(() => sql`update profiles set role = 'admin' where user_id = 'a2'`);
  });

  it("reconciles the designated ADMIN_EMAIL owner and demotes the old admin", async () => {
    const { sql, pg } = await freshDb();
    try {
      await seedProfile(sql, "u1", "old@example.com", "admin");
      await seedProfile(sql, "u2", "owner@example.com", "member");
      const result = await reconcileSingleAdmin(sql as unknown as Sql, { ADMIN_EMAIL: "owner@example.com" });
      assert.equal(result.adminId, "u2");
      assert.deepEqual(result.demoted, ["u1"]);
      const admins = await sql<{ user_id: string }>`select user_id from profiles where role = 'admin'`;
      assert.deepEqual(admins.map((r) => r.user_id), ["u2"]);
    } finally {
      await pg.close();
    }
  });
});

describe("atomic check-in + points ledger", () => {
  it("grants once per day, keeps streak from DB and logs the ledger", async () => {
    const { sql, pg } = await freshDb();
    try {
      await seedProfile(sql, "u1", "u1@example.com", "member", 10);
      const config = await readCheckinConfig(sql as unknown as Sql);
      const day1 = Date.parse("2026-01-01T02:00:00Z");
      const r1 = await sql.transaction((tx) => applyDailyCheckin(tx as unknown as Sql, "u1", day1));
      assert.equal(r1.already, false);
      assert.equal(r1.streak, 1);
      assert.equal(r1.granted, config.basePoints);

      // Same day retry is idempotent: no extra points and no extra ledger row.
      const dup = await sql.transaction((tx) => applyDailyCheckin(tx as unknown as Sql, "u1", day1 + 3600_000));
      assert.equal(dup.already, true);
      assert.equal(dup.granted, 0);

      // Next day continues the streak and adds the bonus.
      const day2 = day1 + 86400_000;
      const r2 = await sql.transaction((tx) => applyDailyCheckin(tx as unknown as Sql, "u1", day2));
      assert.equal(r2.streak, 2);
      assert.equal(r2.granted, config.basePoints + config.streakBonus);

      // Skipping a day resets the streak to 1.
      const day4 = day2 + 2 * 86400_000;
      const r4 = await sql.transaction((tx) => applyDailyCheckin(tx as unknown as Sql, "u1", day4));
      assert.equal(r4.streak, 1);

      const rows = await sql<{ checkin_date: string; streak: number; points: number }>`
        select checkin_date::text as checkin_date, streak, points from daily_checkins
        where user_id = 'u1' order by checkin_date
      `;
      assert.equal(rows.length, 3);
      const ledger = await sql<{ delta: number; balance_before: number; balance_after: number; idempotency_key: string }>`
        select delta, balance_before, balance_after, idempotency_key from point_transactions
        where user_id = 'u1' order by id
      `;
      assert.equal(ledger.length, 3);
      const total = ledger.reduce((sum, row) => sum + Number(row.delta), 0);
      const profile = await sql<{ coins: number }>`select coins from profiles where user_id = 'u1'`;
      assert.equal(Number(profile[0].coins), 10 + total);
      for (let i = 1; i < ledger.length; i += 1) {
        assert.equal(Number(ledger[i].balance_before), Number(ledger[i - 1].balance_after));
      }
      assert.match(ledger[0].idempotency_key, /^checkin:u1:/);
    } finally {
      await pg.close();
    }
  });

  it("parallel check-in attempts grant only once", async () => {
    const { sql, pg } = await freshDb();
    try {
      await seedProfile(sql, "u1", "u1@example.com", "member", 0);
      const now = Date.parse("2026-02-01T03:00:00Z");
      const results = await Promise.all(
        Array.from({ length: 4 }, () =>
          sql.transaction((tx) => applyDailyCheckin(tx as unknown as Sql, "u1", now)),
        ),
      );
      assert.equal(results.filter((r) => !r.already).length, 1);
      const ledger = await sql<{ n: number }>`select count(*)::int as n from point_transactions where user_id = 'u1'`;
      assert.equal(Number(ledger[0].n), 1);
      const checkins = await sql<{ n: number }>`select count(*)::int as n from daily_checkins where user_id = 'u1'`;
      assert.equal(Number(checkins[0].n), 1);
    } finally {
      await pg.close();
    }
  });

  it("rejects overspending and concurrent spends without negative balance", async () => {
    const { sql, pg } = await freshDb();
    try {
      await seedProfile(sql, "u1", "u1@example.com", "member", 10);
      await assert.rejects(() =>
        sql.transaction((tx) =>
          applyPointDelta(tx as unknown as Sql, {
            userId: "u1",
            delta: -11,
            kind: "spend",
            detail: "แลกเกินยอด",
            idempotencyKey: "spend-too-much",
          }),
        ),
      );
      const afterFail = await sql<{ coins: number }>`select coins from profiles where user_id = 'u1'`;
      assert.equal(Number(afterFail[0].coins), 10);

      // Two concurrent 6-point spends from 10: exactly one succeeds.
      const settled = await Promise.allSettled(
        ["spend-a", "spend-b"].map((key) =>
          sql.transaction((tx) =>
            applyPointDelta(tx as unknown as Sql, {
              userId: "u1",
              delta: -6,
              kind: "spend",
              detail: "แลกพร้อมกัน",
              idempotencyKey: key,
            }),
          ),
        ),
      );
      assert.equal(settled.filter((r) => r.status === "fulfilled").length, 1);
      const profile = await sql<{ coins: number }>`select coins from profiles where user_id = 'u1'`;
      assert.equal(Number(profile[0].coins), 4);
      const ledger = await sql<{ delta: number }>`select delta from point_transactions where user_id = 'u1'`;
      const sum = ledger.reduce((s, row) => s + Number(row.delta), 0);
      assert.equal(Number(profile[0].coins), 10 + sum);
    } finally {
      await pg.close();
    }
  });
});

describe("atomic VIP code redemption", () => {
  async function insertCode(
    sql: TestSql,
    opts: { code?: string; days?: number; maxUses?: number; expiresAt?: string | null; revokedAt?: string | null } = {},
  ): Promise<{ id: string; code: string }> {
    const code = opts.code ?? generateVipCode();
    const rows = await sql<{ id: string }>`
      insert into vip_codes (code_hash, code_prefix, vip_days, label, max_uses, expires_at, revoked_at, created_by)
      values (${hashVipCode(code)}, ${code.slice(-4)}, ${opts.days ?? 30}, 'test', ${opts.maxUses ?? 1},
              ${opts.expiresAt ?? null}, ${opts.revokedAt ?? null}, 'admin')
      returning id
    `;
    return { id: rows[0].id, code };
  }

  it("redeems once, extends VIP, records redemption and hashes only storage", async () => {
    const { sql, pg } = await freshDb();
    try {
      await seedProfile(sql, "u1", "u1@example.com", "member", 0);
      await seedProfile(sql, "u2", "u2@example.com", "member", 0);
      const { id, code } = await insertCode(sql, { days: 30, maxUses: 1 });
      // Plaintext code is never stored.
      const stored = await sql<{ code_hash: string }>`select code_hash from vip_codes where id = ${id}`;
      assert.equal(stored[0].code_hash, hashVipCode(code));
      assert.ok(!stored[0].code_hash.includes(code.replace(/-/g, "")));

      const now = new Date("2026-03-01T00:00:00Z");
      const ok = await sql.transaction((tx) => redeemVipCodeTx(tx as unknown as Sql, "u1", code, now));
      assert.equal(ok.ok, true);
      if (ok.ok) assert.equal(ok.vipDays, 30);
      const profile = await sql<{ vip_until: string }>`select vip_until::text as vip_until from profiles where user_id = 'u1'`;
      assert.equal(new Date(profile[0].vip_until).getTime(), now.getTime() + 30 * 86400_000);

      // Second user cannot reuse a single-use code.
      const reuse = await sql.transaction((tx) => redeemVipCodeTx(tx as unknown as Sql, "u2", code, now));
      assert.equal(reuse.ok, false);
      if (!reuse.ok) assert.equal(reuse.error, "โค้ดนี้ใช้ไม่ได้หรือถูกใช้ไปแล้ว");
      const count = await sql<{ n: number }>`select count(*)::int as n from vip_code_redemptions where code_id = ${id}`;
      assert.equal(Number(count[0].n), 1);
    } finally {
      await pg.close();
    }
  });

  it("allows exactly max_uses under concurrent redemptions and blocks same user twice", async () => {
    const { sql, pg } = await freshDb();
    try {
      await seedProfile(sql, "u1", "u1@example.com");
      await seedProfile(sql, "u2", "u2@example.com");
      await seedProfile(sql, "u3", "u3@example.com");
      const { id, code } = await insertCode(sql, { days: 7, maxUses: 1 });
      const now = new Date();
      const results = await Promise.all(
        ["u1", "u2", "u3"].map((userId) =>
          sql.transaction((tx) => redeemVipCodeTx(tx as unknown as Sql, userId, code, now)),
        ),
      );
      assert.equal(results.filter((r) => r.ok).length, 1);
      const row = await sql<{ used_count: number }>`select used_count from vip_codes where id = ${id}`;
      assert.equal(Number(row[0].used_count), 1);
      const red = await sql<{ n: number }>`select count(*)::int as n from vip_code_redemptions where code_id = ${id}`;
      assert.equal(Number(red[0].n), 1);

      // Multi-use code: the same user still cannot redeem it twice.
      const multi = await insertCode(sql, { days: 3, maxUses: 2 });
      const first = await sql.transaction((tx) => redeemVipCodeTx(tx as unknown as Sql, "u1", multi.code, now));
      const second = await sql.transaction((tx) => redeemVipCodeTx(tx as unknown as Sql, "u1", multi.code, now));
      const other = await sql.transaction((tx) => redeemVipCodeTx(tx as unknown as Sql, "u2", multi.code, now));
      assert.equal(first.ok, true);
      assert.equal(second.ok, false);
      assert.equal(other.ok, true);
      const multiRow = await sql<{ used_count: number }>`select used_count from vip_codes where id = ${multi.id}`;
      assert.equal(Number(multiRow[0].used_count), 2);
    } finally {
      await pg.close();
    }
  });

  it("rejects expired, revoked and unknown codes", async () => {
    const { sql, pg } = await freshDb();
    try {
      await seedProfile(sql, "u1", "u1@example.com");
      const now = new Date("2026-06-01T00:00:00Z");
      const expired = await insertCode(sql, { expiresAt: "2026-05-01T00:00:00Z" });
      const revoked = await insertCode(sql, { revokedAt: "2026-05-01T00:00:00Z" });
      for (const code of [expired.code, revoked.code, "ZZZZ-ZZZZ-ZZZZ-ZZZZ-ZZZZ"]) {
        const res = await sql.transaction((tx) => redeemVipCodeTx(tx as unknown as Sql, "u1", code, now));
        assert.equal(res.ok, false);
      }
      const profile = await sql<{ vip_until: string | null }>`select vip_until from profiles where user_id = 'u1'`;
      assert.equal(profile[0].vip_until, null);
    } finally {
      await pg.close();
    }
  });
});
