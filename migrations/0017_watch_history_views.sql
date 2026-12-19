-- Watch-history recency and real view counts for the discovery shelves.
-- Safe to re-run on PostgreSQL and PGLite.

-- ── Watch history recency ────────────────────────────────────────────────────
-- `progress` only stored seconds, so "continue watching" had no order. The
-- default backfills existing rows with now(); the next save sets it properly.
alter table progress add column if not exists updated_at timestamptz not null default now();

create index if not exists progress_user_recent_idx
  on progress (user_id, updated_at desc);

-- ── Real view counts ────────────────────────────────────────────────────────
-- `titles.score` is the editorial score and never moves. Trending needs an
-- actual counter, denormalised onto the title so list queries stay one round trip.
alter table titles add column if not exists view_count int not null default 0;

-- One row per viewer per title per day: the unique constraint is what keeps a
-- refresh loop from inflating the counter, and the counter only moves when this
-- insert actually created a row.
create table if not exists title_views (
  id bigserial primary key,
  title_id int not null references titles(id) on delete cascade,
  viewer_key text not null,
  view_day date not null default current_date,
  created_at timestamptz not null default now(),
  unique (title_id, viewer_key, view_day)
);

create index if not exists title_views_title_day_idx on title_views (title_id, view_day);
