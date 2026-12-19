-- M2: one rating per member per title, with an optional written review.
create table if not exists title_ratings (
  id bigserial primary key,
  title_id int not null references titles(id) on delete cascade,
  user_id text not null,
  stars int not null check (stars between 1 and 5),
  review text not null default '',
  spoiler boolean not null default false,
  hidden boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, title_id)
);

create index if not exists title_ratings_title_idx on title_ratings (title_id, hidden, created_at desc);
create index if not exists title_ratings_user_idx on title_ratings (user_id);
