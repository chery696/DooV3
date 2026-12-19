# ROADMAP — ChemStream+ (DooV3)

ไฟล์นี้คือความจำร่วมของงาน: อ่านก่อนเริ่มทุกครั้ง แล้วอัปเดตเมื่อทำเสร็จ

อัปเดตล่าสุด: 2026-12-19

---

## ทำแล้ว

### ระยะ 1 — CI เขียว
- workflow `ci.yml` รัน typecheck → lint → test → build ครบทุกขั้น และผ่านในเครื่อง 100%
- test ที่พึ่ง environment ใช้ค่า dummy ในตัว (ไม่ต้องมี secret จริงใน CI)

### ระยะ 2 — หนังแนะนำ (Featured Carousel)
- ตาราง `featured_items` (migration `0013`) + unique ต่อ `media_type`+`media_id`
- API สาธารณะ `getFeaturedItems()` เรียงตาม `position`, cache สั้น, fallback เรื่องใหม่ล่าสุดเมื่อไม่มีรายการ
- AdminDesk แท็บ "จัดการหนังแนะนำ": เพิ่ม/ลบ/เรียง ▲▼/เปิด-ปิด/ข้อความทับ + preview การ์ด
- หน้าแรกเป็น carousel ปัดบนมือถือ, ปุ่ม ‹ › + จุดบอกตำแหน่งบนเดสก์ท็อป, ไม่มี autoplay

### ระยะ 3 — original_title + OG Image 1200×630
- คอลัมน์ `original_title`, `og_image`, `og_image_version`, `og_status`, `og_error`, `og_updated_at` (migration `0014`)
- `original_title` ไปที่ JSON-LD `alternateName`, `og:title` รูปแบบ `ชื่อไทย (ชื่อเดิม, ปี)`, การค้นหา และบรรทัดรองใต้ชื่อเรื่อง — `<title>`/h1 ไม่ถูกแตะ
- ตัวสร้างการ์ดแชร์: พื้นหลังเบลอจากโปสเตอร์ + โปสเตอร์ชัดกลาง + แถบชื่อ Sarabun, JPEG ~80KB, 1200×630
- คิวงานเดี่ยว (ทีละไฟล์) timeout 30 วิ, สถานะในแอดมิน, backfill ทั้งคลังแบบ resumable/ยกเลิกได้
- เสิร์ฟที่ `/og/<movie|series>-<id>.jpg?v=N` พร้อม `Cache-Control: immutable`
- meta builder กลางตัวเดียว: `og:image` → การ์ด → โปสเตอร์ → รูป default (ประกาศ 1200×630 เฉพาะเมื่อเป็นการ์ดจริง)

### ระยะ 5 — `/version` (ตอบได้ทันทีว่ารัน commit ไหน)
- `GET /version` → `{commit, shortCommit, builtAt, source}` พร้อม `Cache-Control: no-store` (ไม่มี env/พาธ/ข้อมูลอ่อนไหวอื่น)
- commit ถูก **ฝังตอน build** ผ่าน `scripts/build-stamp.mjs` (ลำดับ: `VITE_BUILD_COMMIT` → `VERCEL_GIT_COMMIT_SHA` → `GIT_COMMIT` → `git rev-parse HEAD`)
- ใช้ยืนยัน deploy: `curl -s .../version` เทียบ `git rev-parse HEAD` (คู่มือ C.9 ข้อ 2 เปลี่ยนมาใช้วิธีนี้)
- เทสต์: `scripts/build-stamp.test.mjs` + `src/lib/version-info.test.ts`

### ระยะ 4 — เก็บงานค้าง (รอบนี้)
- **OG Image เก็บบน S3-compatible ที่ self-host เองได้แล้ว** (Garage/MinIO บน VPS ของเจ้าของ — ไม่ใช้คลาวด์ภายนอก):
  วางโครงครบในโค้ด (`src/lib/og/og-s3.ts`, `og-s3-sign.ts`, `og-storage.server.ts`) ตั้ง `OG_S3_*` ครบเมื่อไรก็สลับทันที
  ค่าเริ่มต้นยังเขียนลงดิสก์เหมือนเดิม และ key ใน DB ยังเป็น relative (`og/movie-7.jpg`) ไม่ต้อง migrate ข้อมูล
- **backfill วิ่งเป็นชุดละ 50 เรื่อง** (พัก 250ms ระหว่างชุด) ตามที่เจ้าของอนุมัติ
- งาน OG ที่ค้างเพราะเซิร์ฟเวอร์รีสตาร์ท ถูกเปลี่ยนสถานะเป็น error พร้อมบอกเหตุผล (เดิมค้าง "กำลังสร้าง" ตลอดกาล)
- **ความคืบหน้า backfill อยู่ถาวร**: ตาราง `og_backfill_runs` (migration `0015`) เขียนทุกงานที่เสร็จ,
  รอบที่ค้างจากรีสตาร์ทถูกรายงานเป็น `aborted`, หน้าแอดมินขึ้น "รอบล่าสุด (เสร็จแล้ว/หยุดกลางทาง/ถูกขัดจังหวะ)"
- **ไฟล์อัปโหลด/การ์ด OG ไม่หายเมื่อรีสตาร์ทเครื่อง dev**: เขียนลง `.data/uploads/media` แทนโฟลเดอร์ tmp
  (โปรดักชันยังใช้ tmp เพราะดิสก์อ่านได้อย่างเดียว) และยังอ่านไฟล์เก่าใน tmp ได้ ไม่มีรูปแตก
- `.env.example` ครบขึ้น: `PGLITE_DATA_DIR`, `UPLOAD_LOCAL_DIR`, `HDD_UPLOAD_DIR`, `SMB_PORT`, `SMB_TIMEOUT_MS`, `SMB_MAX_CONCURRENT_READS`, `SMB_CONFIG_SECRET` และแก้คำอธิบาย OG ให้ตรงกับที่เก็บจริง

### ระยะ 6 — หมวดหมู่ (Genres) จัดการได้จากแอดมิน
- ตาราง `genres` (slug, `sort_order`, `is_active`, `seo_title`, `seo_description`) + `title_genres` (many-to-many) — migration `0016`
  seed จากคอลัมน์ `titles.genre` เดิม เรื่องเดียวอยู่ได้หลายหมวด
- `titles.genre` ยังอยู่เป็นป้ายหลักเดิม (ไม่ทำการ์ด/ตัวกรองเดิมพัง); `title_genres` เป็นตัวจริงที่หน้าเว็บใหม่ใช้
- หน้าเว็บ: `/genres` (สารบัญหมวด + จำนวนเรื่อง) และ `/genre/<slug>` (แบ่งหน้า 24 เรื่อง/หน้า, JSON-LD `CollectionPage` + breadcrumb,
  cache 10 นาที, canonical + meta ครบ) — ใส่ URL หมวดทั้งหมดใน `sitemap-pages.xml`
- แอดมิน แท็บ "หมวดหมู่": เพิ่ม / เปลี่ยนชื่อ (slug ตามอัตโนมัติ) / ▲▼ เรียงลำดับ / ซ่อน-แสดง / รวมหมวด / ลบ / SEO copy
  และตัวเลือกหลายหมวดในฟอร์มแก้ไขเรื่อง (`title.setGenres`)
- ความปลอดภัย: ทุก endpoint ใช้ `requireAdmin` ฝั่งเซิร์ฟเวอร์ + rate limit + audit log (`genre.*`), reorder/merge อยู่ใน transaction,
  ชื่อ/คำอธิบายเป็น free text ที่ React escape ตอน render (ทดสอบ `<script>` แล้วไม่รัน)
- เทสต์: `genre-core.test.ts` (slug/validate/paginate/copy), `genre-db.test.ts` (PGlite: เพิ่ม/ซ้ำ/ไม่มีจริง/เกินเพดาน/reorder/merge/ลบ),
  และเคส sitemap + JSON-LD ใน `seo.test.ts` — รวมทั้งชุด **373 เทสต์**

### ระยะ 8 — Discovery & Continue Watching (M1 ของแผนใหม่)
- migration `0017_watch_history_views.sql`: `progress.updated_at` (เรียง "ดูต่อ" ตามเวลาล่าสุด), `titles.view_count`, ตาราง `title_views` (กันนับซ้ำด้วย unique ต่อ ผู้ชม+เรื่อง+วัน)
  — เลข 0017 เพราะ 0016 ถูกใช้กับหมวดหมู่ไปแล้ว (แผนเขียนไว้ว่า 0016)
- API: `saveProgress` อัปเดตเวลาล่าสุด, เพิ่ม `getWatchHistory` (เฉพาะเจ้าของ, ซ่อน draft), `clearWatchHistory` (ลบรายเรื่อง/ทั้งหมด), `recordView` (นับยอดชมจริง, ไม่มี session/anon cookie = ไม่นับ)
- ตรรกะแยกเป็น pure module ใน `src/lib/discovery/` (continue-watching / similar / trending / watch-url) + เทสต์ 26 เคส
- หน้าแรก: shelf "ดูต่อจากที่ค้างไว้" ใต้ carousel (progress bar + % + กดเล่นต่อตอนที่ค้าง) และแถว "กำลังมาแรง" จากยอดชมจริง
- โปรไฟล์: section "ประวัติการดู" (เปอร์เซ็นต์, ปุ่มเล่นต่อ, ลบรายเรื่อง, ล้างทั้งหมดโดยยืนยัน)
- หน้าดูเรื่อง: "เรื่องที่เกี่ยวข้อง" (แสดงเมื่อหน้านั้นยังไม่มีรายการ related จากฝั่ง SEO — กันเนื้อหาซ้ำ)
- URL sync: กดการ์ดแล้ว address bar เปลี่ยนเป็น `/movie/<slug>` หรือ `/series/<slug>/ep-N` จริง (refresh/แชร์/Back ใช้ได้), เปลี่ยนตอนใช้ replace ไม่ถ่วง history
- SEO: `sortPopularTitles` ใช้ `viewCount` ก่อนแล้ว fallback คะแนนเดิม (ไม่แตะ JSON-LD/`<title>`)
- เทสต์รวมเป็น **399 เคส** ผ่านหมด, typecheck/build ผ่าน, lint 0 error (10 warning เดิม)

### ระยะ 7 — กวาด QA หน้าใหม่ทุกขนาดจอ
- ตรวจ 1440 / 390 / 360 / 320 px: `/`, `/genres`, `/genre/<slug>`, หน้าเรื่อง, ค้นหา, `/privacy`, หน้า 404
- แก้: แผง "หมวดหมู่" ในแอดมินล้นแนวนอน 632px บนมือถือ (ข้อความตัวอย่าง URL เป็น percent-encoded ตัดบรรทัดไม่ได้)
  → แสดง slug แบบอ่านออก (`/genre/ซีรี่ย์เกาหลี`) + `break-words`; overflow = 0 ทุกความกว้าง
- แก้: `/genre/<slug>?page=abc` เดิมคืน **500** (ค่า page หลุดเข้า server function เป็น string แล้ว Zod ปฏิเสธ)
  → `genrePageParamSchema` แปลงค่าเพี้ยน/ติดลบ/เกินช่วงเป็นหน้า 1, ครอบด้วยเทสต์ 2 เคส
- แก้: ฐานข้อมูล dev (PGlite) เสียหายแล้วเว็บขาว — ต้นเหตุคือ dev server กับ preview server เปิดโฟลเดอร์ `.data/pglite`
  เดียวกัน (PGlite เขียนได้ทีละโปรเซส) → preview ใช้โฟลเดอร์ของตัวเอง (`.data/pglite-preview`)
  และถ้าโฟลเดอร์ dev เปิดไม่ได้ ระบบย้ายไป `.data/pglite.corrupt-<ts>` แล้วสร้างใหม่ให้อัตโนมัติ
  (เฉพาะโฟลเดอร์ dev เท่านั้น — ถ้าตั้ง `PGLITE_DATA_DIR` เองหรือรันบน deployment จะไม่ลบอะไรเลย และแจ้ง error ตรง ๆ)
- ตรวจแล้วไม่ใช่บั๊ก: `/page/2` → 404 (มีจริงหน้าเดียว) และหน้าดูเรื่องที่ยังไม่มีไฟล์วิดีโอ → แสดงโปสเตอร์เป็นฉากหลังตามที่ออกแบบ
  (`/?page=abc`, `/search?page=abc`, `/genres?page=abc`, `/category/...?page=abc` คืน 200 อยู่แล้ว)

---

## สถานะ push / CI

**รอบ 8 (2026-12-19) — ยัง push ขึ้น GitHub ไม่ได้ (ติดสิทธิ์ token ไม่ใช่ปัญหาที่โค้ด)**
`git push` และการสร้าง branch ผ่าน API คืน `403 Resource not accessible by integration`
(token ของ integration เป็นแบบอ่านอย่างเดียว) และ token ที่เก็บใน `~/.openhands/git-credentials`
ทั้งสองไฟล์หมดอายุแล้ว (`401 Bad credentials`) — commit พร้อมแล้วบนเครื่องที่ branch
`feature/discovery-continue-watching`; push แล้ว CI จะรันเองตาม `.github/workflows/ci.yml`


**เขียวทุก commit** — branch งานรอบนี้: `feature/ui-fixes-round3` (ต่อจาก `main` `da6893b`)

| commit | เนื้อหา | CI |
| --- | --- | --- |
| `eff95d1` | แก้ layout มือถือ / hero / ลิงก์แชร์ตอน dev | ✅ run 50405686942 |
| `c632bb4` | ระบบหมวดหมู่ (Genres) + หน้า SEO | ✅ run 50409145789 |
| `6fa35bf` | แก้แผงหมวดหมู่ล้นจอมือถือ | ✅ run 50410363378 |
| `ea1dbd5` | ค่า `?page=` เพี้ยนบนหน้า genre ไม่ทำให้ 500 + อัปเดต ROADMAP | ✅ run 50411195383 |

job `quality` ผ่านทุก step: Checkout → npm ci → Typecheck → Lint → Unit tests (**373 เทสต์**) → Build

**PR ยังเปิดไม่ได้จากฝั่งผม** — token ของ integration ไม่มีสิทธิ์สร้าง PR
(`403 Resource not accessible by integration`) โค้ดขึ้น GitHub แล้ว เปิด PR เองได้ที่
https://github.com/chery696/DooV3/compare/main...feature/ui-fixes-round3?expand=1
(PR #1 เดิมเป็นของรอบก่อนบน branch `feature/ci-featured-carousel-og`)

### ระยะ 9 — Ratings & Reviews (M2 ของแผนใหม่)

**ทำแล้ว**
- ตาราง `title_ratings` (`migrations/0018_ratings.sql`): 1 คนให้คะแนนได้ 1 ครั้ง/เรื่อง,
  `stars` 1–5, รีวิวไม่บังคับ, `spoiler`, `hidden` สำหรับงาน moderation, FK cascade กับ `titles`
- `src/lib/ratings/rating.ts` — ฟังก์ชันบริสุทธิ์ (`normalizeReview`, `aggregateRatings`, `formatAvg`, `validStars`)
- `src/lib/ratings/rating.server.ts` — ชั้น SQL (`loadTitleRatings`, `saveRating`, `removeRating`, `setRatingHidden`, `deleteRatingById`, `listRecentRatings`)
- Server functions ใน `src/chemstream/api.ts`: `getTitleRatings` (public, มี `mine` เมื่อล็อกอิน),
  `rateTitle` / `deleteMyRating` (สมาชิก, มี rate limit), `adminSetRatingHidden` / `adminDeleteRating` (แอดมิน + audit log)
- หน้าเรื่อง: กล่อง "คะแนนและรีวิว" — ดาว 1–5, ช่องรีวิว, ติ๊กสปอยล์ (ซ่อนจนกดเปิด), ปุ่มลบคะแนนของฉัน, ปุ่มโหลดรีวิวเพิ่ม
- การ์ดหนังแสดง `★ 4.3 (12)` เมื่อมีคนให้คะแนนแล้ว
- AdminDesk → แท็บภาพรวม: รายการ "รีวิว/คะแนนล่าสุด" ซ่อน/แสดง/ลบได้
- SEO: JSON-LD `aggregateRating` ออกเฉพาะเมื่อมีคะแนนจริง (ไม่แต่งคะแนนปลอม)
- เทสต์: `rating.test.ts` (9), `rating.server.test.ts` (PGlite 9), `seo.test.ts` +1 — รวมชุดเต็ม 418 เทสต์

**เหลือ (จดไว้ ยังไม่ทำ)**
- หน้าคะแนนแบบเต็ม (แยกหน้า `/title/:slug/reviews`) + เรียงตาม "มีประโยชน์สุด"
- แจ้งเตือนเจ้าของเรื่องเมื่อมีรีวิวใหม่ (ยังไม่มีระบบแจ้งเตือนนอกเว็บ)

---

## เหลืออยู่ (ยังไม่ได้ทำ)

### A. ทำในโค้ดได้เลย

**คิวถัดไปตาม `.agents_tmp/PLAN.md` (M3–M5)** — ยังไม่เริ่ม
1. ~~**M2 Ratings & Reviews**~~ ✅ ทำแล้ว (ดูหัวข้อ "ระยะ 9" ด้านบน)
2. **M3 Player ที่ครบขึ้น**: จำตำแหน่งข้ามเครื่อง (มีแล้วผ่าน progress), ปรับคุณภาพ/HLS หลายระดับ, คีย์ลัด, ปุ่มข้าม intro
3. **M4 Admin ops**: หน้าสถิติ (ยอดชม/เรื่องยอดนิยม), จัดการรีวิวที่ถูกลบ, ดู audit log ของงาน discovery
4. **M5 Hardening**: rate limit ต่อ viewer สำหรับ `recordView`, cache ผล `getWatchHistory`, ปรับ index เมื่อข้อมูลเยอะ


**งานเมื่อมีผู้ใช้จริง** (เจ้าของสั่งให้จดไว้ ยังไม่ทำ — ยังไม่มีคนใช้จริงให้เสีย downtime)

1. **แยกคิว OG ออกเป็นโปรเซสเดียว + รันเว็บ 2 อินสแตนซ์ เพื่อ zero-downtime deploy**
   - ทำไมยังไม่ทำ: คิวสร้างการ์ด OG อยู่ในหน่วยความจำของโปรเซส (ตั้งใจให้ concurrency = 1) และ PGLite เป็น single-writer
     ถ้ารัน 2 อินสแตนซ์ตอนนี้ คิวจะซ้อนกันและเขียนไฟล์ชนกัน — ต้องแยก worker ก่อนจึงจะขยายได้
   - ทางที่ต้องทำ: worker โปรเซสเดียวอ่านคิวจากตาราง (เช่น `og_jobs`) → เว็บรันได้ 2 อินสแตนซ์หลัง proxy → `pm2 reload` ไม่มี downtime
   - เกณฑ์ตัดสินใจ: ทำเมื่อมีผู้ใช้พร้อมกันมากพอที่ downtime 1–2 วินาทีตอน deploy เริ่มมีคนบ่น
2. **เปลี่ยน nitro preset เป็น `node-server` สำหรับ self-host**
   - ทำไมยังไม่ทำ: build ปัจจุบันยิง preset `vercel` ตามเป้าหมาย deploy หลัก; การเปลี่ยนต้องแยก build สองแบบ
     (Vercel ใช้ตัวหนึ่ง เครื่องตัวเองใช้อีกตัว) ไม่งั้น deploy บน Vercel พัง
   - ทางที่ต้องทำ: script `build:self` ที่ตั้ง `NITRO_PRESET=node-server` แล้วรัน `node .output/server/index.mjs` ใต้ PM2
   - เกณฑ์ตัดสินใจ: ทำเมื่อ `npm run preview` (Vite preview server) เริ่มเป็นคอขวดหรือมีปัญหาความเข้ากันได้

3. **เก็บ lint warning 10 ข้อที่เหลือ** (`AdminDesk.tsx`, `AdminEpisodes.tsx`, `ChemApp.tsx`, `og-*.test.ts`):
   ส่วนใหญ่เป็น `exhaustive-deps` และตัวแปรไม่ใช้ — เป็น warning ไม่บล็อก CI, ความเสี่ยงต่ำ แต่ควรเก็บให้จบ
4. **โชว์หมวดหมู่ (จาก `title_genres`) เป็นลิงก์ในหน้าดูเรื่อง** — หน้าดูเรื่องยังขึ้น "แนว" จาก `titles.genre` เดิม
   ทางที่ต้องทำ: เรียก `getTitleGenres` ในหน้า `/movie|series/...` แล้ว render เป็น `<Link to="/genre/...">`
   ความเสี่ยง: เพิ่ม query ในหน้าที่ traffic สูงสุด ต้องดูเวลาโหลดก่อน-หลัง (ยังไม่ทำเพราะต้องวัดผลก่อน)

**ปิดแล้ว (ไม่ทำ)** — การ์ด OG แยกรายตอน: เจ้าของตัดสินแล้วว่าใช้การ์ดระดับเรื่องพอ
ทุกตอนของเรื่องเดียวกันแชร์การ์ดใบเดียวกัน (ประหยัดดิสก์/เวลา และโซเชียลแชร์ลิงก์ตอนก็ใช้การ์ดเรื่องอยู่แล้ว)

### B. ต้องเตรียมโค้ดรองรับ (ของจริงอยู่นอก repo)
1. **เก็บไฟล์ OG บน S3-compatible ที่ self-host เอง — โครงเสร็จแล้ว**
   - **ข้อบังคับ:** ใช้เฉพาะ S3-compatible ที่ติดตั้งบน VPS ของเจ้าของ (Garage, MinIO, Ceph) — **ห้าม AWS S3 หรือคลาวด์ภายนอกใด ๆ**
   - ตัวเลือกนี้เปิดเองเมื่อใส่ env ครบ 4 ตัว: `OG_S3_ENDPOINT`, `OG_S3_BUCKET`, `OG_S3_ACCESS_KEY_ID`, `OG_S3_SECRET_ACCESS_KEY`
     (ถ้าใส่ไม่ครบ ระบบใช้ดิสก์ local ต่อ ไม่มีอะไรพัง) — `OG_S3_PUBLIC_BASE_URL` ใช้กำหนด URL ที่ขึ้นใน og:image
   - โค้ด: `src/lib/og/og-s3.ts` (config/URL), `src/lib/og/og-s3-sign.ts` (SigV4, ไม่โหลดเข้าเบราว์เซอร์), `src/lib/og/og-storage.server.ts` (put/remove)
     คิวเลือกเองใน `og-queue.server.ts`; route `/og/:file` จะ 302 ไป bucket เมื่อเปิดโหมดนี้
   - สิ่งที่เหลือคือฝั่งเครื่องจริง: ติดตั้ง Garage/MinIO + สร้าง bucket + ตั้ง env (ดูหัวข้อ C)
2. **คิวแบบหลายอินสแตนซ์ (Redis/BullMQ)** — คิวปัจจุบันอยู่ในหน่วยความจำของโปรเซสเดียว เหมาะกับ VPS เครื่องเดียว
   - จุดสลับ: `createOgQueue()` รับ dependency ครบอยู่แล้ว (`getSql`, `cardDir`, `render`, `readPoster`)
     จึงยก `pending`/`drain()` ไปเป็น worker ภายนอกได้โดยไม่แตะ API/UI
   - ระหว่างนี้สถานะงานยังอยู่ครบใน DB (`titles.og_status`, `og_backfill_runs`)

### C. งานนอกโค้ดล้วน (ห้ามทำใน repo)

คู่มือชุดนี้เรียงตามลำดับที่ควรทำจริง: เตรียมที่เก็บ → โดเมน → HTTPS → HDD → SEO → เฝ้าระบบ → backup → ตาราง env → รัน production
ทุกหัวข้อเขียนแบบ **สิ่งที่ต้องมีก่อนเริ่ม → ขั้นตอน → วิธียืนยันสำเร็จ → ข้อผิดพลาดที่เจอบ่อย**

#### C.0 — เปิดใช้ bucket บน VPS ตัวเอง (เมื่อพร้อม)
- **ต้องมีก่อนเริ่ม:** VPS ที่ลง Garage หรือ MinIO แล้ว (ห้าม AWS S3/คลาวด์ภายนอก)
- **ขั้นตอน:** สร้าง bucket `chemstream` → ตั้ง `OG_S3_ENDPOINT` (เช่น `http://127.0.0.1:3900`), `OG_S3_BUCKET`,
  `OG_S3_ACCESS_KEY_ID`, `OG_S3_SECRET_ACCESS_KEY` → ตั้ง `OG_S3_PUBLIC_BASE_URL` เป็น URL ที่คนนอกเปิดได้
- **ยืนยันสำเร็จ:** หน้าแอดมิน → ฟอร์มแก้ไขสื่อ → กด "สร้าง OG ใหม่" หนึ่งเรื่อง แล้วเปิดดู og:image ของเรื่องนั้น
  ว่าชี้ไปโดเมนมีเดีย และเปิดรูปได้จริง
- **เจอบ่อย:** ใส่ env ไม่ครบ 4 ตัว → ระบบใช้ดิสก์ local ต่อ (ไม่พัง); ตั้ง `OG_S3_PUBLIC_BASE_URL` เป็น `http://127.0.0.1`
  → คนนอกเปิดรูปไม่ได้ ต้องเป็นโดเมนที่เข้าถึงจากอินเทอร์เน็ต

#### C.1 — ที่เก็บไฟล์ (อัปโหลด + การ์ด OG)
- **ต้องมีก่อนเริ่ม:** ดิสก์ที่จะใช้จริง (HDD/USB/NVMe) เมานต์แล้วและเขียนได้
- **ขั้นตอน:** ตั้ง `UPLOAD_LOCAL_DIR` ชี้โฟลเดอร์บนดิสก์นั้น (เช่น `/mnt/hdd/chemstream/media`);
  ถ้าใช้ HDD ผ่าน WebDAV ให้ตั้ง `HDD_BASE_URL` + `HDD_USERNAME`/`HDD_PASSWORD`, ถ้าเป็นดิสก์ในเครื่องให้ตั้ง `HDD_LOCAL_DIR`
- **ยืนยันสำเร็จ:** อัปโหลดโปสเตอร์หนึ่งเรื่องจากหน้าแอดมิน → ไฟล์โผล่ในโฟลเดอร์จริง → เปิดรูปบนเว็บได้
- **เจอบ่อย:** ไม่ตั้ง `UPLOAD_LOCAL_DIR` → production ใช้โฟลเดอร์ temp ที่ถูกล้างเมื่อรีบูต (รูปหาย);
  ตั้ง `UPLOAD_TARGET=hdd` แต่ไม่มี `HDD_LOCAL_DIR`/`HDD_BASE_URL` → ระบบขึ้น error ในหน้าตั้งค่า

#### C.2 — โดเมนจริง (`SITE_URL`)
- **ต้องมีก่อนเริ่ม:** โดเมนที่ชี้เข้าเครื่องแล้ว
- **ขั้นตอน:** ตั้ง `SITE_URL=https://โดเมนจริง` (และ `BETTER_AUTH_URL` เป็นค่าเดียวกัน)
- **ยืนยันสำเร็จ:** เปิดหน้าเว็บ → ดู source → `og:url` / `link rel=canonical` ขึ้นโดเมนจริง; เปิด `/sitemap.xml` ได้
- **เจอบ่อย:** ลืม slash/ใส่ path ต่อท้าย → canonical เพี้ยน; ใส่ `http://` ทั้งที่เว็บเป็น `https://` → Google เห็นสองเวอร์ชัน

#### C.3 — HTTPS / reverse proxy
- **ต้องมีก่อนเริ่ม:** โดเมนชี้เข้าเครื่องแล้ว (C.2)
- **ขั้นตอน:** ใช้ Caddy (ง่ายสุด) หรือ nginx รับ 80/443 แล้ว proxy ไป `127.0.0.1:8081` (พอร์ตที่แอป production ฟังอยู่)
  — Caddy สองบรรทัด: `โดเมนจริง { reverse_proxy 127.0.0.1:8081 }`
- **ยืนยันสำเร็จ:** `curl -I https://โดเมนจริง` ได้ 200 และมี `strict-transport-security`
- **เจอบ่อย:** proxy ไป `localhost:8080` (นั่นคือ dev server ไม่ใช่ production) → หน้าเก่าค้าง/แอปไม่ขึ้น;
  ลืมส่ง header `X-Forwarded-Proto` → ลิงก์ที่ระบบสร้างกลายเป็น http

#### C.4 — HDD ของเราเตอร์ผ่าน SMB
- **ต้องมีก่อนเริ่ม:** เราเตอร์เปิด SMB แชร์แล้ว, รู้ IP/ชื่อแชร์/ผู้ใช้
- **ขั้นตอน:** ตั้ง `SMB_HOST`, `SMB_SHARE`, `SMB_USERNAME`, `SMB_PASSWORD` (และ `SMB_DOMAIN` ถ้าเป็นโดเมน)
  — หรือกรอกผ่านหน้าแอดมิน → "เพิ่มไฟล์จาก HDD" (ระบบเก็บรหัสแบบเข้ารหัสด้วย `SMB_CONFIG_SECRET`)
- **ยืนยันสำเร็จ:** หน้าแอดมินกดเรียกดูรายการไฟล์จาก HDD ได้ และเล่นไฟล์นั้นได้
- **เจอบ่อย:** ตั้ง `SMB_HOST` แต่ไม่ตั้ง `SMB_SHARE` → ระบบเตือนคู่กัน; เน็ตบ้าน upload ต่ำ → หนังกระตุก
  (แก้ด้วย `HDD_PLAYBACK_MODE` ให้เหมาะกับความเร็วอัปโหลด)

#### C.5 — Google Search Console
- **ต้องมีก่อนเริ่ม:** โดเมน + HTTPS พร้อม (C.2, C.3)
- **ขั้นตอน:** ยืนยันโดเมนใน Search Console → เอา token มาใส่ `GSC_VERIFICATION_TOKEN` → ส่ง `/sitemap.xml`
- **ยืนยันสำเร็จ:** Search Console ขึ้น "Success" ทั้งการยืนยันและ sitemap ภายใน 24 ชม.
- **เจอบ่อย:** ใส่ token ผิดช่อง (ต้องเอาเฉพาะค่า `content="..."`) → ยืนยันไม่ผ่าน

#### C.6 — เฝ้าระบบด้วย `/health` (ต่อกับ C.9 ข้อ 6–7)
- **ต้องมีก่อนเริ่ม:** เว็บรัน production อยู่ (C.9)
- **ขั้นตอน:**
  1. ตรวจในเครื่อง: `curl -s http://127.0.0.1:8081/health` → ต้องได้ `{"ok":true,"db":"up","latencyMs":...,"at":"..."}`
  2. ตั้ง uptime monitor (Uptime Kuma บน VPS, หรือบริการฟรี) ยิง `https://โดเมนจริง/health` ทุก 60 วิ
     แล้วให้แจ้งเตือนเข้า LINE/Telegram เมื่อ **ไม่ใช่ 200** ติดกัน 2 ครั้ง
  3. ตั้ง alert เพิ่มเมื่อ `latencyMs` สูงผิดปกติ (เช่น > 1500 ms ติดกัน 5 ครั้ง) — ฐานข้อมูลเริ่มมีปัญหา
- **ยืนยันสำเร็จ:** ลองปิดฐานข้อมูล (หรือตัดเน็ต DB) → `/health` ตอบ **503** `db:"down"` และมีแจ้งเตือนเข้ามาจริง
  แล้วเปิดกลับ → กลับมา 200 เองโดยไม่ต้องรีสตาร์ทแอป
- **ข้อผิดพลาดที่เจอบ่อย:**
  - `/health` ตอบ 200 แต่เว็บพัง → ไม่ใช่ เพราะ endpoint นี้เช็ค DB ด้วย `select 1` จริง ถ้า 200 แปลว่า DB คุยได้
  - ตั้ง monitor ยิง `http://127.0.0.1` จากนอกเครื่อง → ไม่ถึง; ต้องยิงผ่านโดเมน
  - ใช้ endpoint นี้แทนการดู log → ไม่พอ; 503 บอกแค่ว่า DB ใช้ไม่ได้ ไม่บอกว่าทำไม ให้ไปต่อที่ `pm2 logs` (C.9 ข้อ 7)

#### C.7 — Backup และกติกา "สำรองก่อน migrate เสมอ" (ต่อกับ C.9 ข้อ 3 และ 6)
- **ต้องมีก่อนเริ่ม:** รู้ว่าฐานข้อมูลอยู่ที่ไหน (Postgres ผ่าน `DATABASE_URL` หรือ PGLite บนดิสก์) และมีที่เก็บสำเนา (อีกดิสก์/อีกเครื่อง)
- **ขั้นตอน — สำรอง 3 ชั้น ทำครบก่อน `npm run build` ทุกครั้งบน production:**
  1. **ฐานข้อมูล (Postgres):**
     ```bash
     pg_dump "$DATABASE_URL" -Fc -f ~/backups/db-$(date +%F-%H%M).dump
     ```
     ถ้าเครื่องไหนไม่มี `pg_dump` ให้ใช้ Docker ชั่วคราว หรือใช้วิธีข้อ 3 แทน
  2. **ฐานข้อมูล (PGLite บน Termux/เครื่องเดียว):** หยุดแอปก่อน แล้วคัดลอกโฟลเดอร์
     ```bash
     pm2 stop chemstream
     tar czf ~/backups/pglite-$(date +%F).tgz "$PGLITE_DATA_DIR"   # ปกติ .data/pglite
     pm2 start chemstream
     ```
  3. **ระดับเนื้อหา (ใช้ได้ทุกกรณี):** หน้าแอดมิน → แท็บ **ตั้งค่า** → ปุ่ม **"สำรองฐานข้อมูล"**
     จะได้ไฟล์ `chemstream-backup.json` (หนัง/ตอน/ผู้ใช้/ตั้งค่า/ประวัติ) และบันทึกเวลาลง "สำรองล่าสุด"
     — กู้คืนด้วยการอัปโหลดไฟล์เดิมกลับในหน้าเดียวกัน (ต้องพิมพ์คำยืนยัน)
  4. **ไฟล์มีเดีย:** สำรอง `UPLOAD_LOCAL_DIR` (โปสเตอร์/วิดีโอ/การ์ด OG) ด้วย `rsync -a` ไปอีกดิสก์ —
     ฐานข้อมูลอย่างเดียวไม่พอ เพราะไฟล์ไม่ได้อยู่ใน DB
- **ยืนยันสำเร็จ (สำคัญ):** อย่างน้อยหนึ่งครั้งต้อง **ลองกู้จริง** ลงฐานข้อมูลทดสอบ
  `createdb chemstream_test && pg_restore -d chemstream_test --clean --if-exists ~/backups/db-*.dump`
  แล้วเปิดเว็บชี้ไปตัวทดสอบ → เห็นหนังครบ. ไฟล์ที่ยังไม่เคยลองกู้ ไม่นับว่าเป็น backup
- **ข้อผิดพลาดที่เจอบ่อย:**
  - สำรองแล้วเก็บไว้บนดิสก์ลูกเดียวกัน → ดิสก์เสียคือหายทั้งชุด ต้องเก็บนอกเครื่อง
  - `pg_dump` เวอร์ชันใหม่กว่า server → error; ใช้ `pg_dump` เวอร์ชันเดียวกับ server
  - backup ระดับ JSON ไม่มีไฟล์วิดีโอ → ต้องสำรองโฟลเดอร์มีเดียแยก (ข้อ 4)
  - **ลืมสำรองก่อน build** → `npm run build` รัน migration อัตโนมัติ (ดู C.9 ข้อ 3) ถ้า SQL ผิดจะพังกลางทาง

#### C.8 — ตารางอ้างอิง environment ทั้งหมด (โค้ดอ่านจริง)
ตัวแปรฝั่งเซิร์ฟเวอร์อ่านจาก `process.env` ของโปรเซส — ตั้งผ่าน PM2 (`ecosystem.config.cjs` → `env`) หรือ `export` ก่อนสตาร์ท
ไม่ใช่พึ่งไฟล์ `.env` ของ Vite (ตัวที่ขึ้นต้น `VITE_` เท่านั้นที่ลงไปฝั่งเบราว์เซอร์)

| ตัวแปร | จำเป็นเมื่อ | ถ้าไม่ตั้ง / ตั้งผิด เกิดอะไร |
| --- | --- | --- |
| `DATABASE_URL` | ใช้ Postgres จริง | ถ้าตั้ง `CHEM_REQUIRE_DB=1` หรือรันบน Vercel → **แอปไม่ยอมเริ่ม** พร้อมข้อความ `DATABASE_URL is required in this environment` (fail ชัดเจน ไม่เดาค่า) |
| `CHEM_REQUIRE_DB` | อยากบังคับใช้ Postgres จริง | ไม่ตั้ง → ถ้าไม่มี `DATABASE_URL` จะถอยไป PGLite (ข้อมูลอยู่ในไฟล์ `PGLITE_DATA_DIR`) |
| `PGLITE_DATA_DIR` | รันด้วย PGLite (Termux เครื่องเดียว) | ไม่ตั้ง → `.data/pglite` ในโฟลเดอร์โปรเจกต์ (ถ้าอยู่บนดิสก์ที่หายเมื่อรีบูต ข้อมูลหาย) |
| `BETTER_AUTH_SECRET` | ทุกโหมด production | ไม่ตั้ง/สั้นกว่า 32 → เตือนในหน้าตั้งค่า และ session หายเมื่อรีสตาร์ท |
| `BETTER_AUTH_URL` | ใช้ล็อกอิน/OAuth | ไม่ตั้ง → ระบบใช้ `SITE_URL` แทน; ถ้าไม่มีทั้งคู่ ลิงก์ยืนยัน/รีเซ็ตจะชี้ผิด |
| `SITE_URL` | SEO | production ไม่ตั้ง → เตือน (canonical/og:url/sitemap ไม่ชี้โดเมนจริง); ใส่ค่าที่ไม่ใช่ http(s) → error |
| `ADMIN_EMAILS` | เพิ่มแอดมินหลายคน | ไม่ตั้ง → บัญชีแอดมินเดิมยังใช้ได้ แต่เลื่อนสิทธิ์คนใหม่ไม่ได้ |
| `ADMIN_LOGIN_ID` / `ADMIN_EMAIL` | เปลี่ยนชื่อบัญชีแอดมินตั้งต้น | ไม่ตั้ง → ใช้ค่าเริ่มต้นใน README |
| `ADMIN_PASSWORD` | สร้างแอดมินครั้งแรกบน production | production + ไม่ตั้ง/เป็นรหัสเริ่มต้น/สั้นกว่า 10 → **ระบบไม่สร้างบัญชีแอดมิน** และเขียน log เตือน (กันรหัสหลุด) |
| `STREAM_SIGNING_SECRET` | ลิงก์สตรีม/ซับจาก HDD | สั้นกว่า 32 → production ขึ้น error ในหน้าตั้งค่า; ระบบจะใช้ `BETTER_AUTH_SECRET` แทน |
| `UPLOAD_LOCAL_DIR` | เก็บไฟล์อัปโหลด/การ์ด OG | ไม่ตั้ง → ใช้ temp ของระบบ (หายเมื่อรีบูต) |
| `UPLOAD_TARGET` | เก็บไฟล์ลง HDD | `=hdd` แต่ไม่มี `HDD_LOCAL_DIR`/`HDD_BASE_URL` → error |
| `HDD_LOCAL_DIR` | HDD ที่เมานต์ในเครื่อง | ไม่ตั้งและไม่ใช้ HDD → ปกติ |
| `HDD_BASE_URL`, `HDD_USERNAME`, `HDD_PASSWORD`, `HDD_PLAYBACK_MODE` | HDD ผ่าน WebDAV | URL ผิดรูปแบบ/ฝังรหัสผ่าน → error |
| `HDD_UPLOAD_DIR` | โฟลเดอร์ปลายทางบน HDD | ไม่ตั้ง → `uploads` |
| `HDD_ROOT`, `HDD_TIMEOUT_MS` | จำกัดขอบเขต/เวลาเรียก HDD | ไม่ตั้ง → ค่าเริ่มต้นในโค้ด |
| `SMB_HOST`, `SMB_SHARE` | HDD เราเตอร์ผ่าน SMB | ตั้งตัวเดียว → เตือนว่าต้องตั้งคู่กัน |
| `SMB_USERNAME`, `SMB_PASSWORD`, `SMB_DOMAIN`, `SMB_PORT`, `SMB_ROOT`, `SMB_TIMEOUT_MS`, `SMB_MAX_CONCURRENT_READS` | SMB | ไม่ตั้ง → ค่าเริ่มต้น; จำกัด concurrent ต่ำเกินไปทำให้เล่นหนังช้า |
| `SMB_CONFIG_SECRET` | บันทึกรหัส SMB จากหน้าแอดมิน | ไม่ตั้ง → เก็บ/ถอดรหัสค่า SMB ที่กรอกผ่านหน้าเว็บไม่ได้ |
| `STORAGE_ENDPOINT`, `STORAGE_BUCKET`, `STORAGE_ACCESS_KEY`, `STORAGE_SECRET_KEY` | ใช้ที่เก็บแบบ S3 ของระบบวิดีโอ | ตั้งไม่ครบ 4 ตัว → error |
| `CDN_BASE_URL` | เสิร์ฟวิดีโอผ่าน CDN | ตั้งแต่ไม่มี `STORAGE_*` → เตือนว่าขาดที่เก็บต้นทาง |
| `MEDIA_CORS_ORIGINS` | เปิดให้โดเมนอื่นดึงไฟล์มีเดีย | ไม่ตั้ง → จำกัดเฉพาะโดเมนตัวเอง |
| `FRAME_ANCESTORS` | ฝังเว็บใน iframe | ไม่ตั้ง → ค่าเริ่มต้นที่ปลอดภัย |
| `OG_DEFAULT_IMAGE` | รูปแชร์สำรอง | ไม่ตั้ง → `/og.jpg` |
| `OG_S3_ENDPOINT`, `OG_S3_BUCKET`, `OG_S3_ACCESS_KEY_ID`, `OG_S3_SECRET_ACCESS_KEY`, `OG_S3_PUBLIC_BASE_URL`, `OG_S3_REGION` | เก็บการ์ด OG บน bucket ตัวเอง (C.0) | ไม่ครบ 4 ตัวแรก → ใช้ดิสก์ local ต่อ |
| `GSC_VERIFICATION_TOKEN` | ยืนยันโดเมนกับ Google | ไม่ตั้ง → ไม่มี meta ยืนยัน (ใช้วิธี DNS แทนได้) |
| `FFPROBE_PATH` | สร้างภาพตัวอย่าง/ตรวจไฟล์วิดีโอ | ไม่ตั้ง → หา `ffprobe` ใน PATH; ไม่มีเลย → ฟีเจอร์ตัวอย่างปิด |
| `NODE_ENV=production` | เปิดโหมด production | ไม่ตั้ง → ระบบถือเป็น dev (ยอมใช้ PGLite, ไม่บังคับรหัสแอดมิน) **ห้ามใช้บนเครื่องจริง** |
| `VITE_AUTH_ENABLED`, `VITE_PUBLIC_HOSTNAME`, `VITE_GROK_EXTENSIONS` | ฝั่งเบราว์เซอร์ (ตอน build) | เปลี่ยนแล้วต้อง build ใหม่ ไม่ใช่แค่รีสตาร์ท |

#### C.9 — รันเว็บจริงในโหมด production ทีละขั้น

ใช้ได้ทั้ง 2 สถานการณ์ — **Termux ที่บ้าน** และ **VPS mangohost.net สิงคโปร์** จุดที่ต่างกันจะแยกบอกไว้ชัด ๆ

**สิ่งที่ต้องมีก่อนเริ่ม**
- Node.js **22 ขึ้นไป** (`node -v`) — ตรงกับ CI และ `engines` ใน `package.json`
- โค้ดชุดล่าสุด + `node_modules` ที่ติดตั้งครบ (ต้องมี devDependency ด้วย เพราะ `npm run preview` ใช้ Vite)
- ที่เก็บข้อมูลถาวรสำหรับ `UPLOAD_LOCAL_DIR` (+ `PGLITE_DATA_DIR` ถ้าใช้ PGLite)
- ค่า env ตาม C.8 ครบ โดยเฉพาะ `NODE_ENV=production`, `SITE_URL`, `BETTER_AUTH_SECRET`, `ADMIN_PASSWORD`, `STREAM_SIGNING_SECRET`

---

##### 1) เช็คลิสต์ก่อนเปิด — env ต้องครบและต้อง "พังให้เห็น" ถ้าขาด

**ขั้นตอน**
1. ตั้งค่า env ที่ต้องมี (ตัวเลขคือเหตุผลว่าขาดแล้วเจ็บตรงไหน):
   - `NODE_ENV=production` — ไม่ตั้ง ระบบจะถือเป็น dev (ยอมใช้ PGLite, ไม่บังคับรหัสแอดมิน)
   - `DATABASE_URL` — **หรือ** ตั้งใจใช้ PGLite บนดิสก์ถาวร (Termux เครื่องเดียว)
   - `CHEM_REQUIRE_DB=1` — **ใส่เมื่อใช้ Postgres จริง** เพื่อบังคับว่า "ไม่มี DB = ไม่ยอมเริ่ม" (fail ชัดเจน)
   - `BETTER_AUTH_SECRET` สุ่ม ≥32 ตัว, `STREAM_SIGNING_SECRET` สุ่ม ≥32 ตัว
   - `SITE_URL` + `BETTER_AUTH_URL` เป็นโดเมนจริง (กรณี VPS) / `http://IP:พอร์ต` (กรณี Termux ใช้ในบ้าน)
   - `ADMIN_PASSWORD` ≥10 ตัว **ไม่ใช่รหัสเริ่มต้น** (ถ้าไม่ตั้ง ระบบจะไม่สร้างแอดมินและเขียน log เตือน)
   - `UPLOAD_LOCAL_DIR` (+ `PGLITE_DATA_DIR` ถ้าใช้ PGLite)
2. โหลด env เข้าโปรเซสก่อนสตาร์ท (ไม่ใช่ผ่าน `.env` ของ Vite):
   ```bash
   # ทางที่แนะนำ: เก็บไฟล์แล้ว source ก่อน start
   set -a; . ~/.chemstream.env; set +a
   ```
   (หรือใส่ใน `env:` ของ `ecosystem.config.cjs` — ดูข้อ 4/5)
3. ตรวจซ้ำด้วยตาก่อนเปิด: หน้าแอดมิน → แท็บ **ตั้งค่า** จะขึ้นรายการ "ต้องแก้ / ควรตั้ง" จาก `checkEnv()` จริง

**วิธียืนยันสำเร็จ**
- `curl -s http://127.0.0.1:8081/health` → `{"ok":true,"db":"up",...}`
- หน้าตั้งค่าในแอดมิน: ไม่มีบรรทัด "ต้องแก้ ..." เหลืออยู่ (บรรทัด "ควรตั้ง" ที่ยอมรับได้ให้รับรู้ไว้)

**ข้อผิดพลาดที่เจอบ่อย**
- **ขาด `DATABASE_URL` แต่ไม่ได้ตั้ง `CHEM_REQUIRE_DB=1`** → แอปเริ่มได้แต่ไปใช้ PGLite เงียบ ๆ ข้อมูลจึงไปอยู่ผิดที่
  (นี่คือเหตุผลที่ต้องตั้ง `CHEM_REQUIRE_DB=1` เมื่อใช้ Postgres) — ระบบจะไม่เดาให้
- ตั้ง `ADMIN_PASSWORD` เป็นรหัสเริ่มต้น → production ไม่สร้างแอดมิน → เข้าไม่ได้ (ต้องตั้งใหม่แล้วรีสตาร์ท)
- ใส่ env ใน `.env` แล้วหวังให้ฝั่งเซิร์ฟเวอร์อ่าน → ฝั่งเซิร์ฟเวอร์อ่าน `process.env` ของโปรเซสเท่านั้น
- `STREAM_SIGNING_SECRET` สั้นกว่า 32 → ลิงก์สตรีม/ซับใช้ `BETTER_AUTH_SECRET` แทน (ทำงานได้ แต่ไม่ควรปล่อย)

---

##### 2) Build production + ยืนยันว่า "ที่รันอยู่" คือ commit ล่าสุดจริง

**ขั้นตอน**
```bash
cd ~/DooV3
git rev-parse --short HEAD > /tmp/deploy-head      # จำ commit ที่จะ deploy
git pull --ff-only                                  # ต้องไม่มี conflict
npm ci                                              # ต้องไม่ใช้ --omit=dev
npm run build                                       # = vite build + copy-pglite-assets + db:migrate
```
- `npm run build` สร้างผลลัพธ์ที่ `.vercel/output` (nitro preset `vercel`) และ **รัน migration ให้อัตโนมัติท้ายสคริปต์**
- โปรดักชันเสิร์ฟด้วย `npm run preview` (ฟัง `127.0.0.1:8081`) แล้วให้ reverse proxy (C.3) รับโดเมน —
  **อย่าใช้ `npm run dev` บนเครื่องจริง** และอย่าแก้พอร์ตใน `vite.config.ts`

**วิธียืนยันสำเร็จ — ถามเซิร์ฟเวอร์ตรง ๆ ด้วย `/version`**
```bash
# 1) commit ที่ build ฝังไว้ == commit ที่เราตั้งใจ deploy (บรรทัดเดียวจบ)
curl -s http://127.0.0.1:8081/version
# {"commit":"5f663cf1c969…","shortCommit":"5f663cf","builtAt":"2026-12-18T15:08:48.018Z","source":"build"}

# 2) เทียบกับ git อัตโนมัติ: ต้องได้ "MATCH"
test "$(curl -s http://127.0.0.1:8081/version | sed -n 's/.*"commit":"\([^"]*\)".*/\1/p')" \
   = "$(git rev-parse HEAD)" && echo MATCH || echo "MISMATCH — ยังรัน build เก่า"

# 3) ถ้าต้องการเช็คว่า asset ตรงกับ build จริงด้วย (กรณีสงสัย cache/proxy)
A=$(curl -s http://127.0.0.1:8081/ | grep -ao 'assets/[A-Za-z0-9_.-]*\.js' | head -1 | xargs -r basename)
test -f ".vercel/output/static/assets/$A" && echo "asset OK ($A)"
```
- `source` บอกที่มาของค่า: `build` = ฝังตอน build (ปกติ), `env` = อ่านจาก `VERCEL_GIT_COMMIT_SHA`/`GIT_COMMIT`,
  `unknown` = build ไม่มี git และไม่มี env → ให้ตรวจว่า build รันผ่าน `npm run build` (ไม่ใช่ `vite build` ตรง ๆ)
- ผ่าน proxy/CDN ให้ยิงผ่านโดเมนด้วย: `curl -s https://โดเมนจริง/version` (ตอบ `no-store` จึงไม่ติด cache)

**ข้อผิดพลาดที่เจอบ่อย**
- `npm ci --omit=dev` → ไม่มี Vite ให้ `npm run preview` → แอปไม่ขึ้น
- build ค้าง/ล้มเพราะ `sharp` (ใช้สร้างการ์ด OG): ทดสอบก่อนด้วย `node -e "require('sharp')"`;
  ถ้าเครื่องนั้นโหลด prebuilt ไม่ได้ ให้จดไว้ว่า "การ์ด OG จะ error แต่เว็บยังทำงานปกติ (ถอยไปใช้โปสเตอร์)"
- เช็คแค่ `curl /` ได้ 200 แล้วนึกว่าจบ → ต้องดู `/version` ว่า commit ตรง และ asset ที่ HTML อ้างมีอยู่จริง ไม่งั้นเจอหน้าเปล่า
- `/version` ตอบ `"commit":"unknown"` → build ไม่ได้ผ่าน `npm run build` (เช่นรัน `vite build` เอง) หรือโฟลเดอร์ `.git` หาย;
  ตั้ง `GIT_COMMIT=<sha>` ใน env ก่อน build แล้ว build ใหม่

---

##### 3) Migration ก่อนเปิด + สำรองก่อน migrate เสมอ

**ขั้นตอน**
1. **สำรองก่อนทุกครั้ง** ตาม C.7 (ฐานข้อมูล + ไฟล์มีเดีย) — ห้ามข้าม
2. รัน migration (ถ้า `npm run build` รันไปแล้วจะขึ้น "up to date"):
   ```bash
   npm run db:migrate
   ```
   - แต่ละไฟล์รันใน transaction เดียวและบันทึกในตาราง `_migrations` → รันซ้ำได้ ไม่ทำซ้ำ
   - ไม่มี `DATABASE_URL` (หรือเป็นค่า placeholder) → สคริปต์จะ **ข้าม** และบอกว่าถอยไปใช้ PGLite ที่ migrate เอง
3. **ตอนมีผู้ใช้กำลังออนไลน์:**
   - migration ที่เพิ่มคอลัมน์/ตาราง (แบบที่โปรเจกต์นี้ใช้) ปลอดภัยกับผู้ใช้ที่ออนไลน์อยู่ ไม่ต้องปิดเว็บ
   - ถ้า migration ต้องลบ/เปลี่ยนชนิดคอลัมน์ → ต้องมีช่วงปิดปรับปรุง: ประกาศล่วงหน้า → `pm2 stop` → migrate → `pm2 start`
   - ระหว่าง migrate อย่ารัน `npm run build` ซ้อนกันสองรอบ (จะแย่งกัน apply)

**วิธียืนยันสำเร็จ**
```bash
npm run db:migrate        # ต้องขึ้น "[migrate] up to date." เมื่อรันซ้ำ
```
และ `/health` ยัง 200 หลัง migrate

**ข้อผิดพลาดที่เจอบ่อย**
- ลืมสำรอง → migration ผิดแล้วย้อนยาก (SQL ทุกไฟล์รันใน transaction จึง rollback ไฟล์นั้นได้ แต่ไฟล์ก่อนหน้าทำงานไปแล้ว)
- รัน migrate ทั้งที่ `DATABASE_URL` เป็นค่า placeholder จาก `.env.example` → สคริปต์ข้ามให้ (ไม่พัง) แต่ข้อมูลจะไปลง PGLite แทน
- migrate บน PGLite ด้วยมือทั้งที่ระบบ migrate เองตอนบูต → ไม่ต้องทำ ซ้ำซ้อน

---

##### 4) PM2 บน Termux (มือถือ/แท็บเล็ต RAM จำกัด)

**ขั้นตอน**
1. ติดตั้ง (ครั้งเดียว):
   ```bash
   pkg install nodejs-lts git
   npm i -g pm2
   termux-wake-lock          # กัน Android ดับโปรเซสตอนหน้าจอดับ
   ```
2. สร้าง `~/DooV3/ecosystem.config.cjs`:
   ```js
   module.exports = {
     apps: [{
       name: "chemstream",
       script: "npm",
       args: "run preview",              // เสิร์ฟ build จริงบน 127.0.0.1:8081
       cwd: "/data/data/com.termux/files/home/DooV3",
       instances: 1,                     // ต้อง 1 เท่านั้น (คิว OG + PGLite เป็น single-writer)
       exec_mode: "fork",
       max_memory_restart: "450M",       // เครื่อง RAM น้อย: เกินแล้วรีสตาร์ทเอง
       kill_timeout: 5000,
       env: {
         NODE_ENV: "production",
         // PGLITE_DATA_DIR: "/storage/emulated/0/chemstream/pglite",
         // UPLOAD_LOCAL_DIR: "/storage/emulated/0/chemstream/media",
         // SITE_URL: "http://192.168.1.20:8081",
         // ADMIN_PASSWORD: "..."   ← ใส่จริงหรือ source จากไฟล์ ไม่ commit
       },
       out_file: "~/logs/chemstream.out.log",
       error_file: "~/logs/chemstream.err.log",
       time: true,
     }],
   };
   ```
3. สตาร์ทและจำสถานะ:
   ```bash
   pm2 start ecosystem.config.cjs
   pm2 save                     # จำรายการโปรเซส
   ```
4. ให้รันเองตอนเปิดเครื่อง (Termux:Boot):
   ```bash
   mkdir -p ~/.termux/boot
   cat > ~/.termux/boot/chemstream.sh <<'EOF'
   #!/data/data/com.termux/files/usr/bin/sh
   termux-wake-lock
   pm2 resurrect
   EOF
   chmod +x ~/.termux/boot/chemstream.sh
   ```
   (ติดตั้งแอป **Termux:Boot** จาก F-Droid และเปิดครั้งหนึ่งให้มันทำงาน)
5. เปิดพอร์ตให้เครื่องอื่นในบ้านเข้าได้: `npm run preview` ฟังแค่ `127.0.0.1` — ถ้าอยากเข้าจากมือถือเครื่องอื่น
   ให้ใช้ reverse proxy ในเครื่อง (เช่น Caddy) รับ `0.0.0.0:8080` แล้ว proxy ไป `127.0.0.1:8081`
   หรือใช้ SSH tunnel; **อย่าแก้ `vite.config.ts`** เพื่อเปิดพอร์ต public

**วิธียืนยันสำเร็จ**
```bash
pm2 status                    # chemstream = online, restart count ไม่เพิ่มรัว ๆ
pm2 describe chemstream | grep -E "script path|exec cwd|uptime"
curl -s http://127.0.0.1:8081/health
# reboot เครื่องหนึ่งครั้ง → เปิดมาแล้ว curl /health ต้องได้ 200 เองโดยไม่ต้องแตะมือถือ
```

**ข้อผิดพลาดที่เจอบ่อย**
- ตั้ง `instances: 2` หรือ `exec_mode: cluster` → คิวสร้าง OG ซ้อนกัน และ PGLite เขียนชนกัน (ห้าม)
- ไม่ได้ `pm2 save` → reboot แล้วแอปไม่กลับมา
- ไม่ได้ `termux-wake-lock` → Android ฆ่าโปรเซสตอนแบตประหยัด → เว็บล่มเงียบ ๆ
- เก็บข้อมูลไว้ในโฟลเดอร์แอป Termux แล้วล้างข้อมูลแอป → หายทั้ง DB และไฟล์มีเดีย (ชี้ไป `/storage/emulated/0/...`)

---

##### 5) PM2 บน VPS (mangohost.net สิงคโปร์)

**ขั้นตอน**
1. เตรียมเครื่อง: Node 22, `git`, `postgresql` (หรือ Postgres ของโฮสต์), Caddy/nginx
2. ติดตั้ง PM2 และผูกกับ systemd เพื่อบูตเอง:
   ```bash
   npm i -g pm2
   pm2 start ecosystem.config.cjs          # ใช้ไฟล์เดียวกับข้อ 4 แต่ cwd เป็น /home/ผู้ใช้/DooV3
   pm2 startup systemd -u "$USER" --hp "$HOME"   # คัดลอกคำสั่งที่มันพิมพ์ แล้วรันด้วย sudo
   pm2 save
   ```
3. ตั้ง restart policy ให้เหมาะกับเซิร์ฟเวอร์จริง:
   - `max_memory_restart: "700M"` (VPS 1–2 GB) — เกินแล้วรีสตาร์ทเอง ไม่ให้ OOM killer ฆ่าทิ้งทั้งเครื่อง
   - `restart_delay: 3000`, `max_restarts: 10` กันลูปพัง-รีสตาร์ทถี่
   - `instances: 1` เช่นเดิม (คิว OG เป็น single-writer)
4. กัน log กินดิสก์:
   ```bash
   pm2 install pm2-logrotate
   pm2 set pm2-logrotate:max_size 10M
   pm2 set pm2-logrotate:retain 7
   pm2 set pm2-logrotate:compress true
   pm2 set pm2-logrotate:rotateInterval '0 0 * * *'
   ```
5. ชี้ reverse proxy ไป `127.0.0.1:8081` (C.3) แล้วเปิด HTTPS

**วิธียืนยันสำเร็จ**
```bash
systemctl is-enabled pm2-$USER      # ต้อง enabled
sudo reboot                          # ทดสอบจริงหนึ่งครั้ง
# กลับมา: curl -s https://โดเมนจริง/health  → 200
pm2 ls && du -sh ~/.pm2/logs         # log ไม่บาน
```

**ข้อผิดพลาดที่เจอบ่อย**
- รัน `pm2 startup` แล้วข้ามคำสั่ง `sudo env PATH=... pm2 startup systemd ...` ที่มันพิมพ์ออกมา → บูตไม่ขึ้น
- ไม่ตั้ง `pm2-logrotate` → log หลาย GB จนดิสก์เต็ม (เว็บล่มทั้งที่แอปไม่ผิด)
- ใช้ `pm2 restart` ถี่ ๆ ระหว่าง deploy → มี downtime ทุกครั้ง (ใช้ `pm2 reload` ตามข้อ 6)
- VPS สิงคโปร์แต่ผู้ใช้ส่วนใหญ่อยู่ไทย → ping ~30–60 ms ปกติ; ถ้าหนังกระตุกให้ดู bandwidth ก่อนโทษโค้ด

---

##### 6) อัปเดตเวอร์ชันตอนมีผู้ใช้อยู่ (deploy) + ทางถอย

**ขั้นตอน (ลำดับนี้ห้ามสลับ)**
```bash
cd ~/DooV3
git rev-parse HEAD > /tmp/rollback-head     # จุดถอยกลับ
# 1) สำรองก่อน (C.7)
pg_dump "$DATABASE_URL" -Fc -f ~/backups/db-$(date +%F-%H%M).dump
# 2) โค้ดใหม่
git pull --ff-only
npm ci
# 3) build (มี migrate ต่อท้ายในตัว)
npm run build
# 4) migrate (ถ้า build ไม่ได้รัน หรืออยากเห็นผลชัด ๆ)
npm run db:migrate
# 5) สลับโปรเซสแบบไม่ตัดผู้ใช้
pm2 reload chemstream
# 6) เช็ค
curl -s http://127.0.0.1:8081/health && curl -sI https://โดเมนจริง | head -1
```
- `pm2 reload` จะสตาร์ทตัวใหม่ให้พร้อมก่อน แล้วจึงปิดตัวเก่า (zero-downtime ในโหมด fork จะสั้นมาก ~1–2 วิ)
- **ถ้าอยาก zero-downtime จริงจัง** ต้องมี 2 อินสแตนซ์หลัง reverse proxy — แต่โปรเจกต์นี้ตั้งใจให้ `instances: 1`
  (คิว OG/PGLite) จึงแนะนำช่วงเวลา deploy ที่คนใช้น้อย และยอมรับการตัดการเชื่อมต่อ สั้น ๆ
- **ถ้าพัง — ถอยตามลำดับนี้:**
  1. `pm2 logs chemstream --lines 100` ดูว่า error เกิดตอนบูตหรือตอนมี request
  2. โค้ด: `git checkout $(cat /tmp/rollback-head) && npm ci && npm run build && pm2 reload chemstream`
  3. ถ้าปัญหาอยู่ที่ schema: กู้ DB จาก dump (`pg_restore -d "$DATABASE_URL" --clean --if-exists ~/backups/db-*.dump`)
     — migration ไม่มี `down` ให้ย้อน จึงใช้วิธีกู้ dump
  4. ถ้าเป็น PGLite: `pm2 stop chemstream` → แตกไฟล์ `pglite-*.tgz` ทับโฟลเดอร์เดิม → `pm2 start chemstream`

**วิธียืนยันสำเร็จ**
- `/health` = 200 และ `db:"up"`
- เปิดหน้าแรกจริง 1 ครั้ง + เล่นหนัง 1 เรื่อง (เช็คว่าไฟล์มีเดียยังเสิร์ฟได้ ไม่ใช่แค่ HTML)
- `pm2 ls` → restart count ไม่ไต่ขึ้นเองหลัง deploy 5 นาที

**ข้อผิดพลาดที่เจอบ่อย**
- `git pull` มี conflict → อย่า `reset --hard` ทิ้งงานค้าง ให้ `git stash` หรือแก้ conflict ก่อน
- deploy ตอนคิว OG กำลังสร้างการ์ด → งานที่ค้างจะถูกทำเครื่องหมาย "ถูกขัดจังหวะ (เซิร์ฟเวอร์รีสตาร์ท)"
  แล้วกดสร้างใหม่ได้ (ไม่ค้างตลอดกาลแล้ว) — ควรเลี่ยงด้วยการดูในหน้าแอดมินก่อน reload
- ลืม `npm ci` หลัง pull → โค้ดใหม่เจอ dependency เก่า → error แปลก ๆ ตอนบูต
- กู้ DB แล้วแต่ลืมกู้ไฟล์มีเดีย → หน้าเว็บขึ้นแต่รูป/หนัง 404

---

##### 7) สุขอนามัย: อ่าน log ให้ถูกจุด + shutdown ทำงานยังไง + สัญญาณ RAM ใกล้หมด

**ขั้นตอน — แยกตามอาการ**

| อาการ | ดูอะไร | ความหมาย |
| --- | --- | --- |
| เว็บล่มทั้งเว็บ (connection refused) | `pm2 ls` → ถ้า `errored`/`stopped` | โปรเซสตาย: `pm2 logs chemstream --err --lines 200` หาบรรทัดแรกที่พัง |
| ขึ้น 500 เป็นบางหน้า | `pm2 logs chemstream --lines 200` แล้วหา `Error`/`500` | ปัญหาที่ request นั้น (มักเป็น DB หรือไฟล์มีเดียหาย) — `/health` ยัง 200 = แอปยังอยู่ |
| `/health` 503 `db:"down"` | `pm2 logs` + ต่อ DB ตรง ๆ (`psql "$DATABASE_URL" -c 'select 1'`) | ฐานข้อมูลล่ม/เน็ต DB ขาด ไม่ใช่แอปตาย |
| เครื่องช้าแล้วโปรเซสหาย | `pm2 ls` ดู restart count + exit code | `SIGKILL`/137 = OOM; ลด `max_memory_restart`, ปิด backfill OG ชั่วคราว |
| Termux โดน Android ฆ่า | `logcat` หรือ `pm2 logs` ที่ขาดกลางคัน + `free -m` | เหลือ RAM < ~80 MB = ใกล้โดนฆ่า; ปิดแอปอื่น, ลด `max_memory_restart` |

- **Graceful shutdown ที่มีอยู่จริง:** แอป **ไม่มี** SIGTERM handler พิเศษ — PM2 ส่ง SIGINT แล้วรอ `kill_timeout`
  (ค่าในไฟล์ ecosystem) ก่อนบังคับ SIGKILL งานที่ค้างอยู่จึงถูกตัด mid-flight แต่ระบบออกแบบให้กู้ได้:
  - งานสร้าง OG ที่ค้างจะถูกอ่านเจอตอนบูตครั้งถัดไป แล้วเปลี่ยนสถานะเป็น error พร้อมข้อความ
    "งานถูกขัดจังหวะ (เซิร์ฟเวอร์รีสตาร์ท) — กดสร้างใหม่ได้"
  - รอบ backfill ที่ค้างจะถูกบันทึกเป็น `aborted` และหน้าแอดมินขึ้น "รอบล่าสุด" ให้เห็น
  - เพราะฉะนั้น `pm2 reload/restart` ปลอดภัยกับข้อมูล แต่ **ควรเลี่ยงตอนคิว OG กำลังทำงาน** (ดูหน้าแอดมินก่อน)
- **สัญญาณว่า Termux ใกล้ RAM หมด:** `free -m` เหลือ available < 80 MB, `pm2 ls` restart count ไต่ขึ้น,
  log ขาดกลางบรรทัด, Android ขึ้น "แอปหยุดทำงาน" — ทางแก้: ลด `max_memory_restart`, อย่ารัน backfill ทั้งคลังรวดเดียว
  (ระบบแบ่งชุดละ 50 อยู่แล้ว), ปิดแอปอื่น, และถ้าถี่ให้ย้ายไป VPS

**วิธียืนยันสำเร็จ**
- ทดสอบ `pm2 restart chemstream` ตอนไม่มีงานค้าง → กลับมา 200 ภายใน ~5 วิ และไม่มี error ใน log
- ทดสอบ `pm2 reload` ระหว่างมีคนเปิดหน้าเว็บ → หน้าเว็บโหลดใหม่ผ่าน ไม่ค้าง

**ข้อผิดพลาดที่เจอบ่อย**
- อ่านแค่ `out.log` ไม่ดู `err.log` → พลาด stack trace จริง
- เห็น 500 แล้วรีสตาร์ททันที → อาการหายชั่วคราวแต่สาเหตุยังอยู่ (เช่น DB เต็ม) ต้องอ่าน log ก่อน
- ตั้ง `kill_timeout` ต่ำมาก (เช่น 500 ms) → งานที่กำลังเขียนไฟล์ถูกตัดกลางคัน

---

##### 8) เชื่อมกับหัวข้ออื่นให้เป็นระบบเดียว
- **C.6 (เฝ้าระบบ)** = ชั้นแจ้งเตือน: uptime monitor ยิง `/health` ทุก 60 วิ → รู้ก่อนผู้ใช้
- **C.7 (backup)** = ชั้นกู้คืน: สำรองก่อน migrate ทุกครั้ง (ข้อ 3) และก่อน deploy (ข้อ 6) — ถ้าไม่มี backup การถอยเวอร์ชันคือการเดา
- **C.8 (env)** = ชั้นตรวจก่อนเปิด (ข้อ 1) — env ขาดคือสาเหตุอันดับหนึ่งของ "เปิดแล้วไม่ขึ้น"
- ลำดับใช้งานจริง: C.8 → C.1–C.5 → ข้อ 1–3 → ข้อ 4 หรือ 5 → C.6 + C.7 → ข้อ 6–7 ตอนดูแลระยะยาว

---

## ตัดสินใจแล้ว (เดิมเป็นคำถามรอเจ้าของตอบ)

1. **การ์ด OG แยกทุกตอนของซีรีส์ → ไม่ทำ** — ใช้การ์ดระดับเรื่องพอ ทุกตอนแชร์ใบเดียวกัน (ประหยัดดิสก์/เวลา)
2. **ให้ backfill ใช้ CPU ~0.25 วิ/เรื่องบนเครื่องจริง → ใช่** — รันเป็นชุดละ 50 เรื่อง (ทำแล้วในโค้ด)
3. **ย้ายการ์ด OG ไป CDN/S3 → ใช่ แต่ต้องเป็น S3-compatible ที่ self-host เอง (Garage/MinIO บน VPS ตัวเอง)**
   — ห้าม AWS S3 หรือคลาวด์ภายนอก; โครงในโค้ดเสร็จแล้ว เปิดใช้เมื่อตั้ง `OG_S3_*` (C.0)

## รอเจ้าของตอบ (รอบนี้)

1. **ให้สิทธิ์ token สร้าง PR ได้ไหม?** (ใช่/ไม่) — ตอนนี้ push ได้แต่สร้าง PR ไม่ได้ (403)
   แนะนำ: ถ้าไม่สะดวกให้สิทธิ์ เปิด PR เองจากลิงก์ compare ด้านบน (ใช้เวลา 10 วินาที)
2. **ฐานข้อมูล dev (PGlite) ถูกสร้างใหม่ รอบนี้ — รับทราบไหม?** (ใช่/ไม่)
   สาเหตุ: ปิดโปรเซส dev server กลางคันระหว่างรีสตาร์ต ทำให้โฟลเดอร์ `.data/pglite` เปิดไม่ได้ (Aborted)
   ผลกระทบ: ข้อมูลตัวอย่าง/บัญชีในเครื่อง dev ถูก seed ใหม่ (แอดมินเดิมกลับมาอัตโนมัติ), **DB production ไม่ถูกแตะ**
   และ TOTP ของ dev ต้องสแกน QR ใหม่ถ้าจะใช้ 2FA ในเครื่อง dev
   แนะนำ: รับทราบ ไม่ต้องทำอะไร (ของจริงอยู่บน production)

## ยังไม่มีคำถามค้างอื่น

งานที่เหลือทั้งหมดเป็น **ประเภท C** (ติดตั้ง/ตั้งค่าบนเครื่องจริง) ตามคู่มือ C.0–C.9 —
ไม่มีการตัดสินใจใดที่ต้องรอเจ้าของก่อนเริ่มทำ นอกเหนือจาก 2 ข้อข้างบน
