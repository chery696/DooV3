-- Admin episode & per-episode file management.
-- Extends the existing `episodes` table (title_id -> titles ON DELETE CASCADE,
-- unique (title_id, no)) with per-episode title, minutes, VIP/publish flags.
-- Safe to re-run on PostgreSQL and PGLite.

alter table episodes add column if not exists title text not null default '';
alter table episodes add column if not exists duration_minutes int;
alter table episodes add column if not exists is_vip boolean not null default false;
alter table episodes add column if not exists is_published boolean not null default true;

-- Keep ordering stable for rows created before `sort` was maintained.
update episodes set sort = no where sort = 0 or sort is null;

-- Existing/imported episodes get a default title when none was set.
update episodes set title = 'ตอนที่ ' || no where title = '';

-- Titles that have no episode row at all still play as episode 1.
insert into episodes (title_id, no, title, dur, sort, is_published)
select t.id, 1, 'ตอนที่ 1', coalesce(t.runtime, ''), 1, true
from titles t
where not exists (select 1 from episodes e where e.title_id = t.id)
on conflict (title_id, no) do nothing;

create index if not exists episodes_title_published_idx on episodes (title_id, is_published, no);
