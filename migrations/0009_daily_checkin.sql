-- Daily check-in points system.
-- One row per member per day (unique user_id + checkin_date), so points can
-- never be granted twice on the same day even under concurrent requests.
-- Safe to re-run on PostgreSQL and PGLite.

create table if not exists daily_checkins (
  id bigserial primary key,
  user_id text not null,
  checkin_date date not null,
  streak int not null default 1,
  points int not null default 0,
  created_at timestamptz not null default now(),
  unique (user_id, checkin_date)
);

create index if not exists daily_checkins_user_idx
  on daily_checkins (user_id, checkin_date desc);

-- Admin-editable check-in settings (site_settings key/value).
insert into site_settings (key, value) values
  ('checkin_points', '5'),
  ('checkin_streak_bonus', '1'),
  ('checkin_streak_bonus_cap', '6')
on conflict (key) do nothing;
