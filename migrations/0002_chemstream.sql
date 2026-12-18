create table if not exists titles (
  id serial primary key,
  slug text not null unique,
  title text not null,
  year int not null,
  kind text not null,
  region text not null,
  cat text not null,
  genre text not null,
  vip boolean not null default false,
  price int not null default 0,
  audio text not null default '',
  score double precision not null default 0,
  poster text not null default '',
  blurb text not null default '',
  synopsis text not null default '',
  created_at timestamptz not null default now()
);

create table if not exists episodes (
  id serial primary key,
  title_id int not null references titles(id) on delete cascade,
  no int not null,
  dur text not null default '',
  src text not null default '',
  subtitle text not null default '',
  sort int not null default 0,
  unique (title_id, no)
);

create table if not exists slug_redirects (
  old_slug text primary key,
  title_id int not null references titles(id) on delete cascade
);

create table if not exists profiles (
  user_id text primary key,
  display_name text not null default '',
  email text not null default '',
  coins int not null default 50,
  vip_until timestamptz,
  banned boolean not null default false,
  role text not null default 'member',
  created_at timestamptz not null default now()
);

create table if not exists unlocks (
  user_id text not null,
  title_id int not null references titles(id) on delete cascade,
  primary key (user_id, title_id)
);

create table if not exists likes (
  user_id text not null,
  title_id int not null references titles(id) on delete cascade,
  primary key (user_id, title_id)
);

create table if not exists watch_later (
  user_id text not null,
  title_id int not null references titles(id) on delete cascade,
  primary key (user_id, title_id)
);

create table if not exists progress (
  user_id text not null,
  episode_id int not null references episodes(id) on delete cascade,
  seconds int not null default 0,
  done boolean not null default false,
  primary key (user_id, episode_id)
);

create table if not exists comments (
  id serial primary key,
  title_id int not null references titles(id) on delete cascade,
  user_id text not null,
  author text not null,
  body text not null,
  created_at timestamptz not null default now()
);

create table if not exists film_requests (
  id serial primary key,
  user_id text not null,
  author text not null,
  title text not null,
  kind text not null,
  detail text not null default '',
  status text not null default 'รอดำเนินการ',
  created_at timestamptz not null default now()
);

create table if not exists reports (
  id serial primary key,
  user_id text not null,
  author text not null,
  title_id int references titles(id) on delete set null,
  episode_no int,
  movie_title text not null,
  kind text not null,
  note text not null default '',
  status text not null default 'รอตรวจสอบ',
  created_at timestamptz not null default now()
);

create table if not exists site_settings (
  key text primary key,
  value text not null
);

insert into site_settings (key, value) values
  ('ads', E'ซื้อพื้นที่แบนเนอร์ สปอนเซอร์ หรือวางสินค้าได้ที่อีเมลนี้\nads@chemstream.example\nจันทร์–ศุกร์ 09:00–18:00'),
  ('faq', '[{"q":"วิดีโอไม่โหลด","a":"ตรวจลิงก์ตอนนั้นว่าเป็น https หรือ CID ที่ถูกต้อง แล้วให้แอดมินบันทึกใหม่"},{"q":"ภาพกระตุก","a":"ไฟล์ใหญ่ควรใช้ HLS (.m3u8) แทน mp4 ตรง ๆ"},{"q":"ซับไม่ขึ้น","a":"แปลงซับเป็น .vtt แล้วใส่ลิงก์ซับในตอนนั้น"},{"q":"เข้าผ่าน .onion ไม่ได้","a":"ตรวจว่า hidden service ชี้มาที่เว็บนี้ แล้วรีสตาร์ท Tor"}]')
on conflict (key) do nothing;

insert into titles (slug, title, year, kind, region, cat, genre, vip, price, audio, score, poster, blurb, synopsis) values
  ('crash-landing', 'Crash Landing on You', 2019, 'ซีรี่ย์', 'เกาหลี', 'ซีรี่ย์เกาหลี', 'Romance', true, 120, 'พากย์ไทย,ซับไทย', 9.1, '/posters/crash.jpg', 'เจ้าของบริษัทเฮลิคอปเตอร์ตกในเกาหลีเหนือ แล้วพบรักข้ามเส้นพรมแดน', 'ยูน เซ-รี มหาเศรษฐีสาวชาวเกาหลีใต้ประสบอุบัติเหตุเฮลิคอปเตอร์ตกลงเขตแดนเหนือ และได้รี จอง-ฮยอก นายทหารหนุ่มช่วยชีวิตไว้'),
  ('hanuman', 'หนุมานล้างแค้น', 2024, 'หนัง', 'ไทย', 'หนัง', 'Action', false, 0, 'พากย์ไทย,Original', 7.8, '/posters/hanuman.jpg', 'แอ็กชั่นไทยสายเดือด หมัดมวยไทยไม่ยั้ง', 'หนุ่มบ้านนอกเดินทางเข้าเมืองตามหาความจริงเรื่องพ่อ พร้อมมวยไทยล้วน ๆ'),
  ('clinic', 'คลินิกป่วนก๊วนหมอ', 2023, 'ซีรี่ย์', 'จีน', 'ซีรี่ย์จีน', 'Comedy', false, 0, 'ซับไทย,Original', 8.4, '/posters/clinic.jpg', 'หมอเมืองเล็กกับคดีป่วนประจำวัน', 'คลินิกเล็กในต่างจังหวัด หมอหนุ่มอารมณ์ดี พยาบาลจอมวุ่น และผู้ป่วยสารพัดเรื่อง'),
  ('dark-forest', 'Dark Forest', 2025, 'หนัง', 'ฝรั่ง', 'ซีรี่ย์ฝรั่ง', 'Thriller', true, 150, 'พากย์ไทย,อังกฤษ', 8.9, '/posters/forest.jpg', 'นักสืบตามล่าฆาตกรในป่าต้องสาป', 'นักสืบหญิงเดินลึกเข้าป่าดิบเพื่อไล่รอยฆาตกรต่อเนื่อง'),
  ('yaowarat', 'อารมณ์รักย่านเจริญกรุง', 2025, 'ซีรี่ย์', 'ไทย', 'ซีรี่ย์ไทย', 'Romance', false, 0, 'พากย์ไทย', 8.0, '/posters/yaowarat.jpg', 'รักสามเหลี่ยมย่านเจริญกรุง', 'ร้านขนมเก่าแก่ย่านเจริญกรุงกลายเป็นจุดตัดของหนุ่มสาวสามคน'),
  ('wuxia', 'Wuxia Sword Master', 2024, 'หนัง', 'จีน', 'ซีรี่ย์จีน', 'Action', true, 100, 'พากย์ไทย,ซับไทย,Original', 8.7, '/posters/wuxia.jpg', 'ดาบคู่บารมีปลุกตำนานยุทธภพ', 'ยอดกระบี่สุดท้ายแห่งสำนักต้องลุกขึ้นสู้อีกครั้ง'),
  ('seoul-nights', 'Seoul Nights', 2025, 'ซีรี่ย์', 'เกาหลี', 'ซีรี่ย์เกาหลี', 'Drama', false, 0, 'ซับไทย,Original', 8.6, '/posters/seoul.jpg', 'ก๊วนเพื่อนคืนเทศกาลกรุงโซล', 'สี่เพื่อนสนิทใช้ชีวิตยามค่ำในกรุงโซล'),
  ('space-drifter', 'Space Drifter', 2023, 'หนัง', 'ฝรั่ง', 'ซีรี่ย์ฝรั่ง', 'Sci-Fi', false, 0, 'พากย์ไทย,อังกฤษ,Original', 7.5, '/posters/space.jpg', 'นักบินเดี่ยวนอกระบบสุริยะ', 'นักบินสัญญาเช่าเก่าต้องซ่อมยานกลางอวกาศเพียงลำพัง'),
  ('dorakid', 'DoraKid Adventures', 2024, 'การ์ตูน', 'เกาหลี', 'การ์ตูน', 'Kids', false, 0, 'พากย์ไทย,Original', 8.2, '/posters/dora.jpg', 'หุ่นยนต์เพื่อนซี้กับกลุ่มเด็ก', 'หุ่นยนต์จากอนาคตมาช่วยเด็กชายในละแวกบ้าน')
on conflict (slug) do nothing;

insert into episodes (title_id, no, dur, sort)
select ti.id, g.n, t.dur, g.n
from (
  values
    ('crash-landing', 16, '1 ชม. 5 นาที'),
    ('hanuman', 1, '1 ชม. 52 นาที'),
    ('clinic', 24, '38 นาที'),
    ('dark-forest', 1, '2 ชม. 8 นาที'),
    ('yaowarat', 12, '42 นาที'),
    ('wuxia', 1, '1 ชม. 46 นาที'),
    ('seoul-nights', 10, '48 นาที'),
    ('space-drifter', 1, '1 ชม. 58 นาที'),
    ('dorakid', 8, '22 นาที')
) as t(slug, cnt, dur)
join titles ti on ti.slug = t.slug
join generate_series(1, t.cnt) as g(n) on true
where not exists (
  select 1 from episodes e where e.title_id = ti.id and e.no = g.n
);
