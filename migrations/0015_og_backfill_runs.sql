-- Backfill history. The queue itself lives in memory, so without this table an
-- admin who restarts the server loses every trace of how far the run got.
-- Safe to re-run.

create table if not exists og_backfill_runs (
  id bigserial primary key,
  actor_id text not null default '',
  actor_label text not null default '',
  -- running | finished | cancelled | aborted
  status text not null default 'running',
  total int not null default 0,
  done int not null default 0,
  failed int not null default 0,
  skipped int not null default 0,
  started_at timestamptz not null default now(),
  finished_at timestamptz
);

create index if not exists og_backfill_runs_started_idx on og_backfill_runs (started_at desc);
