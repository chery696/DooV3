-- Social share cards: version counter + job state for the OG image pipeline.
-- titles.og_image (the file path) already exists from 0012; this adds the
-- cache-busting version and the status the admin panel polls.
-- Safe to re-run.

alter table titles add column if not exists og_image_version int not null default 0;

-- idle | queued | running | ready | error | skipped
alter table titles add column if not exists og_status text not null default 'idle';
alter table titles add column if not exists og_error text not null default '';
alter table titles add column if not exists og_updated_at timestamptz;

create index if not exists titles_og_status_idx on titles (og_status, id);
