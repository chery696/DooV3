-- Admin-managed featured carousel for the home page.
-- Rows point at a real title (FK) and only override display text; the title's
-- own data is joined at read time so nothing is copied or goes stale.
-- Safe to re-run.

create table if not exists featured_items (
  id serial primary key,
  media_type text not null default 'title',
  media_id int not null references titles(id) on delete cascade,
  position int not null default 0,
  is_active boolean not null default true,
  custom_title text,
  custom_description text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (media_type, media_id)
);

create index if not exists featured_items_order_idx
  on featured_items (position, id);

create index if not exists featured_items_active_idx
  on featured_items (is_active, position);
