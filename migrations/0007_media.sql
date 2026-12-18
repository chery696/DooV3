-- Video sources: a link, a file on the router HDD, or a chunked upload.
-- Every statement is guarded so this file is safe on an existing database.

alter table episodes add column if not exists source_type text not null default 'url';
alter table episodes add column if not exists fallback_url text not null default '';
alter table episodes add column if not exists hdd_key text not null default '';
alter table episodes add column if not exists storage_key text not null default '';
alter table episodes add column if not exists mime text not null default '';
alter table episodes add column if not exists size_bytes bigint not null default 0;
-- JSON array of { label, lang, url } subtitle tracks (.vtt).
alter table episodes add column if not exists subtitles text not null default '[]';

create index if not exists episodes_hdd_key_idx on episodes (hdd_key) where hdd_key <> '';
create index if not exists episodes_source_type_idx on episodes (source_type);

-- Playable assets produced by an upload or a HDD scan. The episode row stays
-- the playable source of truth; this table keeps the history.
create table if not exists media_assets (
  id bigserial primary key,
  episode_id int references episodes(id) on delete cascade,
  title_id int references titles(id) on delete cascade,
  source_type text not null default 'upload',
  storage_key text not null default '',
  mime text not null default '',
  bytes bigint not null default 0,
  status text not null default 'ready',
  created_at timestamptz not null default now()
);

create index if not exists media_assets_episode_idx on media_assets (episode_id, id desc);

-- Resumable chunked upload sessions. Bytes live on disk, never in memory.
create table if not exists upload_chunks (
  id text primary key,
  user_id text not null,
  filename text not null,
  mime text not null default '',
  total_bytes bigint not null,
  received_bytes bigint not null default 0,
  episode_id int references episodes(id) on delete cascade,
  target text not null default 'hdd',
  status text not null default 'open',
  error text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists upload_chunks_user_idx on upload_chunks (user_id, created_at desc);
create index if not exists upload_chunks_status_idx on upload_chunks (status, created_at desc);
