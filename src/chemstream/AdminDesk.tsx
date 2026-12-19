import { useEffect, useMemo, useState } from "react";
import { clsx } from "clsx";
import {
  GENRE_OPTIONS,
  KIND_OPTIONS,
  LIBRARY_OPTIONS,
  PARENT_OPTIONS,
} from "./catalog";
import {
  adminBoard,
  adminChat,
  adminDeleteRating,
  adminResetPassword,
  adminSetRatingHidden,
  adminSetVip,
  deleteComment,
  deleteNotice,
  deleteTitle,
  exportBackup,
  mediaStatus,
  getSecurityLogs,
  pruneRetentionNow,
  restoreBackup,
  saveEpisode,
  saveSettings,
  saveTitle,
  sendNotice,
  setCommentHidden,
  setReportStatus,
  setRequestStatus,
  updateMember,
  type TitleInput,
} from "./api";
import { AdminEpisodes } from "./AdminEpisodes";
import { AdminChatPanel, AdminOnlinePanel, AdminVipCodesPanel } from "./AdminOps";
import { DEFAULT_SITE_NAME } from "@/lib/seo/config";
import { AdminFeatured } from "./AdminFeatured";
import { AdminGenres, TitleGenrePicker } from "./AdminGenres";
import { AdminOgBackfill, AdminOgCard } from "./AdminOgCard";
import { AdminSmb } from "./AdminSmb";
import { resolveSrc, sanitizeHddKey } from "@/lib/media/source";
import { uploadFileToEpisode } from "./upload-client";

const field =
  "w-full rounded-xl border border-line bg-panel-2 px-3 py-2.5 text-sm text-fg outline-none";

type Board = Awaited<ReturnType<typeof adminBoard>>;
type Tab = "titles" | "eps" | "featured" | "genres" | "req" | "rep" | "people" | "online" | "chat" | "codes" | "settings";

const emptyTitle = (): TitleInput => ({
  slug: "",
  title: "",
  year: new Date().getFullYear(),
  kind: "หนัง",
  region: "ไทย",
  cat: "หนัง",
  parentCat: "ดูหนังออนไลน์",
  genre: "Drama",
  vip: false,
  price: 0,
  audio: "พากย์ไทย",
  score: 7,
  poster: "",
  originalTitle: "",
  blurb: "",
  synopsis: "",
  runtime: "45 นาที",
  status: "published",
});

const REQ_STATUS = ["รอดำเนินการ", "กำลังเพิ่ม", "เพิ่มแล้ว", "ปฏิเสธ"];
const REP_STATUS = ["รอตรวจสอบ", "กำลังแก้", "แก้ไขแล้ว"];

function parseFaq(raw: string): { q: string; a: string }[] {
  try {
    const parsed = JSON.parse(raw) as { q?: string; a?: string }[];
    if (!Array.isArray(parsed)) return [];
    return parsed.map((row) => ({ q: String(row.q ?? ""), a: String(row.a ?? "") }));
  } catch {
    return [];
  }
}

function withOption(options: string[], current: string): string[] {
  return current && !options.includes(current) ? [current, ...options] : options;
}

export function AdminDesk({ onToast, onChanged }: { onToast: (m: string) => void; onChanged?: () => void }) {
  const [tab, setTab] = useState<Tab>("titles");
  const [board, setBoard] = useState<Board | null>(null);
  const [form, setForm] = useState<TitleInput>(emptyTitle());
  const [titleId, setTitleId] = useState<number>(0);
  const [caps, setCaps] = useState<{
    hdd: {
      configured: boolean;
      local: boolean;
      remote: boolean;
      playbackMode: string;
      uploadFolder?: string;
      storesOnHdd?: boolean;
    };
    upload: { target: string; maxMb: number; chunkMb: number };
  } | null>(null);
  const [newSourceMode, setNewSourceMode] = useState<"none" | "upload" | "url" | "hdd">("none");
  const [newLink, setNewLink] = useState("");
  const [newFile, setNewFile] = useState<File | null>(null);
  const [addPct, setAddPct] = useState<number | null>(null);
  const [checkinPoints, setCheckinPoints] = useState("5");
  const [checkinBonus, setCheckinBonus] = useState("1");
  const [checkinBonusCap, setCheckinBonusCap] = useState("6");
  const [ffmpeg, setFfmpeg] = useState(false);
  const [ffmpegNote, setFfmpegNote] = useState("");
  const [envIssues, setEnvIssues] = useState<string[]>([]);
  const [secLogs, setSecLogs] = useState<{ id: number; kind: string; actor_id: string; detail: string; time: string }[]>([]);
  const [titleQ, setTitleQ] = useState("");
  const [catF, setCatF] = useState("ทั้งหมด");
  const [genreF, setGenreF] = useState("ทั้งหมด");
  const [vipF, setVipF] = useState("ทั้งหมด");
  const [parentF, setParentF] = useState("ทั้งหมด");
  const [reqF, setReqF] = useState("ทั้งหมด");
  const [repF, setRepF] = useState("ทั้งหมด");
  const [memberQ, setMemberQ] = useState("");
  const [memberFilter, setMemberFilter] = useState("all");
  const [memberPage, setMemberPage] = useState(1);
  const [adminPass, setAdminPass] = useState("");
  const [chatUnread, setChatUnread] = useState(0);
  const [chatEnabled, setChatEnabled] = useState(true);
  const [chatWelcome, setChatWelcome] = useState("");
  const [retentionPresenceDays, setRetentionPresenceDays] = useState("90");
  const [retentionChatDays, setRetentionChatDays] = useState("180");
  const [ads, setAds] = useState("");
  const [faq, setFaq] = useState("[]");
  const [noticeBody, setNoticeBody] = useState("");
  const [noticeUser, setNoticeUser] = useState("all");
  const [smbOpen, setSmbOpen] = useState(false);

  async function reload() {
    const next = await adminBoard();
    setBoard(next);
    setAds(next.settings.ads ?? "");
    setFaq(next.settings.faq ?? "[]");
    setCheckinPoints(next.settings.checkin_points ?? "5");
    setCheckinBonus(next.settings.checkin_streak_bonus ?? "1");
    setCheckinBonusCap(next.settings.checkin_streak_bonus_cap ?? "6");
    setChatEnabled((next.settings.chat_enabled ?? "1") !== "0");
    setChatWelcome(next.settings.chat_welcome ?? "");
    setRetentionPresenceDays(next.settings.retention_presence_days ?? "90");
    setRetentionChatDays(next.settings.retention_chat_days ?? "180");
    if (!titleId && next.titles[0]) setTitleId(next.titles[0].id);
  }

  useEffect(() => {
    void reload().catch((e: unknown) => onToast(e instanceof Error ? e.message : "โหลดแอดมินไม่สำเร็จ"));
    void mediaStatus()
      .then((s) => {
        setFfmpeg(s.ffmpeg);
        setFfmpegNote(s.note);
        setEnvIssues(s.issues ?? []);
        if (s.hdd && s.upload) setCaps({ hdd: s.hdd, upload: s.upload });
      })
      .catch(() => setFfmpegNote("ตรวจ ffmpeg ไม่ได้ — วางลิงก์สตรีมแทนการอัปโหลดคลิป"));
    void getSecurityLogs({ data: 50 })
      .then(setSecLogs)
      .catch(() => setSecLogs([]));
    void adminChat()
      .then((data) => setChatUnread(data.unread))
      .catch(() => setChatUnread(0));
    const poll = window.setInterval(() => {
      if (!document.hidden) {
        void adminChat()
          .then((data) => setChatUnread(data.unread))
          .catch(() => {});
      }
    }, 15000);
    return () => window.clearInterval(poll);
  }, []);

  const members = (board?.members ?? []).filter((m) => {
    const q = memberQ.trim().toLowerCase();
    if (q && !(m.display_name + m.email + m.username + m.user_id).toLowerCase().includes(q)) return false;
    const isVip = Boolean(m.vip_until && Date.parse(m.vip_until) > Date.now());
    if (memberFilter === "vip" && !isVip) return false;
    if (memberFilter === "banned" && !m.banned) return false;
    if (memberFilter === "active" && m.banned) return false;
    if (memberFilter === "admin" && m.role !== "admin") return false;
    return true;
  });
  const memberPageSize = 10;
  const memberPages = Math.max(1, Math.ceil(members.length / memberPageSize));
  const memberSlice = members.slice((memberPage - 1) * memberPageSize, memberPage * memberPageSize);
  const titles = (board?.titles ?? []).filter((m) => {
    const q = titleQ.trim().toLowerCase();
    if (q && !(m.title + m.cat + m.genre + (m.slug ?? "") + (m.parentCat ?? "")).toLowerCase().includes(q)) return false;
    if (catF !== "ทั้งหมด" && m.cat !== catF) return false;
    if (parentF !== "ทั้งหมด" && (m.parentCat || "") !== parentF) return false;
    if (genreF !== "ทั้งหมด" && m.genre !== genreF) return false;
    if (vipF === "vip" && !m.vip) return false;
    if (vipF === "free" && m.vip) return false;
    return true;
  });
  const requests = (board?.requests ?? []).filter((r) => reqF === "ทั้งหมด" || r.status === reqF);
  const reports = (board?.reports ?? []).filter((r) => repF === "ทั้งหมด" || r.status === repF);
  const slugHistory = (board?.redirects ?? []).filter((r) => r.title_id === form.id);
  const faqRows = parseFaq(faq);

  if (!board) {
    return <p className="text-sm text-muted">กำลังโหลดโต๊ะแอดมิน…</p>;
  }

  async function run(task: () => Promise<unknown>, ok: string) {
    try {
      await task();
      await reload();
      onChanged?.();
      onToast(ok);
    } catch (e) {
      onToast(e instanceof Error ? e.message : "ทำไม่สำเร็จ");
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-2xl font-extrabold">หน้าแอดมิน</h1>
      <div className="flex flex-wrap gap-2">
        {(
          [
            ["titles", `เนื้อหา (${board?.titles.length ?? 0})`],
            ["eps", "ตอน"],
            ["featured", "แนะนำหน้าแรก"],
            ["genres", "หมวดหมู่"],
            ["req", `ขอหนัง (${board?.requests.length ?? 0})`],
            ["rep", `แจ้งเสีย (${board?.reports.length ?? 0})`],
            ["people", `สมาชิก (${board?.members.length ?? 0})`],
            ["online", "ออนไลน์"],
            ["chat", chatUnread > 0 ? `แชท (${chatUnread})` : "แชท"],
            ["codes", "โค้ด VIP"],
            ["settings", "ตั้งค่า"],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            className={clsx("h-10 rounded-full px-4 text-sm", tab === id ? "bg-accent text-on-accent" : "border border-line text-muted")}
            onClick={() => setTab(id)}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === "titles" || tab === "eps" ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-accent/40 bg-panel p-3">
          <div>
            <p className="text-sm font-bold">ไฟล์หนังบน HDD ที่เราเตอร์ (SMB)</p>
            <p className="text-xs text-muted">เรียกดู/เลือกไฟล์จาก HDD แล้วผูกกับเรื่องหรือตอนได้ทีละหลายไฟล์</p>
          </div>
          <button
            type="button"
            className="h-10 rounded-xl bg-accent px-4 text-sm font-semibold text-on-accent"
            onClick={() => setSmbOpen(true)}
          >
            เพิ่มไฟล์จาก HDD
          </button>
        </div>
      ) : null}

      {tab === "titles" ? (
        <div className="flex flex-col gap-4">
          <AdminOgBackfill onToast={onToast} />
          <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-5">
            <input className={field} value={titleQ} onChange={(e) => setTitleQ(e.target.value)} placeholder="ค้นหาชื่อเรื่องหรือ slug" />
            <select className={field} value={parentF} onChange={(e) => setParentF(e.target.value)}>
              <option value="ทั้งหมด">ทุกหมวดหลัก</option>
              {PARENT_OPTIONS.map((c) => <option key={c}>{c}</option>)}
            </select>
            <select className={field} value={catF} onChange={(e) => setCatF(e.target.value)}>
              <option value="ทั้งหมด">ทุกคลัง</option>
              {LIBRARY_OPTIONS.map((c) => <option key={c}>{c}</option>)}
            </select>
            <select className={field} value={genreF} onChange={(e) => setGenreF(e.target.value)}>
              <option value="ทั้งหมด">ทุกแนว</option>
              {GENRE_OPTIONS.map((c) => <option key={c}>{c}</option>)}
            </select>
            <select className={field} value={vipF} onChange={(e) => setVipF(e.target.value)}>
              <option value="ทั้งหมด">VIP และฟรี</option>
              <option value="vip">เฉพาะ VIP</option>
              <option value="free">เฉพาะฟรี</option>
            </select>
          </div>
          <div className="grid gap-4 lg:grid-cols-2">
          <ul className="flex max-h-[36rem] flex-col gap-2 overflow-auto">
            {titles.length === 0 ? <li className="text-sm text-muted">ไม่พบเรื่องตามตัวกรอง</li> : null}
            {titles.map((m) => (
              <li key={m.id} className="rounded-2xl border border-line bg-panel p-3 text-sm">
                <div className="flex items-start gap-3">
                  {m.poster ? (
                    <a href={`/t/${m.slug ?? ""}`} target="_blank" rel="noopener noreferrer" className="shrink-0">
                      <img
                        src={m.poster}
                        alt={`โปสเตอร์ ${m.title}`}
                        className="h-20 w-14 rounded-lg border border-line object-cover"
                      />
                    </a>
                  ) : null}
                  <div>
                    <p className="font-semibold">{m.title}</p>
                    <p className="text-xs text-muted">{m.slug} · {m.parentCat || "—"} / {m.cat} · {m.genre} · {m.year} · {m.runtime || m.eps[0]?.dur || "—"} · {m.vip ? "VIP" : "ฟรี"}{m.status === "draft" ? " · ฉบับร่าง" : ""}</p>
                  </div>
                </div>
                <div className="mt-2 flex gap-2">
                  <button
                    type="button"
                    className="h-9 rounded-lg border border-line px-3 text-xs"
                    onClick={() =>
                      setForm({
                        id: m.id,
                        slug: m.slug ?? "",
                        title: m.title,
                        year: m.year,
                        kind: m.type,
                        region: m.region,
                        cat: m.cat,
                        parentCat: m.parentCat || "ดูหนังออนไลน์",
                        genre: m.genre,
                        vip: m.vip,
                        price: m.price,
                        audio: m.audio.join(","),
                        score: m.score,
                        poster: m.poster,
                        originalTitle: m.originalTitle || "",
                        blurb: m.desc,
                        synopsis: m.full,
                        runtime: m.runtime || m.eps[0]?.dur || "",
                        status: m.status === "draft" ? "draft" : "published",
                      })
                    }
                  >
                    แก้ไข
                  </button>
                  <button
                    type="button"
                    className="h-9 rounded-lg border border-danger px-3 text-xs text-danger"
                    onClick={() => {
                      if (!window.confirm(`ลบ “${m.title}” พร้อมตอนทั้งหมด?`)) return;
                      void run(() => deleteTitle({ data: m.id }), "ลบเรื่องแล้ว");
                    }}
                  >
                    ลบ
                  </button>
                </div>
              </li>
            ))}
          </ul>
          <form
            className="flex flex-col gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (addPct !== null) return;
              const okMessage = form.id
                ? "บันทึกเรื่องแล้ว ถ้าเปลี่ยน slug ลิงก์เก่าจะถูกเก็บเป็น 301"
                : newSourceMode === "upload" && newFile
                  ? `เพิ่มเรื่องและบันทึกไฟล์ลง${caps?.upload.target === "hdd" ? " HDD" : "เซิร์ฟเวอร์"} แล้ว`
                  : newSourceMode === "url" && newLink.trim()
                    ? "เพิ่มเรื่องและผูกลิงก์วิดีโอให้ตอนที่ 1 แล้ว"
                    : newSourceMode === "hdd" && newLink.trim()
                      ? "เพิ่มเรื่องและผูกพาธไฟล์ HDD ให้ตอนที่ 1 แล้ว"
                      : "เพิ่มเรื่องและตอนที่ 1 แล้ว";
              void run(async () => {
                const saved = await saveTitle({ data: form });
                if (form.id) return;
                let sourceType: "url" | "hdd" | "upload" | null = null;
                let src = "";
                let hddKey = "";
                if (newSourceMode === "upload" && newFile) {
                  if (!saved.episodeId) throw new Error("ไม่พบตอนที่ 1 ของเรื่องนี้");
                  setAddPct(0);
                  try {
                    await uploadFileToEpisode(newFile, saved.episodeId, {
                      chunkMb: caps?.upload.chunkMb,
                      onProgress: setAddPct,
                    });
                  } finally {
                    setAddPct(null);
                  }
                  sourceType = "upload";
                } else if (newSourceMode === "url" && newLink.trim()) {
                  const value = newLink.trim();
                  const resolved = resolveSrc(value);
                  if (!resolved) throw new Error("ลิงก์วิดีโอไม่ถูกต้อง ต้องเป็น https, .m3u8 หรือ CID ของ IPFS");
                  sourceType = "url";
                  src = resolved;
                } else if (newSourceMode === "hdd" && newLink.trim()) {
                  const key = sanitizeHddKey(newLink);
                  if (!key) throw new Error("พาธไฟล์บน HDD ไม่ถูกต้อง ต้องเป็นพาธสัมพัทธ์ ห้าม .. หรือพาธเต็ม");
                  sourceType = "hdd";
                  hddKey = key;
                }
                // Upload mode already saved the file key on the episode row in
                // finishUpload, so only URL / HDD-path modes need saveEpisode here.
                if ((sourceType === "url" || sourceType === "hdd") && saved.episodeId) {
                  await saveEpisode({
                    data: {
                      id: saved.episodeId,
                      titleId: saved.id,
                      no: 1,
                      title: "ตอนที่ 1",
                      dur: form.runtime || "—",
                      src,
                      subtitle: "",
                      sourceType,
                      hddKey,
                    },
                  });
                }
                setForm(emptyTitle());
                setNewSourceMode("none");
                setNewLink("");
                setNewFile(null);
                if (saved.id) setTitleId(saved.id);
              }, okMessage);
            }}
          >
            <input className={field} placeholder="ชื่อเรื่อง" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} />
            <input className={field} placeholder="slug เช่น dark-forest" value={form.slug} onChange={(e) => setForm({ ...form, slug: e.target.value })} />
            {slugHistory.length ? (
              <p className="text-xs text-muted">ลิงก์เก่าที่เด้ง 301: {slugHistory.map((r) => r.old_slug).join(", ")}</p>
            ) : (
              <p className="text-xs text-muted">แก้ slug แล้วระบบเก็บของเก่าไว้ทำ 301 ให้อัตโนมัติ</p>
            )}
            <div className="grid grid-cols-2 gap-2">
              <label className="text-xs text-muted">หมวดหมู่หลัก
                <select className={field} value={form.parentCat} onChange={(e) => setForm({ ...form, parentCat: e.target.value })}>
                  {withOption(PARENT_OPTIONS, form.parentCat).map((c) => <option key={c}>{c}</option>)}
                </select>
              </label>
              <label className="text-xs text-muted">คลัง / หมวดย่อย
                <select className={field} value={form.cat} onChange={(e) => setForm({ ...form, cat: e.target.value })}>
                  {withOption(LIBRARY_OPTIONS, form.cat).map((c) => <option key={c}>{c}</option>)}
                </select>
              </label>
              <label className="text-xs text-muted">แนว
                <select className={field} value={form.genre} onChange={(e) => setForm({ ...form, genre: e.target.value })}>
                  {withOption(GENRE_OPTIONS, form.genre).map((c) => <option key={c}>{c}</option>)}
                </select>
              </label>
              {form.id ? (
                <div className="sm:col-span-2">
                  <TitleGenrePicker key={form.id} titleId={form.id} onToast={onToast} />
                </div>
              ) : null}
              <label className="text-xs text-muted">ชนิดเรื่อง
                <select className={field} value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value })}>
                  {withOption(KIND_OPTIONS, form.kind).map((c) => <option key={c}>{c}</option>)}
                </select>
              </label>
              <input className={field} type="number" placeholder="ปีที่ฉาย" value={form.year} onChange={(e) => setForm({ ...form, year: Number(e.target.value) })} />
              <input className={field} type="number" step="0.1" placeholder="คะแนน" value={form.score} onChange={(e) => setForm({ ...form, score: Number(e.target.value) })} />
              <input className={field} placeholder="ประเทศ" value={form.region} onChange={(e) => setForm({ ...form, region: e.target.value })} />
              <input className={field} placeholder="ระยะเวลาเล่น" value={form.runtime} onChange={(e) => setForm({ ...form, runtime: e.target.value })} />
            </div>
            <input className={field} placeholder="เสียงพากย์/ซับ คั่นด้วยจุลภาค" value={form.audio} onChange={(e) => setForm({ ...form, audio: e.target.value })} />
            <label className="flex flex-col gap-1 text-xs text-muted">
              ชื่อต้นฉบับ / ภาษาอื่น (ไม่บังคับ)
              <input
                className={field}
                maxLength={200}
                placeholder="เช่น Crash Landing on You"
                value={form.originalTitle ?? ""}
                onChange={(e) => setForm({ ...form, originalTitle: e.target.value })}
              />
              <span className="text-[11px] leading-snug">
                ใช้ใน JSON-LD alternateName, og:title และการค้นหา — ไม่เปลี่ยนชื่อไทยหรือ h1
              </span>
            </label>
            <input className={field} placeholder="ลิงก์ปก" value={form.poster} onChange={(e) => setForm({ ...form, poster: e.target.value })} />
            <label className="text-xs text-muted">
              อัปโหลดปก (ไม่เกิน 1.5MB)
              <input
                className="mt-1 block w-full text-sm"
                type="file"
                accept="image/*"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (!file) return;
                  if (file.size > 1_500_000) {
                    onToast("ปกใหญ่เกิน 1.5MB ใช้ลิงก์รูปแทน");
                    return;
                  }
                  const reader = new FileReader();
                  reader.onload = () => setForm((prev) => ({ ...prev, poster: String(reader.result ?? "") }));
                  reader.readAsDataURL(file);
                }}
              />
            </label>
            {form.id ? (
              <AdminOgCard
                titleId={form.id}
                poster={form.poster}
                originalTitle={form.originalTitle ?? ""}
                year={form.year}
                siteLabel={DEFAULT_SITE_NAME}
                onToast={onToast}
              />
            ) : null}
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={form.vip} onChange={(e) => setForm({ ...form, vip: e.target.checked })} />
              VIP
              <input className={clsx(field, "max-w-28")} type="number" value={form.price} onChange={(e) => setForm({ ...form, price: Number(e.target.value) })} />
              แต้ม
            </label>
            <label className="text-xs text-muted">สถานะเผยแพร่
              <select
                className={field}
                value={form.status ?? "published"}
                onChange={(e) => setForm({ ...form, status: e.target.value === "draft" ? "draft" : "published" })}
              >
                <option value="published">เผยแพร่ (แสดงบนหน้าเว็บ)</option>
                <option value="draft">ฉบับร่าง (แอดมินเห็นเท่านั้น)</option>
              </select>
            </label>
            <input className={field} placeholder="คำโปรย" value={form.blurb} onChange={(e) => setForm({ ...form, blurb: e.target.value })} />
            <textarea className={clsx(field, "min-h-24")} placeholder="เรื่องย่อ" value={form.synopsis} onChange={(e) => setForm({ ...form, synopsis: e.target.value })} />
            {!form.id ? (
              <div className="flex flex-col gap-2 rounded-xl border border-line bg-panel-2 p-3">
                <p className="text-xs font-semibold">ไฟล์ตอนที่ 1 — บันทึกทันทีหลังเพิ่มเรื่อง</p>
                <p className="text-[11px] leading-relaxed text-muted">
                  โหมดบันทึกไฟล์:{" "}
                  {caps
                    ? caps.upload.target === "hdd"
                      ? `HDD โฟลเดอร์ ${caps.hdd.uploadFolder ?? "uploads"} (โหมด hdd)`
                      : "เซิร์ฟเวอร์เครื่องนี้ (โหมด local)"
                    : "กำลังตรวจการตั้งค่า HDD…"}
                </p>
                <select
                  className={field}
                  value={newSourceMode}
                  onChange={(e) => {
                    setNewSourceMode(e.target.value as "none" | "upload" | "url" | "hdd");
                    setNewFile(null);
                    setNewLink("");
                  }}
                >
                  <option value="none">ยังไม่ใส่ไฟล์ (เพิ่มตอนว่างก่อน)</option>
                  <option value="upload">อัปโหลดไฟล์วิดีโอลง HDD</option>
                  <option value="url">ลิงก์วิดีโอ / สตรีม (https, .m3u8, CID)</option>
                  <option value="hdd">พาธไฟล์บน HDD (เช่น Movies/ep1.mp4)</option>
                </select>
                {newSourceMode === "upload" ? (
                  <input
                    className="block w-full text-sm"
                    type="file"
                    accept="video/*,.mp4,.mkv,.webm,.mov,.m4v,.avi,.ts,.m3u8"
                    disabled={addPct !== null}
                    onChange={(e) => setNewFile(e.target.files?.[0] ?? null)}
                  />
                ) : null}
                {newSourceMode === "url" || newSourceMode === "hdd" ? (
                  <input
                    className={field}
                    value={newLink}
                    onChange={(e) => setNewLink(e.target.value)}
                    placeholder={
                      newSourceMode === "url"
                        ? "https://example.com/ep1.mp4 หรือ https://…/master.m3u8"
                        : "Movies/ep1.mp4 (พาธสัมพัทธ์ในโฟลเดอร์ HDD ที่ตั้งไว้)"
                    }
                  />
                ) : null}
                {newSourceMode === "hdd" ? (
                  <p className="text-[11px] leading-relaxed text-muted">
                    ใช้ได้ทั้ง HDD ที่เมาท์ในเซิร์ฟเวอร์ หรือ HDD บนเราเตอร์ที่ตั้ง HDD_BASE_URL
                    (ผู้ชมจะดึงผ่าน /api/media/hdd ตามโหมด redirect หรือ proxy) ห้ามใส่พาธเต็ม เช่น /mnt/… หรือ ..
                  </p>
                ) : null}
                {addPct !== null ? (
                  <div className="flex flex-col gap-1">
                    <p className="text-xs text-accent-2">กำลังอัปโหลด {addPct}%</p>
                    <div className="h-2 w-full overflow-hidden rounded-full bg-panel">
                      <div className="h-full bg-accent transition-all" style={{ width: `${addPct}%` }} />
                    </div>
                  </div>
                ) : null}
              </div>
            ) : null}
            <div className="flex gap-2">
              <button type="submit" className="h-11 flex-1 rounded-xl bg-accent font-semibold text-on-accent">{form.id ? "บันทึกการแก้ไข" : "เพิ่มเรื่อง"}</button>
              <button type="button" className="h-11 rounded-xl border border-line px-4 text-sm" onClick={() => setForm(emptyTitle())}>ล้างฟอร์ม</button>
            </div>
          </form>
          </div>
        </div>
      ) : null}

      {tab === "eps" ? (
        <AdminEpisodes
          board={board}
          titleId={titleId}
          onTitleChange={setTitleId}
          ffmpegNote={ffmpegNote}
          caps={caps}
          onRefresh={async () => {
            await reload();
            onChanged?.();
          }}
          onToast={onToast}
        />
      ) : null}

      {tab === "req" ? (
        <div className="flex flex-col gap-3">
          <select className={clsx(field, "max-w-xs")} value={reqF} onChange={(e) => setReqF(e.target.value)}>
            <option value="ทั้งหมด">ทุกสถานะ</option>
            {REQ_STATUS.map((s) => <option key={s}>{s}</option>)}
          </select>
        <ul className="flex flex-col gap-2">
          {requests.length === 0 ? <p className="text-sm text-muted">ยังไม่มีคำขอ</p> : null}
          {requests.map((r) => (
            <li key={r.id} className="rounded-2xl border border-line bg-panel p-3 text-sm">
              <p className="font-semibold">{r.title} · {r.kind}</p>
              <p className="text-xs text-muted">{r.author} · {r.time} · {r.detail || "—"} · {r.status}</p>
              <div className="mt-2 flex flex-wrap gap-2">
                {REQ_STATUS.map((status) => (
                  <button key={status} type="button" className={clsx("h-9 rounded-lg border px-3 text-xs", r.status === status ? "border-accent bg-accent text-on-accent" : "border-line")} onClick={() => void run(() => setRequestStatus({ data: { id: r.id, status } }), "อัปเดตคำขอแล้ว และแจ้งสมาชิกแล้ว")}>
                    {status}
                  </button>
                ))}
              </div>
            </li>
          ))}
        </ul>
        </div>
      ) : null}

      {tab === "rep" ? (
        <div className="flex flex-col gap-4">
          <select className={clsx(field, "max-w-xs")} value={repF} onChange={(e) => setRepF(e.target.value)}>
            <option value="ทั้งหมด">ทุกสถานะรายงาน</option>
            {REP_STATUS.map((s) => <option key={s}>{s}</option>)}
          </select>
          <ul className="flex flex-col gap-2">
            {reports.length === 0 ? <p className="text-sm text-muted">ยังไม่มีรายงาน</p> : null}
            {reports.map((r) => (
              <li key={r.id} className="rounded-2xl border border-line bg-panel p-3 text-sm">
                <p className="font-semibold">{r.movie_title} ตอน {r.episode_no} — {r.kind}</p>
                <p className="text-xs text-muted">{r.note || "—"} · {r.author} · {r.time} · {r.status}</p>
                <div className="mt-2 flex flex-wrap gap-2">
                  {REP_STATUS.map((status) => (
                    <button key={status} type="button" className={clsx("h-9 rounded-lg border px-3 text-xs", r.status === status ? "border-accent bg-accent text-on-accent" : "border-line")} onClick={() => void run(() => setReportStatus({ data: { id: r.id, status } }), "อัปเดตรายงานแล้ว และแจ้งสมาชิกแล้ว")}>
                      {status}
                    </button>
                  ))}
                </div>
              </li>
            ))}
          </ul>
          <h2 className="font-bold">คอมเม้นล่าสุด</h2>
          <ul className="flex flex-col gap-2">
            {(board?.comments ?? []).length === 0 ? <li className="text-sm text-muted">ยังไม่มีคอมเม้น</li> : null}
            {(board?.comments ?? []).map((c) => (
              <li key={c.id} className="flex items-start justify-between gap-3 rounded-xl border border-line bg-panel p-3 text-sm">
                <p><span className="font-semibold">{c.author}</span> · {c.title}{c.hidden ? " · ซ่อนอยู่" : ""}<br />{c.body}</p>
                <div className="flex shrink-0 gap-2">
                  <button type="button" className="h-9 rounded-lg border border-line px-3 text-xs" onClick={() => void run(() => setCommentHidden({ data: { id: c.id, hidden: !c.hidden } }), c.hidden ? "แสดงคอมเม้นแล้ว" : "ซ่อนคอมเม้นแล้ว")}>
                    {c.hidden ? "แสดง" : "ซ่อน"}
                  </button>
                  <button type="button" className="h-9 rounded-lg border border-danger px-3 text-xs text-danger" onClick={() => void run(() => deleteComment({ data: c.id }), "ลบคอมเม้นแล้ว")}>
                    ลบ
                  </button>
                </div>
              </li>
            ))}
          </ul>
          <h2 className="font-bold">รีวิว/คะแนนล่าสุด</h2>
          <ul className="flex flex-col gap-2">
            {(board?.ratings ?? []).length === 0 ? <li className="text-sm text-muted">ยังไม่มีรีวิว</li> : null}
            {(board?.ratings ?? []).map((r) => (
              <li key={r.id} className="flex items-start justify-between gap-3 rounded-xl border border-line bg-panel p-3 text-sm">
                <p>
                  <span className="font-semibold">{r.author}</span> · {r.title} ·{" "}
                  <span className="text-gold">{"★".repeat(r.stars)}</span>
                  {r.hidden ? " · ซ่อนอยู่" : ""}
                  {r.spoiler ? " · สปอยล์" : ""}
                  <br />
                  <span className="text-xs text-muted">{r.time}</span>
                  {r.review ? <><br />{r.review}</> : null}
                </p>
                <div className="flex shrink-0 gap-2">
                  <button type="button" className="h-9 rounded-lg border border-line px-3 text-xs" onClick={() => void run(() => adminSetRatingHidden({ data: { id: r.id, hidden: !r.hidden } }), r.hidden ? "แสดงรีวิวแล้ว" : "ซ่อนรีวิวแล้ว")}>
                    {r.hidden ? "แสดง" : "ซ่อน"}
                  </button>
                  <button type="button" className="h-9 rounded-lg border border-danger px-3 text-xs text-danger" onClick={() => void run(() => adminDeleteRating({ data: r.id }), "ลบรีวิวแล้ว")}>
                    ลบ
                  </button>
                </div>
              </li>
            ))}
          </ul>
          <h2 className="font-bold">การแจ้งเตือน</h2>
          <form
            className="grid gap-2 sm:grid-cols-[12rem_1fr_auto]"
            onSubmit={(e) => {
              e.preventDefault();
              void run(async () => {
                await sendNotice({ data: { userId: noticeUser, body: noticeBody } });
                setNoticeBody("");
              }, "ส่งแจ้งเตือนแล้ว");
            }}
          >
            <select className={field} value={noticeUser} onChange={(e) => setNoticeUser(e.target.value)}>
              <option value="all">ทุกสมาชิก</option>
              {(board?.members ?? []).map((m) => (
                <option key={m.user_id} value={m.user_id}>{m.display_name || m.email}</option>
              ))}
            </select>
            <input className={field} value={noticeBody} onChange={(e) => setNoticeBody(e.target.value)} placeholder="ข้อความถึงสมาชิก" />
            <button type="submit" className="h-11 rounded-xl bg-accent px-4 text-sm font-semibold text-on-accent">ส่ง</button>
          </form>
          <ul className="flex flex-col gap-2">
            {(board?.notices ?? []).length === 0 ? <li className="text-sm text-muted">ยังไม่มีการแจ้งเตือน</li> : null}
            {(board?.notices ?? []).map((n) => (
              <li key={n.id} className="flex items-start justify-between gap-3 rounded-xl border border-line bg-panel p-3 text-sm">
                <p>{n.body}<br /><span className="text-xs text-muted">{n.time} · {n.read ? "อ่านแล้ว" : "ยังไม่อ่าน"}</span></p>
                <button type="button" className="h-9 shrink-0 rounded-lg border border-danger px-3 text-xs text-danger" onClick={() => void run(() => deleteNotice({ data: n.id }), "ลบแจ้งเตือนแล้ว")}>ลบ</button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {tab === "people" ? (
        <div className="flex flex-col gap-3">
          <div className="grid gap-2 sm:grid-cols-2">
            <input
              className={field}
              value={memberQ}
              onChange={(e) => {
                setMemberQ(e.target.value);
                setMemberPage(1);
              }}
              placeholder="ค้นหาชื่อ อีเมล username หรือรหัสผู้ใช้"
            />
            <select
              className={field}
              value={memberFilter}
              aria-label="กรองสมาชิก"
              onChange={(e) => {
                setMemberFilter(e.target.value);
                setMemberPage(1);
              }}
            >
              <option value="all">ทั้งหมด</option>
              <option value="vip">VIP</option>
              <option value="active">ใช้งานได้ (ไม่ถูกแบน)</option>
              <option value="banned">ถูกแบน</option>
              <option value="admin">แอดมิน</option>
            </select>
          </div>
          <label className="text-xs text-muted">
            รหัสผ่านแอดมิน (ยืนยันตัวตนอีกครั้งก่อนแก้ไข/ตั้ง VIP/ลบ)
            <input
              className={clsx(field, "mt-1 max-w-sm")}
              type="password"
              value={adminPass}
              onChange={(e) => setAdminPass(e.target.value)}
              placeholder="รหัสผ่านบัญชีแอดมิน"
              autoComplete="current-password"
            />
          </label>
          {members.length === 0 ? <p className="text-sm text-muted">ไม่พบสมาชิก</p> : null}
          {memberSlice.map((m) => (
            <MemberRow
              key={m.user_id}
              member={m}
              password={adminPass}
              onSave={(patch) => run(() => updateMember({ data: patch }), "อัปเดตสมาชิกแล้ว")}
              onVip={(days) => run(() => adminSetVip({ data: { userId: m.user_id, days, password: adminPass } }), days > 0 ? "ตั้ง VIP แล้ว" : "ถอน VIP แล้ว")}
              onReset={(newPassword) =>
                run(
                  () => adminResetPassword({ data: { userId: m.user_id, newPassword } }),
                  "รีเซ็ตรหัสผ่านสมาชิกแล้ว (ออกจากระบบทุกเครื่องเดิมให้)",
                )
              }
            />
          ))}
          {memberPages > 1 ? (
            <div className="flex items-center justify-between gap-2 text-sm">
              <button
                type="button"
                className="h-9 rounded-lg border border-line px-3 disabled:opacity-40"
                disabled={memberPage <= 1}
                onClick={() => setMemberPage((p) => Math.max(1, p - 1))}
              >
                ก่อนหน้า
              </button>
              <span className="text-xs text-muted">หน้า {memberPage}/{memberPages} · {members.length} คน</span>
              <button
                type="button"
                className="h-9 rounded-lg border border-line px-3 disabled:opacity-40"
                disabled={memberPage >= memberPages}
                onClick={() => setMemberPage((p) => Math.min(memberPages, p + 1))}
              >
                ถัดไป
              </button>
            </div>
          ) : null}
        </div>
      ) : null}

      {tab === "featured" ? <AdminFeatured onToast={onToast} onChanged={onChanged} /> : null}

      {tab === "genres" ? <AdminGenres onToast={onToast} onChanged={onChanged} /> : null}

      {tab === "online" ? <AdminOnlinePanel onToast={onToast} /> : null}

      {tab === "chat" ? <AdminChatPanel onToast={onToast} onUnread={setChatUnread} /> : null}

      {tab === "codes" ? <AdminVipCodesPanel onToast={onToast} /> : null}

      {tab === "settings" ? (
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            void run(
              () =>
                saveSettings({
                  data: {
                    ads,
                    faq,
                    checkinPoints: Math.max(0, Math.floor(Number(checkinPoints) || 0)),
                    checkinBonus: Math.max(0, Math.floor(Number(checkinBonus) || 0)),
                    checkinBonusCap: Math.max(0, Math.floor(Number(checkinBonusCap) || 0)),
                    chatEnabled,
                    chatWelcome,
                    retentionPresenceDays: Math.max(1, Math.floor(Number(retentionPresenceDays) || 90)),
                    retentionChatDays: Math.max(7, Math.floor(Number(retentionChatDays) || 180)),
                    password: adminPass,
                  },
                }),
              "บันทึกการตั้งค่าแล้ว",
            );
          }}
        >
          <label className="text-sm">ติดต่อลงโฆษณา<textarea className={clsx(field, "mt-1 min-h-28")} value={ads} onChange={(e) => setAds(e.target.value)} placeholder="อีเมล ไลน์ หรือลิงก์ติดต่อ" /></label>
          <div className="flex flex-col gap-2">
            <p className="text-sm">วิธีแก้ดูไม่ได้</p>
            {faqRows.map((row, i) => (
              <div key={i} className="grid gap-2 sm:grid-cols-[1fr_1fr_auto]">
                <input className={field} value={row.q} placeholder="ปัญหา" onChange={(e) => {
                  const next = faqRows.map((item, idx) => idx === i ? { ...item, q: e.target.value } : item);
                  setFaq(JSON.stringify(next));
                }} />
                <input className={field} value={row.a} placeholder="วิธีแก้" onChange={(e) => {
                  const next = faqRows.map((item, idx) => idx === i ? { ...item, a: e.target.value } : item);
                  setFaq(JSON.stringify(next));
                }} />
                <button type="button" className="h-11 rounded-xl border border-danger px-3 text-xs text-danger" onClick={() => setFaq(JSON.stringify(faqRows.filter((_, idx) => idx !== i)))}>ลบ</button>
              </div>
            ))}
            <button type="button" className="h-10 w-fit rounded-xl border border-line px-3 text-sm" onClick={() => setFaq(JSON.stringify([...faqRows, { q: "", a: "" }]))}>เพิ่มข้อ</button>
          </div>
          <h2 className="mt-2 font-bold">แชทติดต่อแอดมิน</h2>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={chatEnabled} onChange={(e) => setChatEnabled(e.target.checked)} />
            เปิดรับแชทจากผู้เยี่ยมชมและสมาชิก
          </label>
          <label className="text-sm">
            ข้อความต้อนรับในหน้าต่างแชท
            <textarea className={clsx(field, "mt-1 min-h-20")} value={chatWelcome} onChange={(e) => setChatWelcome(e.target.value)} maxLength={500} />
          </label>
          <div className="grid gap-2 sm:grid-cols-2">
            <label className="text-xs text-muted">
              เก็บ presence (วัน)
              <input className={clsx(field, "mt-1")} type="number" min={1} max={3650} value={retentionPresenceDays} onChange={(e) => setRetentionPresenceDays(e.target.value)} />
            </label>
            <label className="text-xs text-muted">
              เก็บข้อความแชท (วัน)
              <input className={clsx(field, "mt-1")} type="number" min={7} max={3650} value={retentionChatDays} onChange={(e) => setRetentionChatDays(e.target.value)} />
            </label>
          </div>
          <label className="text-sm">
            รหัสผ่านแอดมิน (ยืนยันตัวตนก่อนบันทึกการตั้งค่า)
            <input className={clsx(field, "mt-1 max-w-sm")} type="password" value={adminPass} onChange={(e) => setAdminPass(e.target.value)} autoComplete="current-password" />
          </label>
          <h2 className="mt-2 font-bold">เช็คอินประจำวัน</h2>
          <div className="grid gap-2 sm:grid-cols-3">
            <label className="text-xs text-muted">
              แต้มพื้นฐานต่อวัน
              <input className={clsx(field, "mt-1")} type="number" min={0} max={1000} value={checkinPoints} onChange={(e) => setCheckinPoints(e.target.value)} />
            </label>
            <label className="text-xs text-muted">
              โบนัสต่อเนื่อง (แต้ม/วัน)
              <input className={clsx(field, "mt-1")} type="number" min={0} max={100} value={checkinBonus} onChange={(e) => setCheckinBonus(e.target.value)} />
            </label>
            <label className="text-xs text-muted">
              โบนัสสูงสุดกี่วันต่อเนื่อง
              <input className={clsx(field, "mt-1")} type="number" min={0} max={365} value={checkinBonusCap} onChange={(e) => setCheckinBonusCap(e.target.value)} />
            </label>
          </div>
          <p className="text-xs text-muted">
            ตัวอย่าง: แต้มพื้นฐาน {Math.max(0, Math.floor(Number(checkinPoints) || 0))} · วันที่ 2 ต่อเนื่องได้เพิ่ม {
              Math.max(0, Math.floor(Number(checkinBonus) || 0))
            } แต้ม/วัน สูงสุด {
              Math.max(0, Math.floor(Number(checkinBonusCap) || 0))
            } วัน
          </p>
          <p className={clsx("rounded-xl border p-3 text-sm", ffmpeg ? "border-ok/40 bg-ok/10 text-ok" : "border-gold/40 bg-gold/10 text-gold")}>{ffmpegNote}</p>
          {envIssues.length ? (
            <ul className="flex flex-col gap-1 rounded-xl border border-gold/40 bg-gold/10 p-3 text-xs text-gold">
              {envIssues.map((issue) => <li key={issue}>• {issue}</li>)}
            </ul>
          ) : (
            <p className="text-xs text-muted">ตรวจค่าสภาพแวดล้อมแล้ว ไม่พบปัญหา</p>
          )}
          <p className="text-xs text-muted">สำรองล่าสุด: {board?.settings.backup_at ? new Date(board.settings.backup_at).toLocaleString("th-TH") : "ยังไม่เคยสำรองจากหน้านี้"}</p>
          <div className="flex flex-wrap gap-2">
            <button type="submit" className="h-11 rounded-xl bg-accent px-4 font-semibold text-on-accent">บันทึก</button>
            <button
              type="button"
              className="h-11 rounded-xl border border-line px-4 text-sm"
              onClick={() =>
                void run(async () => {
                  const data = await exportBackup();
                  const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
                  const url = URL.createObjectURL(blob);
                  const a = document.createElement("a");
                  a.href = url;
                  a.download = "chemstream-backup.json";
                  a.click();
                  URL.revokeObjectURL(url);
                }, "ส่งออกสำรองข้อมูลแล้ว")
              }
            >
              สำรองฐานข้อมูล
            </button>
            <label className="inline-flex h-11 cursor-pointer items-center rounded-xl border border-line px-4 text-sm">
              กู้คืนจากไฟล์สำรอง
              <input
                type="file"
                accept="application/json,.json"
                className="sr-only"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = "";
                  if (!file) return;
                  if (file.size > 8_000_000) {
                    onToast("ไฟล์สำรองใหญ่เกิน 8MB");
                    return;
                  }
                  if (!window.confirm(`กู้คืนข้อมูลจาก “${file.name}”? ระบบจะรวมข้อมูล ไม่ลบของเดิม`)) return;
                  const phrase = window.prompt("พิมพ์ RESTORE เพื่อยืนยัน");
                  if (phrase !== "RESTORE") return;
                  void run(async () => {
                    const payload = await file.text();
                    const result = await restoreBackup({ data: { payload, phrase } });
                    if (result.warnings.length) onToast(result.warnings.join(" · "));
                  }, "กู้คืนข้อมูลสำเร็จ");
                }}
              />
            </label>
          </div>
          <h2 className="mt-2 font-bold">ความเป็นส่วนตัว</h2>
          <p className="text-xs text-muted">
            ลบข้อมูลที่เกินระยะเวลาเก็บ: แจ้งเตือน 180 วัน · security log 30 วัน · audit 365 วัน · rate limit 1 วัน
          </p>
          <button
            type="button"
            className="h-11 w-fit rounded-xl border border-line px-4 text-sm"
            onClick={() => void run(() => pruneRetentionNow(), "ลบข้อมูลตามกำหนดแล้ว")}
          >
            ลบข้อมูลตามกำหนด
          </button>
          <ul className="flex max-h-48 flex-col gap-1 overflow-auto text-xs">
            {secLogs.length === 0 ? <li className="text-muted">ยังไม่มีเหตุการณ์ด้านความปลอดภัย</li> : null}
            {secLogs.map((row) => (
              <li key={row.id} className="rounded-lg border border-line bg-panel px-3 py-2">
                {row.time} · {row.kind} · {row.actor_id || "—"}
                {row.detail ? <span className="text-muted"> — {row.detail}</span> : null}
              </li>
            ))}
          </ul>
          <h2 className="mt-2 font-bold">บันทึกการทำงานของแอดมิน</h2>
          <ul className="flex max-h-64 flex-col gap-1 overflow-auto text-xs">
            {(board?.audit ?? []).length === 0 ? <li className="text-muted">ยังไม่มีบันทึก</li> : null}
            {(board?.audit ?? []).map((row) => (
              <li key={row.id} className="rounded-lg border border-line bg-panel px-3 py-2">
                {row.time} · {row.action} · {row.target} · {row.actor_label || row.actor_id}
                {row.detail ? <span className="text-muted"> — {row.detail}</span> : null}
              </li>
            ))}
          </ul>
          <h2 className="mt-2 font-bold">แต้มล่าสุด</h2>
          <ul className="flex max-h-64 flex-col gap-1 overflow-auto text-xs">
            {(board?.points ?? []).length === 0 ? <li className="text-muted">ยังไม่มีรายการ</li> : null}
            {(board?.points ?? []).map((row) => (
              <li key={row.id} className="rounded-lg border border-line bg-panel px-3 py-2">
                {row.time} · {row.user_id} · {row.kind} · {row.delta > 0 ? `+${row.delta}` : row.delta} → {row.balance_after}
                {row.detail ? <span className="text-muted"> — {row.detail}</span> : null}
              </li>
            ))}
          </ul>
        </form>
      ) : null}

      <AdminSmb
        open={smbOpen}
        onClose={() => setSmbOpen(false)}
        onToast={onToast}
        onDone={reload}
        titles={(board?.titles ?? []).map((t) => ({ id: t.id, title: t.title, slug: t.slug ?? "" }))}
      />
    </div>
  );
}

function MemberRow({
  member,
  password,
  onSave,
  onVip,
  onReset,
}: {
  member: {
    user_id: string;
    display_name: string;
    username: string;
    email: string;
    coins: number;
    vip_until: string | null;
    banned: boolean;
    role: string;
    created_at: string;
    last_login: string | null;
    last_ip: string;
  };
  password: string;
  onSave: (patch: { userId: string; coins: number; vipDays: number | null; banned: boolean; password: string }) => void;
  onVip: (days: number) => void;
  onReset: (newPassword: string) => void;
}) {
  const [coins, setCoins] = useState(member.coins);
  const [vipDays, setVipDays] = useState("");
  const [banned, setBanned] = useState(member.banned);
  const [resetPass, setResetPass] = useState("");
  useEffect(() => {
    setCoins(member.coins);
    setBanned(member.banned);
    setVipDays("");
  }, [member.user_id, member.coins, member.banned, member.vip_until]);
  return (
    <form
      className="grid gap-2 rounded-2xl border border-line bg-panel p-3 text-sm sm:grid-cols-2"
      onSubmit={(e) => {
        e.preventDefault();
        onSave({
          userId: member.user_id,
          coins,
          vipDays: vipDays === "" ? null : Number(vipDays),
          banned,
          password,
        });
      }}
    >
      <p className="font-semibold sm:col-span-2">
        {member.display_name || member.email} · {member.role === "admin" ? "แอดมิน" : "สมาชิก"}
        {member.banned ? " · ถูกแบน" : ""}
        {member.vip_until && Date.parse(member.vip_until) > Date.now() ? " · VIP" : ""}
      </p>
      <p className="text-xs text-muted sm:col-span-2">
        ID {member.user_id} · username {member.username || "—"} · {member.email}
      </p>
      <p className="text-xs text-muted sm:col-span-2">
        VIP ถึง {member.vip_until ?? "—"} · สมัคร {member.created_at} · เข้าสู่ระบบล่าสุด {member.last_login ?? "—"} · IP {member.last_ip || "—"}
      </p>
      <input className={field} type="number" aria-label="แต้ม" value={coins} onChange={(e) => setCoins(Number(e.target.value))} />
      <input className={field} type="number" aria-label="ต่ออายุ VIP เป็นวัน" value={vipDays} placeholder="ต่อ VIP กี่วัน (0 = ยกเลิก)" onChange={(e) => setVipDays(e.target.value)} />
      <label className="flex items-center gap-2">
        <input type="checkbox" checked={banned} onChange={(e) => setBanned(e.target.checked)} /> แบน
      </label>
      <div className="flex flex-wrap gap-2">
        <button type="button" className="h-9 rounded-lg border border-gold px-3 text-xs text-gold" onClick={() => onVip(30)}>
          ตั้ง VIP 30 วัน
        </button>
        <button type="button" className="h-9 rounded-lg border border-line px-3 text-xs" onClick={() => onVip(0)}>
          ถอน VIP
        </button>
      </div>
      <button type="submit" className="h-10 rounded-xl bg-accent text-sm font-semibold text-on-accent sm:col-span-2">บันทึกสมาชิก</button>
      <div className="flex flex-wrap gap-2 border-t border-line pt-3 sm:col-span-2">
        <input
          className={clsx(field, "min-w-48 flex-1")}
          value={resetPass}
          autoComplete="new-password"
          onChange={(e) => setResetPass(e.target.value)}
          placeholder="ตั้งรหัสผ่านใหม่ให้สมาชิก (อย่างน้อย 8 ตัว)"
        />
        <button
          type="button"
          disabled={resetPass.length < 8}
          className="h-10 shrink-0 rounded-xl border border-danger px-3 text-xs text-danger disabled:opacity-50"
          onClick={() => {
            if (!window.confirm(`รีเซ็ตรหัสผ่านของ ${member.display_name || member.email}?`)) return;
            onReset(resetPass);
            setResetPass("");
          }}
        >
          รีเซ็ตรหัสผ่าน
        </button>
      </div>
    </form>
  );
}
