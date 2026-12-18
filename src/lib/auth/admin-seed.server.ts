/**
 * Bootstrap the owner's admin account (server-only).
 *
 * Runs once per server start and is idempotent: it creates the account only
 * when it is missing, and always makes sure the profile row is an admin. Both
 * databases work — Postgres in production, the embedded PGLite in the preview —
 * because it goes through `getSql()`, which applies the migrations first.
 *
 * Security rule: a deployed app refuses to create the account with the built-in
 * starter password. `ADMIN_PASSWORD` must be set (at least 10 characters) in the
 * host environment. The starter account exists only in local preview/dev.
 *
 * Credentials, in order of precedence:
 *   ADMIN_LOGIN_ID  login id (default `chery_6969@hotmail.com`)
 *   ADMIN_EMAIL     e-mail for the account (default = login id when it is one)
 *   ADMIN_PASSWORD  password (required on a deployment; starter password locally)
 */
import { randomUUID } from "node:crypto";
import { hashPassword } from "better-auth/crypto";
import { getSql } from "../db";
import { adminSeedLogLine, planAdminSeed } from "./admin-seed-policy";
import { reconcileSingleAdmin } from "./single-admin.server";

export { adminSeedLogLine, planAdminSeed } from "./admin-seed-policy";

function seedPlan() {
  return planAdminSeed(process.env as Record<string, string | undefined>);
}

/** The login id the owner types at sign-in. */
export function adminLoginId(): string {
  return seedPlan().loginId;
}

/** The e-mail behind that login id. */
export function adminEmail(): string {
  return seedPlan().email;
}

/** The bootstrap password, or null when seeding is off. */
export function adminPassword(): string | null {
  const plan = seedPlan();
  return plan.seed ? plan.password : null;
}

/**
 * Create the admin account when it does not exist yet. Returns whether a new
 * account was created, so the caller can log it once.
 */
export async function ensureBootstrapAdmin(): Promise<{ created: boolean }> {
  const plan = seedPlan();
  if (!plan.seed) {
    if (plan.reason !== "auth-off") console.warn(adminSeedLogLine(plan));
    return { created: false };
  }

  const sql = await getSql();

  // Bootstrap runs once. A restart that does not repeat ADMIN_* must not add a
  // second, starter-password admin next to the account already in the database.
  if (plan.starterPassword) {
    const existing = await sql`select user_id from profiles where role = 'admin' limit 1`;
    if (existing.length > 0) {
      await reconcileSingleAdmin(sql, process.env as Record<string, string | undefined>);
      return { created: false };
    }
  }

  const login = plan.loginId;
  const email = plan.email;
  const username = plan.username;
  const userId = randomUUID();
  const hash = await hashPassword(plan.password);

  // One statement for the whole seed, so two requests racing at boot cannot
  // create two accounts: the e-mail/username conflict does nothing, then every
  // later step works from the row that actually exists.
  const created = await sql.transaction(async (tx) => {
    const inserted = await tx<{ id: string }>`
      insert into "user" (
        id, name, email, "emailVerified", username, "displayUsername",
        "twoFactorEnabled", "createdAt", "updatedAt"
      ) values (
        ${userId}, ${login}, ${email}, true, ${username}, ${username}, false, now(), now()
      )
      on conflict do nothing
      returning id
    `;

    const rows = await tx<{ id: string }>`
      select id from "user"
      where email = ${email} or lower(coalesce(username, '')) = ${username}
      limit 1
    `;
    const id = rows[0]?.id;
    if (!id) throw new Error("bootstrap admin row missing after insert");

    // Password only for a credential login that does not have one yet, so a
    // password changed in the app survives the next server start.
    await tx`
      insert into "account" (
        id, "accountId", "providerId", "userId", password, "createdAt", "updatedAt"
      )
      select ${randomUUID()}, ${id}, 'credential', ${id}, ${hash}, now(), now()
      where not exists (
        select 1 from "account" where "userId" = ${id} and "providerId" = 'credential'
      )
    `;

    // Only one admin account may exist: demote any previous admin first.
    await tx`
      update profiles set role = 'member', updated_at = now()
      where role = 'admin' and user_id <> ${id}
    `;
    await tx`
      insert into profiles (user_id, display_name, email, coins, role)
      values (${id}, ${login}, ${email}, 50, 'admin')
      on conflict (user_id) do update set role = 'admin'
    `;

    return inserted.length > 0;
  });

  await reconcileSingleAdmin(sql, process.env as Record<string, string | undefined>);
  if (created && plan.starterPassword) {
    console.warn(
      "[auth] bootstrap admin uses the starter password. Set ADMIN_PASSWORD, then change it in Profile → Account security.",
    );
  }
  return { created };
}

/**
 * Memoized wrapper for the request path: one bootstrap per process, retried on
 * the next request if it failed (e.g. the database was not reachable yet).
 */
let bootPromise: Promise<{ created: boolean }> | null = null;

export function ensureBootstrapAdminOnce(): Promise<{ created: boolean }> {
  bootPromise ??= ensureBootstrapAdmin().catch((error) => {
    bootPromise = null;
    throw error;
  });
  return bootPromise;
}
