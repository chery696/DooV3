import { useEffect, useMemo, useState } from "react";
import { clsx } from "clsx";
import {
  Check,
  ChevronLeft,
  FileText,
  FileVideo,
  FolderOpen,
  HardDrive,
  LoaderCircle,
  RefreshCw,
  X,
} from "lucide-react";
import {
  smbAdminStatus,
  smbAttachFiles,
  smbListDirectory,
  smbSaveSettings,
  smbTestConnection,
} from "./api";

const field =
  "w-full rounded-xl border border-line bg-panel-2 px-3 py-2.5 text-sm text-fg outline-none";

type Status = Awaited<ReturnType<typeof smbAdminStatus>>;
type Listing = Awaited<ReturnType<typeof smbListDirectory>>;
type Entry = Listing["entries"][number];

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "—";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = bytes;
  let i = 0;
  while (value >= 1024 && i < units.length - 1) {
    value /= 1024;
    i += 1;
  }
  return `${value.toFixed(value >= 10 || i === 0 ? 0 : 1)} ${units[i]}`;
}

function formatDate(value: string | null): string {
  if (!value) return "—";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString("th-TH", { year: "2-digit", month: "short", day: "numeric" });
}

/**
 * Router HDD (SMB) connection + file picker modal. Admin-only server functions
 * enforce auth; all paths are share-relative and re-validated on the server.
 */
export function AdminSmb({
  open,
  onClose,
  onToast,
  onDone,
  titles,
}: {
  open: boolean;
  onClose: () => void;
  onToast: (m: string) => void;
  onDone: () => void | Promise<void>;
  titles: { id: number; title: string; slug: string }[];
}) {
  const [status, setStatus] = useState<Status | null>(null);
  const [statusError, setStatusError] = useState("");
  const [host, setHost] = useState("");
  const [share, setShare] = useState("");
  const [port, setPort] = useState("445");
  const [domain, setDomain] = useState("");
  const [username, setUsername] = useState("");
  const [root, setRoot] = useState("");
  const [smbPass, setSmbPass] = useState("");
  const [clearPass, setClearPass] = useState(false);
  const [adminPass, setAdminPass] = useState("");
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<
    | { ok: true; entries: Entry[]; latencyMs: number }
    | { ok: false; error: string }
    | null
  >(null);

  const [listing, setListing] = useState<Listing | null>(null);
  const [listLoading, setListLoading] = useState(false);
  const [listError, setListError] = useState("");
  const [showAll, setShowAll] = useState(false);
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<Record<string, string[]>>({});

  const [targetMode, setTargetMode] = useState<"existing" | "new">("existing");
  const [titleId, setTitleId] = useState<number>(titles[0]?.id ?? 0);
  const [newTitle, setNewTitle] = useState("");
  const [newYear, setNewYear] = useState(String(new Date().getFullYear()));
  const [newKind, setNewKind] = useState("หนัง");
  const [startNo, setStartNo] = useState("1");
  const [attachProgress, setAttachProgress] = useState<{ label: string; pct: number } | null>(null);

  function applyStatus(next: Status) {
    setStatus(next);
    setHost(next.settings.host);
    setShare(next.settings.share);
    setPort(String(next.settings.port));
    setDomain(next.settings.domain);
    setUsername(next.settings.username);
    setRoot(next.settings.root);
  }

  async function loadStatus() {
    setStatusError("");
    try {
      applyStatus(await smbAdminStatus());
    } catch (e) {
      setStatusError(e instanceof Error ? e.message : "โหลดสถานะ HDD ไม่สำเร็จ");
    }
  }

  useEffect(() => {
    if (!open) return;
    void loadStatus();
    setSelected({});
    setTestResult(null);
    setSearch("");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    if (titleId === 0 && titles[0]) setTitleId(titles[0].id);
  }, [titles, titleId]);

  async function loadDir(dir: string, opts?: { showAll?: boolean; query?: string }) {
    setListLoading(true);
    setListError("");
    try {
      const next = await smbListDirectory({
        data: { path: dir, showAll: opts?.showAll ?? showAll, query: opts?.query ?? search },
      });
      setListing(next);
    } catch (e) {
      setListing(null);
      setListError(e instanceof Error ? e.message : "เปิดโฟลเดอร์บน HDD ไม่สำเร็จ");
    } finally {
      setListLoading(false);
    }
  }

  async function runTest() {
    if (testing) return;
    setTesting(true);
    setTestResult(null);
    try {
      const res = await smbTestConnection();
      setTestResult({ ok: true, entries: res.entries, latencyMs: res.latencyMs });
      onToast(`เชื่อมต่อ HDD สำเร็จ (${res.latencyMs} ms)`);
      await loadDir(listing?.dir ?? "");
    } catch (e) {
      const message = e instanceof Error ? e.message : "เชื่อมต่อ HDD ไม่สำเร็จ";
      setTestResult({ ok: false, error: message });
      onToast(message);
    } finally {
      setTesting(false);
    }
  }

  async function saveSettings() {
    if (saving) return;
    setSaving(true);
    try {
      const res = await smbSaveSettings({
        data: {
          host,
          share,
          port: Math.floor(Number(port) || 445),
          domain,
          username,
          root,
          password: smbPass,
          clearPassword: clearPass,
          adminPassword: adminPass,
        },
      });
      applyStatus({ ...(status ?? { secretReady: false }), settings: res.settings } as Status);
      setSmbPass("");
      setClearPass(false);
      setAdminPass("");
      setListing(null);
      onToast("บันทึกการตั้งค่า HDD แล้ว");
    } catch (e) {
      onToast(e instanceof Error ? e.message : "บันทึกการตั้งค่า HDD ไม่สำเร็จ");
    } finally {
      setSaving(false);
    }
  }

  const selectedVideos = Object.keys(selected);
  const selectedSubCount = Object.values(selected).reduce((n, list) => n + list.length, 0);
  const subtitleEntries = useMemo(
    () => (listing?.entries ?? []).filter((e) => e.kind === "subtitle"),
    [listing],
  );

  function toggleVideo(entry: Entry) {
    setSelected((prev) => {
      const next = { ...prev };
      if (entry.path in next) delete next[entry.path];
      else next[entry.path] = listing?.subtitlesByVideo[entry.path] ?? [];
      return next;
    });
  }

  function toggleSubtitle(videoPath: string, subPath: string) {
    setSelected((prev) => {
      if (!(videoPath in prev)) return prev;
      const cur = prev[videoPath] ?? [];
      return {
        ...prev,
        [videoPath]: cur.includes(subPath) ? cur.filter((p) => p !== subPath) : [...cur, subPath],
      };
    });
  }

  async function attachSelected() {
    if (!selectedVideos.length || attachProgress) return;
    const start = Math.max(1, Math.floor(Number(startNo) || 1));
    if (targetMode === "existing" && !titleId) {
      onToast("เลือกเรื่องที่ต้องการผูกไฟล์ก่อน");
      return;
    }
    if (targetMode === "new" && !newTitle.trim()) {
      onToast("กรอกชื่อเรื่องใหม่ก่อน");
      return;
    }
    if (targetMode === "new" && titles.some((t) => t.title.trim().toLowerCase() === newTitle.trim().toLowerCase())) {
      onToast("มีชื่อเรื่องนี้อยู่แล้ว — เลือกโหมดเรื่องที่มีอยู่แทน");
      return;
    }
    const year = Math.floor(Number(newYear) || new Date().getFullYear());
    let currentTitleId = titleId;
    const paths = [...selectedVideos].sort((a, b) => a.localeCompare(b, "th", { numeric: true }));
    setAttachProgress({ label: "กำลังเตรียมบันทึก…", pct: 0 });
    try {
      for (let i = 0; i < paths.length; i += 1) {
        const path = paths[i];
        setAttachProgress({
          label: `กำลังบันทึก ${i + 1}/${paths.length}: ${path.split("/").pop() ?? path}`,
          pct: Math.round((i / paths.length) * 100),
        });
        const payload = {
          items: [{ path, subtitlePaths: selected[path] ?? [] }],
          startNo: start + i,
          ...(targetMode === "existing" || currentTitleId
            ? { titleId: currentTitleId }
            : { newTitle: newTitle.trim(), newYear: year, newKind }),
        };
        const res = await smbAttachFiles({ data: payload });
        currentTitleId = res.titleId;
      }
      setAttachProgress({ label: "บันทึกครบแล้ว", pct: 100 });
      setSelected({});
      await onDone();
      onToast(`ผูกไฟล์ ${paths.length} ไฟล์เข้ากับเรื่องแล้ว (${selectedSubCount} ซับ)`);
    } catch (e) {
      onToast(e instanceof Error ? e.message : "ผูกไฟล์กับเรื่องไม่สำเร็จ");
      await onDone();
    } finally {
      setAttachProgress(null);
    }
  }

  if (!open) return null;

  const configured = Boolean(status?.settings.configured);
  const rootLabel = status?.settings.root || "";

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-bg/80 p-3 sm:p-6" role="dialog" aria-modal="true" aria-label="เพิ่มไฟล์จาก HDD">
      <div className="my-auto flex w-full max-w-5xl flex-col gap-4 rounded-2xl border border-line bg-panel p-4 shadow-2xl sm:p-5">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="flex items-center gap-2 text-xl font-extrabold">
              <HardDrive className="size-5" /> เพิ่มไฟล์จาก HDD (SMB)
            </h2>
            <p className="mt-1 text-xs text-muted">
              อ่านไฟล์ผ่านเซิร์ฟเวอร์เท่านั้น · พาธทั้งหมดเป็นแบบสัมพัทธ์ในแชร์ · ไม่เก็บ absolute path หรือรหัสผ่านใน DB แบบ plain text
            </p>
          </div>
          <button type="button" aria-label="ปิด" className="grid size-10 shrink-0 place-items-center rounded-full border border-line" onClick={onClose}>
            <X className="size-4" />
          </button>
        </div>

        {/* Connection status + settings */}
        <section className="flex flex-col gap-3 rounded-2xl border border-line bg-bg/40 p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-sm">
              <p className="font-bold">การเชื่อมต่อ HDD</p>
              {statusError ? (
                <p className="text-xs text-danger">{statusError}</p>
              ) : !status ? (
                <p className="text-xs text-muted">กำลังตรวจสถานะ…</p>
              ) : configured ? (
                <p className="text-xs text-muted">
                  ตั้งค่าแล้ว: <b className="text-fg">{status.settings.host}</b> / {status.settings.share} · พอร์ต {status.settings.port}
                  {rootLabel ? ` · โฟลเดอร์ ${rootLabel}` : ""} · รหัสผ่าน {status.settings.hasPassword ? "ตั้งไว้แล้ว" : "ยังไม่ตั้ง"}
                  {status.settings.hostSource === "env" ? " · ค่าจาก env" : ""}
                </p>
              ) : (
                <p className="text-xs text-gold">ยังไม่ได้ตั้งค่า SMB — กรอกข้อมูลด้านล่างหรือตั้ง SMB_HOST / SMB_SHARE ใน env</p>
              )}
            </div>
            <button
              type="button"
              disabled={testing || !configured}
              onClick={() => void runTest()}
              className="flex h-10 items-center gap-2 rounded-xl bg-accent px-4 text-sm font-semibold text-on-accent disabled:opacity-50"
            >
              {testing ? <LoaderCircle className="size-4 animate-spin" /> : <RefreshCw className="size-4" />}
              {testing ? "กำลังทดสอบ…" : "ทดสอบการเชื่อมต่อ"}
            </button>
          </div>
          {testResult ? (
            testResult.ok ? (
              <div className="rounded-xl border border-ok/40 bg-ok/10 p-3 text-xs text-ok">
                <p className="font-semibold">เชื่อมต่อสำเร็จ ({testResult.latencyMs} ms) · พบ {testResult.entries.length} รายการที่ระดับบนสุด</p>
                <p className="mt-1 break-words text-fg">
                  {testResult.entries.slice(0, 12).map((e) => `${e.kind === "dir" ? "📁" : "📄"} ${e.name}`).join(" · ") || "โฟลเดอร์ว่าง"}
                </p>
              </div>
            ) : (
              <div className="rounded-xl border border-danger/40 bg-danger/10 p-3 text-xs text-danger">
                {testResult.error}
                <p className="mt-1 text-muted">ตรวจว่า HDD เสียบเราเตอร์, share เปิดอยู่, บัญชี SMB ถูกต้อง และเซิร์ฟเวอร์อยู่ใน LAN เดียวกัน แล้วกดทดสอบอีกครั้ง (ไม่ต้อง restart)</p>
              </div>
            )
          ) : null}

          <details className="rounded-xl border border-line bg-panel p-3">
            <summary className="cursor-pointer text-sm font-semibold">ตั้งค่าการเชื่อมต่อ SMB (แก้ผ่านหน้าแอดมิน)</summary>
            <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              <label className="text-xs text-muted">
                ที่อยู่เราเตอร์ (SMB_HOST)
                <input className={clsx(field, "mt-1")} value={host} onChange={(e) => setHost(e.target.value)} placeholder="192.168.1.1" />
              </label>
              <label className="text-xs text-muted">
                ชื่อแชร์ (SMB_SHARE)
                <input className={clsx(field, "mt-1")} value={share} onChange={(e) => setShare(e.target.value)} placeholder="sda1 หรือ media" />
              </label>
              <label className="text-xs text-muted">
                พอร์ต (SMB_PORT)
                <input className={clsx(field, "mt-1")} type="number" min={1} max={65535} value={port} onChange={(e) => setPort(e.target.value)} />
              </label>
              <label className="text-xs text-muted">
                ชื่อผู้ใช้ SMB (อ่านอย่างเดียว)
                <input className={clsx(field, "mt-1")} value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="off" placeholder="chemstream-ro" />
              </label>
              <label className="text-xs text-muted">
                รหัสผ่าน SMB {status?.settings.hasPassword ? "(ตั้งไว้แล้ว — เว้นว่างเพื่อใช้ค่าเดิม)" : ""}
                <input
                  className={clsx(field, "mt-1")}
                  type="password"
                  value={smbPass}
                  onChange={(e) => setSmbPass(e.target.value)}
                  autoComplete="new-password"
                  placeholder="ไม่แสดงรหัสผ่านที่บันทึกไว้"
                  disabled={clearPass}
                />
              </label>
              <label className="text-xs text-muted">
                โฟลเดอร์เริ่มต้นบนแชร์ (ไม่บังคับ)
                <input className={clsx(field, "mt-1")} value={root} onChange={(e) => setRoot(e.target.value)} placeholder="Movies" />
              </label>
              <label className="text-xs text-muted">
                Domain (ถ้ามี)
                <input className={clsx(field, "mt-1")} value={domain} onChange={(e) => setDomain(e.target.value)} />
              </label>
              <label className="flex items-center gap-2 pt-5 text-xs">
                <input type="checkbox" checked={clearPass} onChange={(e) => setClearPass(e.target.checked)} /> ล้างรหัสผ่าน SMB ที่บันทึกไว้ใน DB
              </label>
              <label className="text-xs text-muted">
                รหัสผ่านแอดมิน (ยืนยันก่อนบันทึก)
                <input
                  className={clsx(field, "mt-1")}
                  type="password"
                  value={adminPass}
                  onChange={(e) => setAdminPass(e.target.value)}
                  autoComplete="current-password"
                />
              </label>
            </div>
            {status && !status.secretReady ? (
              <p className="mt-2 text-xs text-gold">ยังไม่ได้ตั้ง STREAM_SIGNING_SECRET หรือ BETTER_AUTH_SECRET — ไม่สามารถบันทึกรหัสผ่าน SMB ใน DB ได้ (ใช้ค่า SMB_PASSWORD จาก env แทน)</p>
            ) : null}
            <button
              type="button"
              disabled={saving || !adminPass}
              onClick={() => void saveSettings()}
              className="mt-3 h-10 rounded-xl border border-accent px-4 text-sm font-semibold text-accent-2 disabled:opacity-50"
            >
              {saving ? "กำลังบันทึก…" : "บันทึกการตั้งค่า HDD"}
            </button>
          </details>
        </section>

        {/* File picker */}
        {configured ? (
          <section className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={!listing?.dir || listing.dir === listing.root || listLoading}
                className="flex h-10 items-center gap-1 rounded-xl border border-line px-3 text-sm disabled:opacity-40"
                onClick={() => {
                  if (!listing) return;
                  const root = listing.root;
                  const dir = listing.dir;
                  const parent = dir === root ? root : dir.split("/").slice(0, -1).join("/");
                  void loadDir(dir === root ? "" : parent || root);
                }}
              >
                <ChevronLeft className="size-4" /> ขึ้นหนึ่งระดับ
              </button>
              <button
                type="button"
                className="flex h-10 items-center gap-2 rounded-xl border border-line px-3 text-sm"
                onClick={() => void loadDir(listing?.dir ?? "")}
              >
                <RefreshCw className="size-4" /> รีเฟรช
              </button>
              <div className="min-w-48 flex-1">
                <input
                  className={field}
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") void loadDir(listing?.dir ?? "", { query: search });
                  }}
                  placeholder="ค้นหาชื่อไฟล์ในโฟลเดอร์นี้ (กด Enter)"
                />
              </div>
              <label className="flex items-center gap-2 text-xs">
                <input
                  type="checkbox"
                  checked={showAll}
                  onChange={(e) => {
                    const next = e.target.checked;
                    setShowAll(next);
                    void loadDir(listing?.dir ?? "", { showAll: next, query: search });
                  }}
                /> แสดงไฟล์อื่นทั้งหมด
              </label>
            </div>

            <div className="flex flex-wrap items-center gap-1 text-xs text-muted">
              <button
                type="button"
                className="rounded-lg border border-line px-2 py-1"
                onClick={() => void loadDir("")}
              >
                {rootLabel ? `root: ${rootLabel}` : "/ (share root)"}
              </button>
              {(listing?.dir ?? "")
                .split("/")
                .filter(Boolean)
                .reduce<{ name: string; path: string }[]>((acc, name) => {
                  const prev = acc[acc.length - 1]?.path ?? "";
                  acc.push({ name, path: prev ? `${prev}/${name}` : name });
                  return acc;
                }, [])
                .map((crumb) => (
                  <span key={crumb.path} className="flex items-center gap-1">
                    <span>/</span>
                    <button
                      type="button"
                      className="rounded-lg px-1.5 py-1 hover:bg-panel-2"
                      onClick={() => void loadDir(crumb.path)}
                    >
                      {crumb.name}
                    </button>
                  </span>
                ))}
            </div>

            {listLoading ? (
              <div className="flex flex-col gap-2">
                {[0, 1, 2, 3].map((i) => (
                  <div key={i} className="h-12 animate-pulse rounded-xl border border-line bg-panel-2" />
                ))}
              </div>
            ) : listError ? (
              <div className="rounded-xl border border-danger/40 bg-danger/10 p-3 text-sm text-danger">
                {listError}
                <button type="button" className="ml-2 rounded-lg border border-line px-2 py-1 text-xs text-fg" onClick={() => void loadDir(listing?.dir ?? "")}>
                  ลองใหม่
                </button>
              </div>
            ) : !listing || listing.entries.length === 0 ? (
              <div className="rounded-xl border border-line bg-panel-2 p-4 text-center text-sm text-muted">
                {listing?.truncated ? "แสดงไม่ครบ — ลองค้นหาชื่อไฟล์" : "โฟลเดอร์ว่าง หรือไม่มีไฟล์วิดีโอ/ซับในโฟลเดอร์นี้"}
              </div>
            ) : (
              <ul className="flex max-h-80 flex-col gap-1.5 overflow-y-auto pr-1">
                {listing.entries.map((entry) => {
                  if (entry.kind === "dir") {
                    return (
                      <li key={entry.path}>
                        <button
                          type="button"
                          onClick={() => void loadDir(entry.path)}
                          className="flex w-full items-center gap-3 rounded-xl border border-line bg-panel px-3 py-2.5 text-left text-sm hover:bg-panel-2"
                        >
                          <FolderOpen className="size-4 shrink-0 text-gold" />
                          <span className="min-w-0 flex-1 truncate font-medium">{entry.name}</span>
                          <span className="text-xs text-muted">โฟลเดอร์</span>
                        </button>
                      </li>
                    );
                  }
                  if (entry.kind === "video") {
                    const isSelected = entry.path in selected;
                    const subs = listing.subtitlesByVideo[entry.path] ?? [];
                    return (
                      <li key={entry.path} className={clsx("rounded-xl border bg-panel px-3 py-2.5 text-sm", isSelected ? "border-accent" : "border-line")}>
                        <label className="flex cursor-pointer items-center gap-3">
                          <input
                            type="checkbox"
                            checked={isSelected}
                            onChange={() => toggleVideo(entry)}
                            aria-label={`เลือก ${entry.name}`}
                          />
                          <FileVideo className="size-4 shrink-0 text-accent-2" />
                          <span className="min-w-0 flex-1 truncate font-medium">{entry.name}</span>
                          <span className="shrink-0 text-xs text-muted">{formatBytes(entry.size)} · {formatDate(entry.modifiedAt)}</span>
                        </label>
                        {subs.length > 0 ? (
                          <div className="mt-2 flex flex-wrap items-center gap-2 pl-7 text-xs text-muted">
                            <span>ซับที่จับคู่:</span>
                            {subs.map((subPath) => {
                              const subName = subPath.split("/").pop() ?? subPath;
                              const checked = (selected[entry.path] ?? []).includes(subPath);
                              return (
                                <label key={subPath} className="flex cursor-pointer items-center gap-1 rounded-full border border-line px-2 py-0.5">
                                  <input
                                    type="checkbox"
                                    checked={checked}
                                    disabled={!isSelected}
                                    onChange={() => toggleSubtitle(entry.path, subPath)}
                                  />
                                  <FileText className="size-3" /> {subName}
                                </label>
                              );
                            })}
                          </div>
                        ) : null}
                      </li>
                    );
                  }
                  if (entry.kind === "subtitle") {
                    return (
                      <li key={entry.path} className="flex items-center gap-3 rounded-xl border border-line bg-bg/40 px-3 py-2 text-xs text-muted">
                        <FileText className="size-4 shrink-0" />
                        <span className="min-w-0 flex-1 truncate">{entry.name}</span>
                        <span>{entry.size ? formatBytes(entry.size) : "ซับ"}</span>
                        {subtitleEntries.length > 0 && selectedVideos.length > 0 ? (
                          <span className="text-[11px]">เลือกในรายการวิดีโอด้านบน</span>
                        ) : null}
                      </li>
                    );
                  }
                  return (
                    <li key={entry.path} className="flex items-center gap-3 rounded-xl border border-line bg-bg/40 px-3 py-2 text-xs text-muted">
                      <span className="min-w-0 flex-1 truncate">{entry.name}</span>
                      <span>{formatBytes(entry.size)}</span>
                    </li>
                  );
                })}
              </ul>
            )}

            {selectedVideos.length > 0 ? (
              <div className="flex flex-col gap-3 rounded-2xl border border-accent/50 bg-panel-2 p-3">
                <p className="text-sm font-semibold">
                  เลือก {selectedVideos.length} ไฟล์วิดีโอ · {selectedSubCount} ซับ
                </p>
                <div className="flex flex-wrap gap-3 text-sm">
                  <label className="flex items-center gap-1.5">
                    <input type="radio" checked={targetMode === "existing"} onChange={() => setTargetMode("existing")} /> ผูกกับเรื่องที่มีอยู่
                  </label>
                  <label className="flex items-center gap-1.5">
                    <input type="radio" checked={targetMode === "new"} onChange={() => setTargetMode("new")} /> สร้างเรื่องใหม่
                  </label>
                </div>
                {targetMode === "existing" ? (
                  <div className="grid gap-2 sm:grid-cols-[1fr_140px]">
                    <label className="text-xs text-muted">
                      เรื่อง
                      <select className={clsx(field, "mt-1")} value={titleId} onChange={(e) => setTitleId(Number(e.target.value))}>
                        {titles.length === 0 ? <option value={0}>ยังไม่มีเรื่อง — ใช้โหมดสร้างเรื่องใหม่</option> : null}
                        {titles.map((t) => (
                          <option key={t.id} value={t.id}>{t.title}</option>
                        ))}
                      </select>
                    </label>
                    <label className="text-xs text-muted">
                      เริ่มที่ตอนที่
                      <input className={clsx(field, "mt-1")} type="number" min={1} max={9999} value={startNo} onChange={(e) => setStartNo(e.target.value)} />
                    </label>
                  </div>
                ) : (
                  <div className="grid gap-2 sm:grid-cols-[1fr_120px_140px_140px]">
                    <label className="text-xs text-muted">
                      ชื่อเรื่องใหม่
                      <input className={clsx(field, "mt-1")} value={newTitle} onChange={(e) => setNewTitle(e.target.value)} maxLength={200} placeholder="เช่น My Movie" />
                    </label>
                    <label className="text-xs text-muted">
                      ปี
                      <input className={clsx(field, "mt-1")} type="number" min={1900} max={2100} value={newYear} onChange={(e) => setNewYear(e.target.value)} />
                    </label>
                    <label className="text-xs text-muted">
                      ประเภท
                      <select className={clsx(field, "mt-1")} value={newKind} onChange={(e) => setNewKind(e.target.value)}>
                        <option value="หนัง">หนัง</option>
                        <option value="ซีรี่ย์">ซีรี่ย์</option>
                      </select>
                    </label>
                    <label className="text-xs text-muted">
                      เริ่มที่ตอนที่
                      <input className={clsx(field, "mt-1")} type="number" min={1} max={9999} value={startNo} onChange={(e) => setStartNo(e.target.value)} />
                    </label>
                  </div>
                )}
                {attachProgress ? (
                  <div className="flex flex-col gap-1">
                    <p className="text-xs text-accent-2">{attachProgress.label}</p>
                    <div className="h-2 w-full overflow-hidden rounded-full bg-bg">
                      <div className="h-full bg-accent transition-all" style={{ width: `${attachProgress.pct}%` }} />
                    </div>
                  </div>
                ) : null}
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={Boolean(attachProgress)}
                    onClick={() => void attachSelected()}
                    className="flex h-11 items-center gap-2 rounded-xl bg-accent px-5 font-semibold text-on-accent disabled:opacity-50"
                  >
                    {attachProgress ? <LoaderCircle className="size-4 animate-spin" /> : <Check className="size-4" />}
                    บันทึกและผูกไฟล์กับเรื่อง
                  </button>
                  <button
                    type="button"
                    disabled={Boolean(attachProgress)}
                    onClick={() => setSelected({})}
                    className="h-11 rounded-xl border border-line px-4 text-sm disabled:opacity-50"
                  >
                    ล้างที่เลือก
                  </button>
                </div>
                {selectedSubCount > 0 ? (
                  <p className="text-xs text-muted">ซับที่เลือกจะถูกแปลงเป็น WebVTT อัตโนมัติเมื่อผู้เล่นขอ และจับคู่กับตอนตามลำดับไฟล์</p>
                ) : null}
                {Object.keys(selected).some((p) => (selected[p] ?? []).length < (listing?.subtitlesByVideo[p]?.length ?? 0)) ? null : null}
              </div>
            ) : (
              <p className="text-xs text-muted">เข้าโฟลเดอร์แล้วเลือกไฟล์วิดีโอ (เลือกหลายไฟล์ได้) ระบบจะจับคู่ซับชื่อเดียวกันให้อัตโนมัติ</p>
            )}
          </section>
        ) : (
          <p className="rounded-xl border border-gold/40 bg-gold/10 p-3 text-sm text-gold">
            กรุณาตั้งค่าการเชื่อมต่อ HDD ด้านบนก่อน แล้วกด “บันทึกการตั้งค่า HDD” และ “ทดสอบการเชื่อมต่อ”
          </p>
        )}
      </div>
    </div>
  );
}
