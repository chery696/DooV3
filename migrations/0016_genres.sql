-- Genre management: genres are first-class rows with their own slug, order,
-- visibility and SEO copy, and a title can belong to many of them.
-- `titles.genre` stays as the legacy primary label (display + old filters);
-- title_genres is the authoritative many-to-many mapping.
-- Safe to re-run.

create table if not exists genres (
  id serial primary key,
  name text not null,
  slug text not null unique,
  sort_order int not null default 0,
  is_active boolean not null default true,
  seo_title text not null default '',
  seo_description text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists genres_name_key on genres (lower(name));

create table if not exists title_genres (
  title_id int not null references titles(id) on delete cascade,
  genre_id int not null references genres(id) on delete cascade,
  primary key (title_id, genre_id)
);

create index if not exists title_genres_genre_idx on title_genres (genre_id);

-- Seed from the legacy single-genre column so the admin panel starts with the
-- genres already in use, then link every title to its own genre.
insert into genres (name, slug, sort_order)
select src.name, src.slug, 0
from (
  select distinct on (lower(trim(t.genre)))
         trim(t.genre) as name,
         lower(regexp_replace(trim(t.genre), '\s+', '-', 'g')) as slug
  from titles t
  where trim(coalesce(t.genre, '')) <> ''
  order by lower(trim(t.genre)), trim(t.genre)
) src
where not exists (select 1 from genres g where lower(g.name) = lower(src.name))
on conflict (slug) do nothing;

insert into title_genres (title_id, genre_id)
select t.id, g.id
from titles t
join genres g on lower(g.name) = lower(trim(t.genre))
on conflict do nothing;

-- Stable starting order: alphabetical, then whatever was seeded.
update genres set sort_order = ranked.rn
from (select id, row_number() over (order by name) - 1 as rn from genres) ranked
where genres.id = ranked.id and genres.sort_order = 0;
