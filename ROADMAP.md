# ROADMAP — ChemStream+ (DooV3)

ไฟล์นี้คือความจำร่วมของงาน: อ่านก่อนเริ่มทุกครั้ง แล้วอัปเดตเมื่อทำเสร็จ

อัปเดตล่าสุด: 2026-12-18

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

### ระยะ 4 — เก็บงานค้าง (รอบนี้)
- งาน OG ที่ค้างเพราะเซิร์ฟเวอร์รีสตาร์ท ถูกเปลี่ยนสถานะเป็น error พร้อมบอกเหตุผล (เดิมค้าง "กำลังสร้าง" ตลอดกาล)
- `.env.example` ครบขึ้น: `PGLITE_DATA_DIR`, `UPLOAD_LOCAL_DIR`, `HDD_UPLOAD_DIR`, `SMB_PORT`, `SMB_TIMEOUT_MS`, `SMB_MAX_CONCURRENT_READS`, `SMB_CONFIG_SECRET` และแก้คำอธิบาย OG ให้ตรงกับที่เก็บจริง

---

## สถานะ push / CI

**เขียวแล้ว** — run ล่าสุด: https://github.com/chery696/DooV3/actions/runs/50296214280
job `quality` ผ่านทุก step: Checkout → npm ci → Typecheck → Lint → Unit tests (324 เทสต์) → Build

ระหว่างทาง CI แดง 3 ครั้ง และแก้ที่ต้นเหตุจริง (ไม่ปิด test/ไม่ข้าม step):

1. **`fatal: couldn't find remote ref <sha>` ทุก run** — repo นี้ใช้ object format **SHA-256**
   แต่ `actions/checkout` สร้าง working copy เป็น SHA-1 จึงดึงจาก remote ไม่ได้เลย (ทดสอบยืนยัน:
   `fatal: mismatched algorithms: client sha1; server sha256`)
   → เปลี่ยนขั้น checkout เป็นการ clone เองด้วย `git init --object-format=sha256` + `git fetch` ตาม `GITHUB_REF`
2. **`npm ci` → EUSAGE: Missing lru-cache@11.6.0 from lock file`** — lock ถูกเขียนด้วย npm 12
   ซึ่ง CI (Node 22 → npm 10) ไม่รับ
   → regen lock ด้วย `npx npm@10 install --package-lock-only` (ตรวจแล้วทั้ง npm 10 และ 12 ผ่าน)
   **กติกาต่อไป: ถ้าจะอัปเดต lock ให้ใช้ npm 10** (`npx npm@10 install ...`) เพื่อไม่ให้ CI แดงซ้ำ
3. run ก่อนหน้า (บน `main`, 50276218487) แดงเพราะเหตุผลเดียวกับข้อ 1 (checkout) ไม่ใช่โค้ดพัง

---

## เหลืออยู่ (ยังไม่ได้ทำ)

### A. ทำในโค้ดได้เลย
1. ~~ความคืบหน้า backfill หายเมื่อรีสตาร์ท~~ — **ทำแล้ว**: ตาราง `og_backfill_runs` (migration 0015),
   เขียนความคืบหน้าทุกงาน, รอบที่ค้างจากรีสตาร์ทถูกรายงานเป็น `aborted`, หน้าแอดมินโชว์ "รอบล่าสุด"
   (`src/lib/og/og-queue-core.ts`, `src/lib/og/og-store.server.ts`, `src/chemstream/AdminOgCard.tsx`)
2. **OG การ์ดของหน้าตอน (episode)** — ตอนนี้ใช้การ์ดระดับเรื่องเดียวกันทุกตอน; ถ้าต้องการรูปต่างต่อตอนต้องเพิ่มคีย์ `episode-<id>`
   - ความเสี่ยง: กลาง (แตะ URL scheme) — **รอเจ้าของตัดสิน** (ดูข้อ 1 ท้ายไฟล์)
3. ~~`UPLOAD_LOCAL_DIR` ตกไปโฟลเดอร์ชั่วคราว~~ — **ทำแล้ว**: โหมด dev เขียนลง `.data/uploads/media`
   (โปรดักชันยังใช้ tmp ตามเดิมเพราะดิสก์อ่านได้อย่างเดียว) และยังอ่านไฟล์เก่าใน tmp ได้
   (`src/lib/media/hdd.server.ts`, เทสต์ `src/lib/media/upload-root.test.ts`)

### B. ต้องเตรียมโค้ดรองรับ (ของจริงอยู่นอก repo)
1. **เก็บไฟล์ OG บน S3/R2** — ตอนนี้เขียนลงดิสก์ local เท่านั้น
   - จุดสลับมีอยู่แล้วที่เดียว: `og-queue-core.ts` ฟังก์ชัน `runJob()` (เขียนไฟล์ + `deleteOldCard`) และ `cardDir`
     ใน `og-queue.server.ts` — ทำ adapter ที่มี `put(key, buffer)` / `delete(key)` แล้วส่งเข้ามาแทน `cardDir`
   - ฝั่งเสิร์ฟ: `src/routes/og.$file.tsx` อ่านผ่าน `mediaLocalRoots()` — ถ้าย้ายไป CDN ให้ route นี้ redirect ไป CDN
2. **คิวแบบหลายอินสแตนซ์ (Redis/BullMQ)** — คิวปัจจุบันอยู่ในหน่วยความจำของโปรเซสเดียว เหมาะกับ VPS เครื่องเดียว
   - จุดสลับ: `createOgQueue()` รับ dependency ครบอยู่แล้ว (`getSql`, `cardDir`, `render`, `readPoster`)
     จึงยก `pending`/`drain()` ไปเป็น worker ภายนอกได้โดยไม่แตะ API/UI
   - ระหว่างนี้สถานะงานยังอยู่ครบใน DB (`titles.og_status`, `og_backfill_runs`)

### C. งานนอกโค้ดล้วน (ห้ามทำใน repo)
1. ตั้ง `UPLOAD_LOCAL_DIR` / `HDD_LOCAL_DIR` บน VPS หรือ Termux ให้ชี้ดิสก์จริง
2. ตั้ง `SITE_URL` เป็นโดเมนจริง (ค่า canonical/og:url อิงค่านี้) แล้วแจ้ง Google Search Console
3. เปิด HTTPS/SSL และ reverse proxy ไปพอร์ตแอป
4. ตั้ง `SMB_*` ของเราเตอร์ + เมานต์ HDD
5. ใส่ `GSC_VERIFICATION_TOKEN` และส่ง sitemap

---

## รอเจ้าของตอบ (ใช่/ไม่ใช่)

1. **สร้างการ์ด OG แยกทุกตอนของซีรีส์หรือไม่?** (แนะนำ: ไม่ เพราะเปลืองดิสก์และเวลา และโซเชียลแชร์ลิงก์ตอนมักใช้การ์ดเรื่องอยู่แล้ว)
2. **อนุญาตให้สคริปต์ backfill ใช้ CPU ต่อเนื่อง ~0.25 วิ/เรื่องบนเครื่องจริงหรือไม่?** (แนะนำ: ใช่ รันเป็นชุดละ 50 เรื่อง)
3. **ย้ายการ์ด OG ไป CDN/S3 หรือยังคงไว้บนดิสก์เครื่องนี้?** (แนะนำ: คงไว้ก่อน ประหยัดและง่ายกว่า)
