import { useEffect, useState } from "react";
import { clsx } from "clsx";
import {
  adminChat,
  adminChatDelete,
  adminChatRead,
  adminChatReply,
  adminOnline,
  adminVipCodes,
  generateVipCodes,
  revokeVipCode,
  type AdminChatThread,
} from "./api";

const field =
  "w-full rounded-xl border border-line bg-panel-2 px-3 py-2.5 text-sm text-fg outline-none";

/** Admin: online members and guests (last 5 minutes). */
export function AdminOnlinePanel({ onToast }: { onToast: (m: string) => void }) {
  const [data, setData] = useState<Awaited<ReturnType<typeof adminOnline>> | null>(null);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    let alive = true;
    async function load() {
      try {
        const next = await adminOnline();
        if (alive) setData(next);
      } catch (e) {
        if (alive) onToast(e instanceof Error ? e.message : "โหลดรายชื่อออนไลน์ไม่สำเร็จ");
      } finally {
        if (alive) setLoading(false);
      }
    }
    void load();
    const timer = window.setInterval(() => {
      if (!document.hidden) void load();
    }, 15000);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [onToast]);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-bold">ออนไลน์ตอนนี้ · {data?.total ?? 0} คน</h2>
        <button
          type="button"
          className="h-9 rounded-lg border border-line px-3 text-xs"
          onClick={() => {
            void adminOnline()
              .then(setData)
              .catch((e: unknown) => onToast(e instanceof Error ? e.message : "โหลดไม่สำเร็จ"));
          }}
        >
          รีเฟรช
        </button>
      </div>
      <p className="text-xs text-muted">นับผู้ที่เปิดหน้าเว็บภายใน 5 นาทีล่าสุด · สมาชิก {data?.members.length ?? 0} · ผู้เยี่ยมชม {data?.guests.length ?? 0}</p>
      {loading ? <p className="text-sm text-muted">กำลังโหลด…</p> : null}
      {data && data.members.length > 0 ? (
        <section>
          <h3 className="mb-2 text-sm font-bold">สมาชิกที่ออนไลน์</h3>
          <ul className="flex flex-col gap-2">
            {data.members.map((m) => (
              <li key={m.key} className="rounded-xl border border-line bg-panel p-3 text-sm">
                <p className="font-semibold">{m.name}</p>
                <p className="text-xs text-muted">IP {m.ip || "—"} · หน้า {m.path} · ล่าสุด {m.lastSeen}</p>
                <p className="truncate text-[11px] text-muted">{m.userAgent || "—"}</p>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {data && data.guests.length > 0 ? (
        <section>
          <h3 className="mb-2 text-sm font-bold">ผู้เยี่ยมชม (ไม่ล็อกอิน)</h3>
          <ul className="flex flex-col gap-2">
            {data.guests.map((g) => (
              <li key={g.key} className="rounded-xl border border-line bg-panel p-3 text-sm">
                <p className="font-semibold">ผู้เยี่ยมชม</p>
                <p className="text-xs text-muted">IP {g.ip || "—"} · หน้า {g.path} · ล่าสุด {g.lastSeen}</p>
                <p className="truncate text-[11px] text-muted">{g.userAgent || "—"}</p>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {data && data.total === 0 ? <p className="text-sm text-muted">ยังไม่มีใครออนไลน์</p> : null}
    </div>
  );
}

/** Admin chat inbox: threads, unread count, reply and step-up delete. */
export function AdminChatPanel({
  onToast,
  onUnread,
}: {
  onToast: (m: string) => void;
  onUnread?: (n: number) => void;
}) {
  const [threads, setThreads] = useState<AdminChatThread[]>([]);
  const [enabled, setEnabled] = useState(true);
  const [unread, setUnread] = useState(0);
  const [selected, setSelected] = useState<string>("");
  const [reply, setReply] = useState("");
  const [adminPass, setAdminPass] = useState("");
  const [busy, setBusy] = useState(false);

  async function load() {
    try {
      const data = await adminChat();
      setThreads(data.threads);
      setUnread(data.unread);
      setEnabled(data.enabled);
      onUnread?.(data.unread);
      setSelected((cur) => {
        if (cur && data.threads.some((t) => t.threadKey === cur)) return cur;
        return data.threads[0]?.threadKey ?? "";
      });
    } catch (e) {
      onToast(e instanceof Error ? e.message : "โหลดแชทไม่สำเร็จ");
    }
  }

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => {
      if (!document.hidden) void load();
    }, 10000);
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const current = threads.find((t) => t.threadKey === selected) ?? null;

  useEffect(() => {
    if (!current || current.unread === 0) return;
    void adminChatRead({ data: { threadKey: current.threadKey } })
      .then(() => load())
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current?.threadKey, current?.unread]);

  async function sendReply() {
    if (!current || !reply.trim() || busy) return;
    setBusy(true);
    try {
      await adminChatReply({ data: { threadKey: current.threadKey, body: reply } });
      setReply("");
      await load();
    } catch (e) {
      onToast(e instanceof Error ? e.message : "ตอบกลับไม่สำเร็จ");
    } finally {
      setBusy(false);
    }
  }

  async function removeThread() {
    if (!current) return;
    if (!window.confirm("ลบข้อความทั้งหมดในห้องแชทนี้?")) return;
    setBusy(true);
    try {
      await adminChatDelete({ data: { threadKey: current.threadKey, password: adminPass } });
      onToast("ลบห้องแชทแล้ว");
      await load();
    } catch (e) {
      onToast(e instanceof Error ? e.message : "ลบไม่สำเร็จ");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-bold">กล่องแชท · ยังไม่อ่าน {unread}</h2>
        <span className={clsx("rounded-full border px-3 py-1 text-xs", enabled ? "border-ok/40 text-ok" : "border-danger/40 text-danger")}>
          {enabled ? "เปิดรับแชท" : "ปิดรับแชท (แก้ที่ตั้งค่า)"}
        </span>
      </div>
      {threads.length === 0 ? <p className="text-sm text-muted">ยังไม่มีข้อความแชท</p> : null}
      <div className="grid gap-3 lg:grid-cols-[280px_1fr]">
        <ul className="flex max-h-[460px] flex-col gap-2 overflow-y-auto">
          {threads.map((t) => (
            <li key={t.threadKey}>
              <button
                type="button"
                onClick={() => setSelected(t.threadKey)}
                className={clsx(
                  "w-full rounded-xl border p-3 text-left text-sm",
                  t.threadKey === selected ? "border-accent bg-panel-2" : "border-line bg-panel",
                )}
              >
                <span className="flex items-center justify-between gap-2">
                  <span className="font-semibold">{t.name}</span>
                  {t.unread > 0 ? (
                    <span className="rounded-full bg-danger px-2 py-0.5 text-[10px] font-bold text-white">{t.unread}</span>
                  ) : null}
                </span>
                <span className="mt-1 block text-xs text-muted">
                  {t.kind === "member" ? "สมาชิก" : "ผู้เยี่ยมชม"} · {t.online ? "ออนไลน์" : "ออฟไลน์"} · {t.lastTime}
                </span>
                {t.contact ? <span className="block truncate text-[11px] text-muted">ติดต่อ: {t.contact}</span> : null}
              </button>
            </li>
          ))}
        </ul>
        {current ? (
          <div className="flex min-h-[360px] flex-col rounded-2xl border border-line bg-panel">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line p-3">
              <div>
                <p className="text-sm font-bold">{current.name}</p>
                <p className="text-xs text-muted">
                  {current.kind === "member" ? `สมาชิก ${current.userId ?? ""}` : `ผู้เยี่ยมชม ${current.anonId ?? ""}`}
                  {current.contact ? ` · ${current.contact}` : ""}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  className={clsx(field, "h-9 w-40 py-1.5 text-xs")}
                  type="password"
                  value={adminPass}
                  onChange={(e) => setAdminPass(e.target.value)}
                  placeholder="รหัสผ่านแอดมิน (ลบ)"
                  autoComplete="current-password"
                />
                <button
                  type="button"
                  disabled={busy || !adminPass}
                  className="h-9 rounded-lg border border-danger px-3 text-xs text-danger disabled:opacity-50"
                  onClick={() => void removeThread()}
                >
                  ลบห้องแชท
                </button>
              </div>
            </div>
            <div className="flex flex-1 flex-col gap-2 overflow-y-auto p-3">
              {current.messages.map((m) => (
                <div
                  key={m.id}
                  className={clsx(
                    "max-w-[85%] rounded-2xl px-3 py-2 text-sm",
                    m.sender === "admin" ? "self-end bg-accent text-on-accent" : "self-start border border-line bg-panel-2",
                  )}
                >
                  <p className="whitespace-pre-wrap break-words">{m.body}</p>
                  <p className={clsx("mt-1 text-[10px]", m.sender === "admin" ? "text-on-accent/70" : "text-muted")}>
                    {m.sender === "admin" ? m.name || "แอดมิน" : m.name} · {m.time}
                  </p>
                </div>
              ))}
            </div>
            <form
              className="flex gap-2 border-t border-line p-3"
              onSubmit={(e) => {
                e.preventDefault();
                void sendReply();
              }}
            >
              <input
                className={field}
                value={reply}
                onChange={(e) => setReply(e.target.value)}
                placeholder="พิมพ์ตอบกลับ…"
                maxLength={1000}
                aria-label="ข้อความตอบกลับ"
              />
              <button
                type="submit"
                disabled={busy || !reply.trim()}
                className="h-11 shrink-0 rounded-xl bg-accent px-4 text-sm font-semibold text-on-accent disabled:opacity-50"
              >
                ส่ง
              </button>
            </form>
          </div>
        ) : null}
      </div>
    </div>
  );
}

type VipCodeRow = Awaited<ReturnType<typeof adminVipCodes>>["codes"][number];

/** Admin: generate/list/revoke VIP codes. Plaintext is shown once after creation. */
export function AdminVipCodesPanel({ onToast }: { onToast: (m: string) => void }) {
  const [rows, setRows] = useState<VipCodeRow[]>([]);
  const [count, setCount] = useState("1");
  const [vipDays, setVipDays] = useState("30");
  const [label, setLabel] = useState("");
  const [note, setNote] = useState("");
  const [maxUses, setMaxUses] = useState("1");
  const [expiresInDays, setExpiresInDays] = useState("");
  const [adminPass, setAdminPass] = useState("");
  const [plain, setPlain] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  async function load() {
    try {
      const data = await adminVipCodes();
      setRows(data.codes);
    } catch (e) {
      onToast(e instanceof Error ? e.message : "โหลดโค้ด VIP ไม่สำเร็จ");
    }
  }
  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function generate() {
    if (busy) return;
    setBusy(true);
    try {
      const data = await generateVipCodes({
        data: {
          count: Math.max(1, Math.floor(Number(count) || 1)),
          vipDays: Math.max(1, Math.floor(Number(vipDays) || 30)),
          label,
          note,
          maxUses: Math.max(1, Math.floor(Number(maxUses) || 1)),
          expiresInDays: expiresInDays === "" ? null : Math.max(0, Math.floor(Number(expiresInDays) || 0)),
          password: adminPass,
        },
      });
      setPlain(data.codes.map((c) => c.code));
      onToast(`สร้างโค้ด VIP ${data.codes.length} โค้ดแล้ว — คัดลอกเก็บไว้ก่อนออกจากหน้านี้`);
      await load();
    } catch (e) {
      onToast(e instanceof Error ? e.message : "สร้างโค้ดไม่สำเร็จ");
    } finally {
      setBusy(false);
    }
  }

  async function revoke(id: string) {
    if (!adminPass) {
      onToast("กรุณากรอกรหัสผ่านแอดมินก่อนยกเลิกโค้ด");
      return;
    }
    if (!window.confirm("ยกเลิกโค้ด VIP นี้? ผู้ใช้จะใช้ไม่ได้อีก")) return;
    try {
      await revokeVipCode({ data: { id, password: adminPass } });
      onToast("ยกเลิกโค้ด VIP แล้ว");
      await load();
    } catch (e) {
      onToast(e instanceof Error ? e.message : "ยกเลิกไม่สำเร็จ");
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <h2 className="font-bold">โค้ด VIP</h2>
      <div className="grid gap-2 rounded-2xl border border-line bg-panel p-3 sm:grid-cols-2 lg:grid-cols-3">
        <label className="text-xs text-muted">
          จำนวนโค้ด (1–50)
          <input className={clsx(field, "mt-1")} type="number" min={1} max={50} value={count} onChange={(e) => setCount(e.target.value)} />
        </label>
        <label className="text-xs text-muted">
          VIP กี่วัน
          <input className={clsx(field, "mt-1")} type="number" min={1} max={3650} value={vipDays} onChange={(e) => setVipDays(e.target.value)} />
        </label>
        <label className="text-xs text-muted">
          ใช้ได้สูงสุดกี่ครั้ง
          <input className={clsx(field, "mt-1")} type="number" min={1} max={1000} value={maxUses} onChange={(e) => setMaxUses(e.target.value)} />
        </label>
        <label className="text-xs text-muted">
          หมดอายุในอีกกี่วัน (เว้นว่าง = ไม่หมดอายุ)
          <input className={clsx(field, "mt-1")} type="number" min={0} max={3650} value={expiresInDays} onChange={(e) => setExpiresInDays(e.target.value)} />
        </label>
        <label className="text-xs text-muted">
          ป้ายกำกับ
          <input className={clsx(field, "mt-1")} value={label} onChange={(e) => setLabel(e.target.value)} maxLength={80} placeholder="เช่น โปรโมชันปีใหม่" />
        </label>
        <label className="text-xs text-muted">
          หมายเหตุ
          <input className={clsx(field, "mt-1")} value={note} onChange={(e) => setNote(e.target.value)} maxLength={240} />
        </label>
        <label className="text-xs text-muted sm:col-span-2">
          รหัสผ่านแอดมิน (ยืนยันตัวตนก่อนสร้าง/ยกเลิก)
          <input className={clsx(field, "mt-1")} type="password" value={adminPass} onChange={(e) => setAdminPass(e.target.value)} autoComplete="current-password" />
        </label>
        <button
          type="button"
          disabled={busy}
          onClick={() => void generate()}
          className="h-11 self-end rounded-xl bg-accent px-4 font-semibold text-on-accent disabled:opacity-50"
        >
          {busy ? "กำลังสร้าง…" : "สร้างโค้ด VIP"}
        </button>
      </div>
      {plain.length > 0 ? (
        <div className="rounded-2xl border border-gold/50 bg-gold/10 p-3">
          <p className="text-sm font-bold text-gold">โค้ดที่สร้างใหม่ (แสดงครั้งเดียว — คัดลอกเก็บไว้)</p>
          <textarea
            readOnly
            className={clsx(field, "mt-2 min-h-28 font-mono text-xs")}
            value={plain.join("\n")}
            onFocus={(e) => e.currentTarget.select()}
          />
          <button
            type="button"
            className="mt-2 h-9 rounded-lg border border-line px-3 text-xs"
            onClick={() => {
              void navigator.clipboard?.writeText(plain.join("\n")).then(() => onToast("คัดลอกโค้ดแล้ว"));
            }}
          >
            คัดลอกทั้งหมด
          </button>
        </div>
      ) : null}
      <ul className="flex flex-col gap-2">
        {rows.length === 0 ? <li className="text-sm text-muted">ยังไม่มีโค้ด VIP</li> : null}
        {rows.map((row) => (
          <li key={row.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-panel p-3 text-sm">
            <div>
              <p className="font-semibold">
                ••••{row.prefix} · {row.vipDays} วัน · ใช้ {row.usedCount}/{row.maxUses}
                <span className={clsx("ml-2 text-xs", row.status === "active" ? "text-ok" : "text-muted")}>
                  {row.status === "active" ? "ใช้งานได้" : row.status === "revoked" ? "ยกเลิกแล้ว" : row.status === "expired" ? "หมดอายุ" : "ใช้ครบแล้ว"}
                </span>
              </p>
              <p className="text-xs text-muted">
                {row.label ? `${row.label} · ` : ""}สร้าง {row.createdAt}
                {row.expiresAt ? ` · หมดอายุ ${new Date(row.expiresAt).toLocaleDateString("th-TH")}` : " · ไม่หมดอายุ"}
                {row.note ? ` · ${row.note}` : ""}
              </p>
            </div>
            {row.status === "active" ? (
              <button
                type="button"
                className="h-9 rounded-lg border border-danger px-3 text-xs text-danger"
                onClick={() => void revoke(row.id)}
              >
                ยกเลิก
              </button>
            ) : null}
          </li>
        ))}
      </ul>
    </div>
  );
}
