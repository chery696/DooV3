-- MFA for admin accounts (Better Auth `twoFactor` plugin) and username sign-in
-- (Better Auth `username` plugin).
--
-- camelCase columns MUST stay double-quoted: Better Auth queries by that exact
-- case. Both plugins are optional, guarded with IF NOT EXISTS, so this file is
-- safe on a database that already has them.

-- ── user: TOTP switch + login id ────────────────────────────────────────────
alter table "user" add column if not exists "twoFactorEnabled" boolean default false;
alter table "user" add column if not exists "username" text;
alter table "user" add column if not exists "displayUsername" text;

-- Sign-in looks the username up lower-cased, so the unique rule is on lower().
create unique index if not exists "user_username_lower_idx"
  on "user" (lower("username")) where "username" is not null;

-- ── twoFactor: encrypted TOTP secret + hashed backup codes ─────────────────
create table if not exists "twoFactor" (
  "id" text not null primary key,
  "userId" text not null references "user" ("id") on delete cascade,
  "secret" text not null,
  "backupCodes" text not null,
  "verified" boolean default true,
  "failedVerificationCount" integer default 0,
  "lockedUntil" timestamptz,
  "createdAt" timestamptz default CURRENT_TIMESTAMP not null,
  "updatedAt" timestamptz default CURRENT_TIMESTAMP not null
);

create index if not exists "twoFactor_userId_idx" on "twoFactor" ("userId");
create index if not exists "twoFactor_secret_idx" on "twoFactor" ("secret");
