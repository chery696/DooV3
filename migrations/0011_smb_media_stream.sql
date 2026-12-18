-- SMB router-HDD media sources + signed streaming metadata.
-- Stores only share-relative paths; credentials stay in encrypted settings.

create table if not exists media_sources (
  id bigserial primary key,
  movie_id int references titles(id) on delete cascade,
  episode_id int references episodes(id) on delete cascade,
  source_type text not null default 'hdd_smb',
  smb_path text not null default '',
  file_name text not null default '',
  file_size bigint not null default 0,
  modified_at timestamptz,
  checksum text not null default '',
  mime text not null default '',
  created_by text not null default '',
  created_at timestamptz not null default now()
);

create index if not exists media_sources_episode_idx on media_sources (episode_id, id desc);
create index if not exists media_sources_movie_idx on media_sources (movie_id);
create unique index if not exists media_sources_episode_path_idx
  on media_sources (episode_id, smb_path) where episode_id is not null and smb_path <> '';

alter table episodes add column if not exists media_source_id bigint references media_sources(id) on delete set null;
create index if not exists episodes_media_source_idx on episodes (media_source_id) where media_source_id is not null;

-- Non-secret SMB connection defaults; password is stored encrypted in
-- site_settings as smb_password_enc and never returned to the browser.
insert into site_settings (key, value) values
  ('smb_root', ''),
  ('smb_port', '445')
on conflict (key) do nothing;
