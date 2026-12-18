# CHEMSRTEAM / DooV2

แพลตฟอร์มดูหนังและซีรีส์ (ChemStream+) — TanStack Start + PostgreSQL + Better Auth

## สถาปัตยกรรม

| ชั้น | เทคโนโลยี |
| --- | --- |
| Frontend | React 19, TanStack Start/Router, Tailwind v4 |
| API | TanStack `createServerFn` (`src/chemstream/api.ts`) |
| Database | PostgreSQL (`DATABASE_URL`) / PGLite เฉพาะเครื่อง dev |
| Auth | Better Auth (email+password และ federated sign-in) |
| Migration | `migrations/*.sql` เรียงตามชื่อ |
| Tests | `node:test` + GitHub Actions |

## ติดตั้ง

```bash
npm ci
```

## ตั้งค่า Environment

คัดลอก `.env.example` ไปยังระบบ environment ของโฮสต์ (ห้าม commit ไฟล์ `.env`)

ค่าที่จำเป็นใน production:

- `DATABASE_URL` — PostgreSQL แบบ persistent
- `BETTER_AUTH_SECRET` — สุ่มอย่างน้อย 32 ตัวอักษร
- `BETTER_AUTH_URL` — URL จริงของเว็บ
- `ADMIN_EMAILS` — อีเมลแอดมิน คั่นด้วยจุลภาค

ถ้าไม่มี `DATABASE_URL` และตั้ง `VERCEL=1` หรือ `CHEM_REQUIRE_DB=1` ระบบจะ **หยุดทำงานทันที**
ไม่ยอมใช้ PGLite ชั่วคราวแทน

## Migration

```bash
npm run db:migrate     # ใช้ DATABASE_URL
```

- บน Vercel รันอัตโนมัติตอน `npm run build`
- บนเครื่อง dev ที่ไม่มี `DATABASE_URL` ระบบใช้ PGLite ที่เก็บไฟล์ไว้ใน `.data/pglite` (เปลี่ยนที่ได้ด้วย `PGLITE_DATA_DIR`) และ apply migration เอง
- ข้อมูลและบัญชีจึงอยู่ต่อหลังรีสตาร์ทเซิร์ฟเวอร์; โฟลเดอร์ `.data/` ถูก ignore ไม่ขึ้น repo
- ทุกไฟล์ถูกบันทึกในตาราง `_migrations` จึงไม่รันซ้ำ

## แอดมินคนแรก

ระบบสร้างบัญชีแอดมินหลักให้อัตโนมัติเมื่อเซิร์ฟเวอร์เริ่มทำงาน (`ensureBootstrapAdmin`):

| ค่า | ค่าเริ่มต้น | ตัวแปร |
| --- | --- | --- |
| login id | `chery_6969@hotmail.com` | `ADMIN_LOGIN_ID` |
| อีเมล | `chery_6969@hotmail.com` | `ADMIN_EMAIL` |
| รหัสผ่าน | `XXXX` (เฉพาะ dev/preview — ไม่เขียนไว้ในเอกสาร) | `ADMIN_PASSWORD` |

- สร้างเฉพาะเมื่อยังไม่มีบัญชี และตั้ง `profiles.role = 'admin'` ให้ทุกครั้งที่เริ่มระบบ
- รหัสผ่านถูกเก็บเป็น hash ในฐานข้อมูล (`account.password`) จึงไม่ต้องส่ง `ADMIN_PASSWORD` ซ้ำทุกครั้งที่รีสตาร์ท และไม่มีการเก็บรหัสเป็นข้อความธรรมดาในฐานข้อมูล
- รหัสเริ่มต้นสำหรับ dev/preview ถูกปิดไว้ในเอกสารนี้ (`XXXX`) — ตัวค่าคงที่ของระบบอยู่ใน `src/lib/auth/admin-seed-policy.ts` และ **production ไม่ใช้ค่านี้** (ดูหัวข้อ production ด้านล่าง)
- ถ้ามีบัญชีแอดมินอยู่แล้ว การรีสตาร์ทโดยไม่ตั้ง `ADMIN_*` จะไม่สร้างบัญชีที่สอง
- **production: ระบบจะไม่สร้างบัญชีแอดมินด้วยรหัสค่าเริ่มต้น** — ถ้า `ADMIN_PASSWORD` ว่าง เป็นรหัสเริ่มต้น หรือสั้นกว่า 10 ตัวอักษร ระบบจะข้ามการสร้างและเขียน log เตือน
- ตั้ง `ADMIN_PASSWORD` ที่แข็งแรงใน environment ของโฮสต์ แล้วเปลี่ยนรหัสจากหน้าโปรไฟล์ → ความปลอดภัยของบัญชี
- สิทธิ์แอดมินของบัญชีอื่นยังมาจาก `ADMIN_EMAILS` เท่านั้น (เข้าสู่ระบบด้วยอีเมลนั้นแล้วระบบเลื่อนสิทธิ์ + บันทึก `audit_logs`)
- กฎเดิมที่ "คนแรกที่สมัครเป็นแอดมิน" ถูกยกเลิกแล้ว เพราะทำให้ผู้เยี่ยมชมคนใดก็ได้ยึดระบบใหม่

## การยืนยันตัวตน 2 ขั้น (TOTP)

แอดมินควรเปิดก่อนใช้งานจริง:

1. เข้าสู่ระบบ → โปรไฟล์ → **ความปลอดภัยของบัญชี**
2. **เปิดการยืนยันตัวตน 2 ขั้น** → กรอกรหัสผ่านปัจจุบัน
3. ใส่คีย์ที่แสดงในแอปยืนยันตัวตน (Google Authenticator, Authy, 1Password) แล้วกรอกรหัส 6 หลักเพื่อยืนยัน
4. เก็บรหัสสำรอง 10 ชุดที่แสดงครั้งเดียวไว้

ครั้งต่อไปที่เข้าสู่ระบบ ต้องกรอกรหัส 6 หลัก ถ้าทำอุปกรณ์หายให้ใช้รหัสสำรอง ปิด 2FA ได้จากหน้าเดียวกันด้วยรหัสผ่าน

**บังคับใช้:** หน้าแอดมินและ API ของแอดมินทุกตัวจะปฏิเสธ (`requireAdmin`) จนกว่าบัญชีจะเปิด 2FA เสร็จ
บัญชีที่ยังไม่เปิดจะเห็นข้อความ "ต้องเปิดใช้ 2FA ก่อน" พร้อมปุ่มไปหน้าความปลอดภัยของบัญชี

ปลั๊กอินที่ใช้: `twoFactor` และ `username` ของ Better Auth — ตาราง/คอลัมน์อยู่ใน `migrations/0006_mfa.sql`
รหัส TOTP ถูกเข้ารหัสก่อนเก็บ และรหัสสำรองถูก hash

## แหล่งวิดีโอ 3 แบบ (ลิงก์ / HDD / อัปโหลด)

ทุกตอนเก็บ `source_type` เดียวในตาราง `episodes` (`url`, `hdd`, `upload`) พร้อม `fallback_url`, `hdd_key` และ `subtitles` (JSON ของ track .vtt) จาก `migrations/0007_media.sql`

| แบบ | เก็บอะไร | วิธีเล่น |
| --- | --- | --- |
| `url` | `src` เป็น https `.mp4` / `.m3u8` หรือ CID ของ IPFS | เล่นตรงด้วย `<video>` และสลับไป `fallback_url` อัตโนมัติเมื่อลิงก์หลักโหลดไม่ได้ |
| `hdd` | `hdd_key` เป็นพาธสัมพัทธ์ใต้ HDD | `/api/media/hdd?key=…` — รองรับ Range 206, `redirect` หรือ `proxy` ตาม `HDD_PLAYBACK_MODE` |
| `upload` | `hdd_key`/`storage_key` ของไฟล์ที่รับมา | เส้นทางเดียวกัน หลังคัดลอกลง HDD หรือดิสก์แล้ว |

### ตั้งค่า HDD ที่เชื่อมกับเราเตอร์

| ตัวแปร | ความหมาย |
| --- | --- |
| `HDD_LOCAL_DIR` | โฟลเดอร์ที่เมานต์จาก HDD/เราเตอร์ (แนะนำ — อ่านไฟล์ตรงด้วย Range) |
| `HDD_BASE_URL` | URL ของ WebDAV หรือ file server บนเราเตอร์ (ห้ามฝัง username/password ใน URL) |
| `HDD_ROOT` | โฟลเดอร์ย่อยบน HDD เช่น `Movies` |
| `HDD_UPLOAD_DIR` | โฟลเดอร์เก็บไฟล์ที่อัปโหลด (ค่าเริ่มต้น `uploads`) |
| `HDD_USERNAME`, `HDD_PASSWORD` | Basic auth สำหรับ WebDAV — ใช้ฝั่งเซิร์ฟเวอร์เท่านั้น ไม่ส่งออกไปเบราว์เซอร์ |
| `HDD_PLAYBACK_MODE` | `redirect` (ค่าเริ่มต้น — เบราว์เซอร์ไปดึงจาก HDD เอง ไม่กินแบนด์วิดท์เว็บ) หรือ `proxy` (สตรีมผ่านเว็บ พร้อม CORS) |
| `HDD_PUBLIC_TOKEN` | token ที่แนบให้ลิงก์ redirect ถ้าเราเตอร์กำหนด |
| `HDD_TIMEOUT_MS` | เวลารอสูงสุดต่อคำขอ (ค่าเริ่มต้น 15000) |
| `MEDIA_CORS_ORIGINS` | origin ที่อนุญาตให้ดึงไฟล์ คั่นด้วยจุลภาค หรือ `*` (ปกติไม่ต้องตั้งเพราะเล่นจากโดเมนเดียวกัน) |

Seek ทำงานด้วย HTTP Range: `GET /api/media/hdd?key=Movies/a.mp4` + `Range: bytes=1000000-` → `206` พร้อม `Content-Range`
ไฟล์ใหญ่ไม่ถูกอ่านเข้าแรม — อ่านจากดิสก์เป็น stream หรือให้เบราว์เซอร์ไปดึงจาก HDD โดยตรง

### อัปโหลดแบบแบ่งชิ้น

| ตัวแปร | ความหมาย |
| --- | --- |
| `UPLOAD_TARGET` | `hdd` หรือ `local` (ค่าเริ่มต้น `hdd` เมื่อตั้ง HDD แล้ว) |
| `UPLOAD_TEMP_DIR` | โฟลเดอร์ไฟล์ชั่วคราว (ค่าเริ่มต้นใน temp ของระบบ) |
| `UPLOAD_LOCAL_DIR` | โฟลเดอร์เก็บไฟล์เมื่อไม่มี HDD (เช่น VPS ที่มีดิสก์เอง) |
| `UPLOAD_MAX_MB` | ขนาดสูงสุดต่อไฟล์ (ค่าเริ่มต้น 4096 MB) |
| `UPLOAD_CHUNK_MB` | ขนาดชิ้นที่รับต่อคำขอ (ค่าเริ่มต้น 8 MB) |
| `UPLOAD_MIN_FREE_MB` | พื้นที่ว่างขั้นต่ำที่ต้องเหลือ (ค่าเริ่มต้น 512 MB) |
| `UPLOAD_STALE_HOURS` | งานอัปโหลดที่ค้างนานเกินกำหนดจะถูกปิด และไฟล์ `*.part` ถูกลบ (ค่าเริ่มต้น 6 ชั่วโมง) |
| `MEDIA_KEY_CACHE_MS` | ระยะเวลาแคชผล "key นี้เล่นได้ไหม" ต่อ Range request (ค่าเริ่มต้น 30000 ms, `0` = ปิด) |

ลำดับการทำงาน: `POST /api/media/upload?action=start` → `PUT …&action=chunk&id=…&offset=…` ทีละชิ้น → `POST …?action=complete`
ระบบตรวจพื้นที่ว่างก่อนเริ่ม, ตรวจนามสกุล/MIME, เขียนแต่ละชิ้นลงดิสก์ด้วย stream, ย้ายไฟล์ลง HDD, บันทึก `media_assets`/`upload_jobs` แล้วลบไฟล์ชั่วคราว
งานอัปโหลดที่ค้างนานกว่า `UPLOAD_STALE_HOURS` จะถูกปิดเป็น `expired` และไฟล์ `.part` ที่ไม่มีงานใช้งานอยู่จะถูกลบ — ไฟล์ที่อัปโหลดสำเร็จอยู่ในโฟลเดอร์เก็บ ไม่ใช่โฟลเดอร์ชั่วคราว จึงไม่ถูกลบ
ทุกชิ้นที่ส่งมาจะต่ออายุ session ก่อนเขียนลงดิสก์ และงานที่กำลังเขียนอยู่ในโปรเซสเดียวกันจะถูกข้ามเสมอ จึงไม่มีทางลบไฟล์ที่กำลังรับข้อมูลอยู่
ถ้ารันหลายอินสแตนซ์ ให้แยก `UPLOAD_TEMP_DIR` ของแต่ละตัว หรือใช้ดิสก์ร่วมที่ล็อกไฟล์ได้
รูปปก: `POST /api/media/upload?action=poster&filename=…` — ตัด EXIF/XMP/Photoshop metadata ก่อนเก็บ

### สแกนไฟล์บน HDD

หน้าแอดมิน → แท็บ **ตอน** → **สแกนไฟล์วิดีโอบน HDD**
- `Show.S01E02.mp4` → เรื่อง `Show` ตอน 2; `Movie.mp4` → ตอน 1
- สร้างเรื่องใหม่เมื่อยังไม่มี และอัปเดตเฉพาะแหล่งเล่น (`source_type`, `hdd_key`) ไม่ทับโปสเตอร์ เรื่องย่อ หรือราคา VIP ที่แก้ไว้
- จำกัด 500 ไฟล์ต่อครั้ง และบันทึกผลลง `audit_logs`

## Storage และ FFmpeg

- ต้องตั้ง `STORAGE_ENDPOINT`, `STORAGE_BUCKET`, `STORAGE_ACCESS_KEY`, `STORAGE_SECRET_KEY` ครบทั้งสี่
- `CDN_BASE_URL` ใช้เสิร์ฟ HLS/โปสเตอร์
- ถ้าไม่ได้ตั้ง HDD แอดมินยังผูกตอนด้วยลิงก์ `https://`, `.m3u8` หรือ CID ของ IPFS ได้ตามเดิม
- ตาราง `upload_jobs` และ `processing_jobs` เตรียมไว้สำหรับ worker แปลงไฟล์แล้ว
  แต่ **ยังไม่มี worker ที่รัน FFmpeg จริง** ในรีโปนี้ (ต้องมี worker + object storage ก่อน)

## Backup / Restore

- หน้าแอดมิน → ตั้งค่า → "สำรองฐานข้อมูล" ดาวน์โหลด JSON (มี `instanceId`)
- "กู้คืนจากไฟล์สำรอง" เป็นแบบ merge: upsert ตาม id ไม่ลบข้อมูลเดิม
- ต้องพิมพ์ `RESTORE` และ `instanceId` ต้องตรงกับฐานข้อมูลปลายทาง
- ไฟล์ภาพ/วิดีโอให้สำรองที่ object storage แยก

## Security

รายการตรวจความปลอดภัยทั้งหมด (IP ต้นทาง, ข้อมูลเจ้าของ, โดเมน, แอดมิน, log) อยู่ที่ [SECURITY.md](SECURITY.md)

- ทุก API ตรวจสิทธิ์จาก server (`requireAdmin`, `requireActive`) ไม่เชื่อ role จาก client
- บัญชีที่ถูกแบนอ่าน/เขียนเนื้อหาไม่ได้ (คืนสตรีมว่าง)
- แต้มทุกครั้งผ่าน ledger `point_transactions` มี before/after + idempotency key
- จำกัดความถี่: คอมเมนท์ 10 ครั้ง/ชั่วโมง ต่อผู้ใช้ (`rate_limits`)
- ให้แต้มคอมเมนท์เฉพาะคอมเมนท์แรกของแต่ละเรื่อง และให้แต้มดูจบเฉพาะครั้งแรกของตอน
- ทุกการกระทำของแอดมินถูกบันทึกใน `audit_logs`

## ทดสอบ

```bash
npm run typecheck
npm test
npm run lint
npm run build
```

CI อยู่ที่ `.github/workflows/ci.yml` (typecheck, lint, unit tests, build)

## Deployment

1. ตั้ง environment ทั้งหมด
2. `npm run build` (จะรัน migration ให้อัตโนมัติเมื่อมี `DATABASE_URL`)
3. เปิด `GET /` ให้ได้ 200 และตรวจ `/t/<slug>`
4. ตรวจหน้าแอดมิน: สมาชิก, แต้ม, audit log, env warnings

## Troubleshooting

| อาการ | สาเหตุ / วิธีแก้ |
| --- | --- |
| `DATABASE_URL is required` | โฮสต์เป็น production แต่ยังไม่ตั้ง DATABASE_URL |
| เข้าแอดมินไม่ได้ | อีเมลไม่อยู่ใน `ADMIN_EMAILS` หรือโปรไฟล์ยังไม่ถูกสร้าง (ให้ login ใหม่) |
| ใส่รหัสผ่านแล้วขอรหัส 6 หลัก | บัญชีนี้เปิด 2FA ไว้ — ใส่รหัสจากแอปยืนยันตัวตน หรือใช้รหัสสำรอง |
| ลืมรหัสแอดมิน | ตั้ง `ADMIN_PASSWORD` ใหม่ไม่ได้ผลกับบัญชีที่มีอยู่ — ต้องรีเซ็ตที่ฐานข้อมูล หรือสร้างบัญชีใหม่ด้วย `ADMIN_LOGIN_ID`/`ADMIN_EMAIL` อื่น |
| วิดีโอไม่เล่น | ลิงก์ตอนว่าง/ไม่ใช่ https, m3u8 หรือ CID — หรือไฟล์ HDD เข้าถึงไม่ได้ ระบบจะสลับไปลิงก์สำรองให้ถ้ามี |
| เปิดหน้าแอดมินไม่ได้ | แอดมินต้องเปิด 2FA ที่โปรไฟล์ → ความปลอดภัยของบัญชี ก่อน |
| อัปโหลดไม่เริ่ม | ยังไม่ตั้ง `HDD_LOCAL_DIR`/`HDD_BASE_URL` หรือพื้นที่ว่างต่ำกว่า `UPLOAD_MIN_FREE_MB` |
| แต้มไม่เพิ่ม | ได้แต้มเฉพาะครั้งแรกต่อเรื่อง/ตอน หรือติด rate limit |
| ซับไม่ขึ้น | ต้องเป็น `.vtt` (ระบบแปลง `.srt` ให้ตอนอัปโหลดในหน้าแอดมิน) |

## งานที่ยังเหลือ (ต้องมี credential/บริการจากเจ้าของระบบ)

- FFmpeg HLS ladder (แปลงไฟล์ที่อัปโหลดเป็นหลายความละเอียด) — ต้องมี worker host ที่รัน ffmpeg ได้
- Signed URL สำหรับสตรีม VIP (ต้องมี storage keys)
- ทดสอบ WebDAV กับเราเตอร์จริงและการเล่นผ่าน redirect (ต้องมี HDD ของเจ้าของ)
- Redis queue สำหรับงานเบื้องหลังขนาดใหญ่
- E2E tests ที่รันกับฐานข้อมูลจริง
