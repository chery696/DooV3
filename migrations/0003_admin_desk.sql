alter table titles add column if not exists parent_cat text not null default '';
alter table titles add column if not exists runtime text not null default '';
alter table comments add column if not exists hidden boolean not null default false;

create table if not exists notices (
  id serial primary key,
  user_id text not null,
  body text not null,
  read boolean not null default false,
  created_at timestamptz not null default now()
);

create index if not exists notices_user_idx on notices (user_id, id);

update titles set parent_cat = case kind
  when 'การ์ตูน' then 'การ์ตูน'
  when 'ซีรี่ย์' then 'ซีรี่ย์'
  else 'ดูหนังออนไลน์'
end
where parent_cat = '';

update titles t set runtime = coalesce((
  select e.dur from episodes e where e.title_id = t.id order by e.sort, e.no limit 1
), '')
where runtime = '';
