# ประสิทธิภาพ (Performance)

บันทึกสิ่งที่ปรับ และตัวเลขที่วัดได้จริงบนเครื่องพัฒนา วันที่ 11 ธ.ค. 2026
ตัวเลขทั้งหมดมาจาก dev server บน localhost — **ไม่ใช่ผล benchmark บน production**

## 1. สิ่งที่ปรับในรอบนี้

- **Index**: migration `0004_production.sql` เพิ่ม index ตาม query จริง (`titles(kind,cat,genre)`, `episodes(title_id,sort,no)`, `comments(title_id,id)`, `progress(user_id)`, `film_requests(status,id)`, `notices` partial index ฯลฯ)
- **Transaction + lock**: แต้ม/ปลดล็อกใช้ transaction เดียวและ `select … for update` ลดการเขียนซ้ำ
- **Pagination แบบมีขอบเขต**: ประวัติแต้ม/audit/security log จำกัด 200/500 แถว
- **Health check**: `GET /health` ตรวจ DB คืน JSON เล็ก ไม่มีข้อมูลระบบภายใน
- **Cache headers**: middleware `server/middleware/security-headers.ts` ตั้ง `private, no-store` ให้ HTML/API และ `public, max-age=31536000, immutable` ให้ไฟล์ static
- **รูปภาพ**: โปสเตอร์การ์ดเพิ่ม `loading="lazy" decoding="async"` (hero ใช้ eager)
- **Rate limit**: ตัวนับใน PostgreSQL (ไม่ต้องใช้ Redis) ป้องกัน API abuse
- **แยกงานหนัก**: ตาราง `upload_jobs`/`processing_jobs` เตรียมรับ worker แยกจาก API (ยังไม่มี worker)

## 2. ตัวเลขที่วัดได้

### dev server (`vite dev`, localhost, ไม่มี CDN)

| รายการ | ค่า |
| --- | --- |
| `GET /` TTFB | 0.018 – 0.039 s (5 ครั้ง) |
| `GET /` ขนาด HTML | 40,408 B |
| `GET /health` | 0.0033 – 0.0045 s |
| `GET /posters/crash.jpg` | 200, 457,739 B, 0.0029 s (localhost) |

### build output

| รายการ | ค่า |
| --- | --- |
| `.vercel/output/static/assets` | 602 KB รวม 13 ไฟล์ |

### การทดสอบ

- `npm run test:app` : 85 tests ผ่าน
- typecheck / lint / build : ผ่าน

## 3. สิ่งที่ยังไม่ได้วัดหรือทำ (ตามจริง)

| งาน | สถานะ |
| --- | --- |
| CDN (Cloudflare/CloudFront) และ cache hit ratio | **Blocked** — ยังไม่มี CDN/บัญชีผู้ให้บริการ |
| HLS adaptive bitrate, startup time, buffering ratio | **Blocked** — ยังไม่มีไฟล์ HLS และ storage |
| FFmpeg worker / queue (Redis) | **Not started** |
| Load test หลายผู้ใช้พร้อมกัน | **Not tested** |
| Core Web Vitals (LCP/INP/CLS) บน production | **Not tested** |
| เปรียบเทียบก่อน/หลังปรับ | **ไม่มี baseline** จึงไม่อ้างว่าดีขึ้นเป็น % |

## 4. แผนวัดผลเมื่อมี CDN และ storage

1. ตั้ง `STORAGE_*` + `CDN_BASE_URL` และอัปโหลด HLS
2. วัด Cache-Control/HIT ratio ที่ CDN
3. วัด video startup และ buffering ด้วย player metrics endpoint (ยังไม่มี)
4. รัน load test (k6/artillery) กับ staging ที่มี PostgreSQL จริง
5. บันทึกตัวเลขก่อน/หลังในเอกสารนี้
