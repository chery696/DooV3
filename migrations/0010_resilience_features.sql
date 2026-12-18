-- Single admin, presence tracking, admin chat inbox, VIP redeem codes and
-- privacy retention defaults. Safe to re-run on PostgreSQL and PGLite.

-- ── Single admin account ─────────────────────────────────────────────────────
-- Keep one admin row (oldest) and demote any extras before enforcing the rule
-- at the database level. The server reconciles against ADMIN_EMAIL at boot.
with ranked as (
  select user_id, row_number() over (order by created_at asc, user_id asc) as rn
  from profiles
  where role = 'admin'
)
update profiles p
set role = 'member', updated_at = now()
from ranked r
where p.user_id = r.user_id and r.rn > 1;

create unique index if not exists profiles_single_admin_idx
  on profiles (role) where role = 'admin';

-- ── Presence (members + anonymous visitors) ─────────────────────────────────
create table if not exists presence (
  session_key text primary key,
  user_id text,
  anon_id text,
  display_name text not null default '',
  ip text not null default '',
  user_agent text not null default '',
  path text not null default '',
  first_seen timestamptz not null default now(),
  last_seen timestamptz not null default now()
);

create index if not exists presence_last_seen_idx on presence (last_seen desc);
create index if not exists presence_user_idx on presence (user_id);
create index if not exists presence_anon_idx on presence (anon_id);

-- ── Live chat (guest + member threads, admin replies) ────────────────────────
create table if not exists chat_messages (
  id bigserial primary key,
  thread_key text not null,
  user_id text,
  anon_id text,
  sender text not null check (sender in ('guest', 'user', 'admin')),
  sender_name text not null default '',
  contact text not null default '',
  body text not null,
  read_by_admin boolean not null default false,
  created_at timestamptz not null default now()
);

create index if not exists chat_messages_thread_idx on chat_messages (thread_key, id);
create index if not exists chat_messages_unread_idx on chat_messages (read_by_admin, id) where read_by_admin = false;

-- ── VIP redeem codes (only the hash is stored; plaintext shown once) ─────────
create table if not exists vip_codes (
  id uuid primary key default gen_random_uuid(),
  code_hash text not null unique,
  code_prefix text not null default '',
  vip_days int not null check (vip_days > 0),
  label text not null default '',
  note text not null default '',
  max_uses int not null default 1 check (max_uses > 0),
  used_count int not null default 0 check (used_count >= 0),
  expires_at timestamptz,
  revoked_at timestamptz,
  revoked_by text,
  created_by text not null default '',
  created_at timestamptz not null default now()
);

create index if not exists vip_codes_created_idx on vip_codes (created_at desc);

create table if not exists vip_code_redemptions (
  id bigserial primary key,
  code_id uuid not null references vip_codes(id) on delete cascade,
  user_id text not null,
  vip_until timestamptz not null,
  created_at timestamptz not null default now(),
  unique (code_id, user_id)
);

create index if not exists vip_code_redemptions_user_idx on vip_code_redemptions (user_id, id desc);

-- ── Settings defaults ───────────────────────────────────────────────────────
insert into site_settings (key, value) values
  ('chat_enabled', '1'),
  ('chat_welcome', 'สวัสดีค่ะ สอบถามเรื่อง VIP หรือการใช้งานเว็บได้ที่นี่เลย'),
  ('retention_presence_days', '90')
on conflict (key) do nothing;
