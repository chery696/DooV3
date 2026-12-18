-- Production upgrade: point ledger, VIP membership history, audit trail,
-- rate limiting, media pipeline records, publish workflow and hot-path indexes.
-- Safe to re-run: every statement is guarded.

-- ── Publish workflow + SEO fields ───────────────────────────────────────────
alter table titles add column if not exists status text not null default 'published';
alter table titles add column if not exists backdrop text not null default '';
alter table titles add column if not exists updated_at timestamptz not null default now();

update titles set status = 'published' where status is null or status = '';

alter table episodes add column if not exists updated_at timestamptz not null default now();

alter table profiles add column if not exists updated_at timestamptz not null default now();

-- ── Point transaction ledger (auditable, idempotent) ────────────────────────
create table if not exists point_transactions (
  id bigserial primary key,
  user_id text not null,
  kind text not null,
  delta int not null,
  balance_before int not null,
  balance_after int not null,
  ref text not null default '',
  detail text not null default '',
  actor_id text,
  idempotency_key text unique,
  created_at timestamptz not null default now()
);

create index if not exists point_transactions_user_idx
  on point_transactions (user_id, id desc);
create index if not exists point_transactions_kind_idx
  on point_transactions (kind, created_at desc);

-- ── VIP membership history ──────────────────────────────────────────────────
create table if not exists vip_memberships (
  id bigserial primary key,
  user_id text not null,
  starts_at timestamptz not null default now(),
  ends_at timestamptz not null,
  status text not null default 'active',
  source text not null default 'admin',
  created_by text,
  note text not null default '',
  created_at timestamptz not null default now()
);

create index if not exists vip_memberships_user_idx
  on vip_memberships (user_id, ends_at desc);

-- ── Audit log ───────────────────────────────────────────────────────────────
create table if not exists audit_logs (
  id bigserial primary key,
  actor_id text not null default '',
  actor_label text not null default '',
  action text not null,
  target text not null default '',
  detail text not null default '',
  created_at timestamptz not null default now()
);

create index if not exists audit_logs_created_idx on audit_logs (id desc);

-- ── Fixed-window rate limiting (no Redis required) ──────────────────────────
create table if not exists rate_limits (
  key text not null,
  window_start timestamptz not null,
  hits int not null default 0,
  primary key (key, window_start)
);

create index if not exists rate_limits_window_idx on rate_limits (window_start);

-- ── Upload / processing pipeline records ────────────────────────────────────
create table if not exists upload_jobs (
  id bigserial primary key,
  user_id text not null default '',
  title_id int references titles(id) on delete cascade,
  episode_id int references episodes(id) on delete cascade,
  storage_key text not null default '',
  mime text not null default '',
  bytes bigint not null default 0,
  status text not null default 'pending',
  progress int not null default 0,
  error text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists upload_jobs_status_idx on upload_jobs (status, id desc);

create table if not exists processing_jobs (
  id bigserial primary key,
  upload_job_id bigint references upload_jobs(id) on delete cascade,
  kind text not null default 'hls',
  status text not null default 'pending',
  ladders text not null default '480p,720p,1080p',
  input_key text not null default '',
  output_key text not null default '',
  progress int not null default 0,
  error text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists processing_jobs_status_idx on processing_jobs (status, id desc);

-- ── Announcements ───────────────────────────────────────────────────────────
create table if not exists announcements (
  id serial primary key,
  title text not null,
  body text not null default '',
  active boolean not null default true,
  created_at timestamptz not null default now()
);

-- ── Hot-path indexes ────────────────────────────────────────────────────────
create index if not exists titles_status_idx on titles (status);
create index if not exists titles_browse_idx on titles (kind, cat, genre);
create index if not exists episodes_title_idx on episodes (title_id, sort, no);
create index if not exists comments_title_idx on comments (title_id, id);
create index if not exists comments_user_idx on comments (user_id, created_at desc);
create index if not exists progress_user_idx on progress (user_id);
create index if not exists unlocks_title_idx on unlocks (title_id);
create index if not exists likes_title_idx on likes (title_id);
create index if not exists watch_later_title_idx on watch_later (title_id);
create index if not exists film_requests_status_idx on film_requests (status, id desc);
create index if not exists film_requests_user_idx on film_requests (user_id);
create index if not exists reports_status_idx on reports (status, id desc);
create index if not exists reports_user_idx on reports (user_id);
create index if not exists profiles_role_idx on profiles (role);
create index if not exists notices_unread_idx on notices (user_id) where read = false;

-- ── Database identity: used by backup/restore to refuse cross-database restores
insert into site_settings (key, value)
values ('instance_id', replace(gen_random_uuid()::text, '-', ''))
on conflict (key) do nothing;
