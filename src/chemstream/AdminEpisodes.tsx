import { useEffect, useState } from "react";
import { clsx } from "clsx";
import {
  adminBoard,
  bulkGenerateEpisodes,
  bulkMapEpisodeSources,
  deleteEpisode,
  moveEpisode,
  saveEpisode,
  scanHdd,
} from "./api";
import { SOURCE_LABELS, resolveSrc, sanitizeHddKey } from "@/lib/media/source";
import { uploadFileToEpisode } from "./upload-client";

const field =
  "w-full rounded-xl border border-line bg-panel-2 px-3 py-2.5 text-sm text-fg outline-none";

type Board = Awaited<ReturnType<typeof adminBoard>>;
type EpisodeRow = Board["episodes"][number];

const VIDEO_ACCEPT = "video/*,.mp4,.mkv,.webm,.mov,.m4v,.avi,.ts,.m3u8";
const CID_RE = /^(?:ipfs:\/\/)?(?:Qm[1-9A-HJ-NP-Za-km-z]{44,}|bafy[a-z2-7]{20,})$/;

function episodeHasFile(ep: Pick<EpisodeRow, "sourceType" | "src" | "hddKey">): boolean {
  return ep.sourceType === "url" ? Boolean(ep.src.trim()) : Boolean(ep.hddKey.trim());
}

function classifySource(
  raw: string,
  ep: EpisodeRow,
): { ok: true; sourceType: "url" | "hdd" | "upload"; src: string; hddKey: string } | { ok: false } {
  const value = raw.trim();
  if (!value) return { ok: true, sourceType: "url", src: "", hddKey: "" };
  if (/^https?:\/\//i.test(value) || CID_RE.test(value) || (value.startsWith("/") && !value.startsWith("//"))) {
    return { ok: true, sourceType: "url", src: value, hddKey: "" };
  }
  const key = sanitizeHddKey(value);
  if (!key) return { ok: false };
  return {
    ok: true,
    sourceType: ep.sourceType === "upload" && key === ep.hddKey ? "upload" : "hdd",
    src: "",
    hddKey: key,
  };
}

export function AdminEpisodes({
  board,
  titleId,
  onTitleChange,
  ffmpegNote,
  caps,
  onRefresh,
  onToast,
}: {
  board: Board;
  titleId: number;
  onTitleChange: (id: number) => void;
  ffmpegNote: string;
  caps: {
    hdd: {
      configured: boolean;
      local: boolean;
      remote: boolean;
      playbackMode: string;
      uploadFolder?: string;
      storesOnHdd?: boolean;
    };
    upload: { target: string; maxMb: number; chunkMb: number };
  } | null;
  onRefresh: () => Promise<void>;
  onToast: (m: string) => void;
}) {
  const episodes = board.episodes
    .filter((ep) => ep.titleId === titleId)
    .sort((a, b) => a.no - b.no);
  const withFile = episodes.filter((ep) => episodeHasFile(ep)).length;
  const [count, setCount] = useState(String(episodes.length || 1));
  const [trimEnd, setTrimEnd] = useState(true);
  const [startNo, setStartNo] = useState("1");
  const [lines, setLines] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [uploadRowId, setUploadRowId] = useState<number | null>(null);
  const [uploadPct, setUploadPct] = useState(0);
  const [batchProgress, setBatchProgress] = useState<{ label: string; pct: number } | null>(null);
  const [scanBusy, setScanBusy] = useState(false);

  useEffect(() => {
    setCount(String(episodes.length || 1));
    setStartNo("1");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [titleId]);

  function uploadToEpisode(file: File, episodeId: number, onPct: (n: number) => void) {
    return uploadFileToEpisode(file, episodeId, {
      chunkMb: caps?.upload.chunkMb,
      onProgress: onPct,
    });
  }

  async function uploadOne(episodeId: number, file: File) {
    setUploadRowId(episodeId);
    setUploadPct(0);
    try {
      const key = await uploadToEpisode(file, episodeId, setUploadPct);
      await onRefresh();
      onToast(key ? "อัปโหลดเสร็จและผูกไฟล์กับตอนนี้แล้ว" : "อัปโหลดเสร็จแล้ว");
    } catch (e) {
      onToast(e instanceof Error ? e.message : "อัปโหลดไม่สำเร็จ");
    } finally {
      setUploadRowId(null);
      setUploadPct(0);
    }
  }

  async function uploadBatch(files: File[]) {
    if (!files.length) return;
    const start = Math.max(1, Math.floor(Number(startNo) || 1));
    const targetMax = start + files.length - 1;
    if (targetMax > 9999) {
      onToast("เลขตอนเกิน 9999");
      return;
    }
    setBatchProgress({ label: "กำลังเตรียมรายการตอน…", pct: 0 });
    try {
      if (targetMax > episodes.length) {
        await bulkGenerateEpisodes({ data: { titleId, count: targetMax, trim: false } });
      }
      const latest = await adminBoard();
      const list = latest.episodes.filter((ep) => ep.titleId === titleId);
      for (let i = 0; i < files.length; i += 1) {
        const no = start + i;
        const ep = list.find((item) => item.no === no);
        if (!ep) throw new Error(`ไม่พบตอนที่ ${no}`);
        const file = files[i];
        setBatchProgress({ label: `กำลังอัปโหลด ${i + 1}/${files.length}: ${file.name}`, pct: 0 });
        await uploadToEpisode(file, ep.id, (pct) =>
          setBatchProgress({
            label: `กำลังอัปโหลด ${i + 1}/${files.length}: ${file.name} (${pct}%)`,
            pct,
          }),
        );
      }
      await onRefresh();
      onToast(`อัปโหลดและจับคู่ ${files.length} ไฟล์เข้ากับตอนที่ ${start}–${targetMax} แล้ว`);
    } catch (e) {
      onToast(e instanceof Error ? e.message : "อัปโหลดหลายไฟล์ไม่สำเร็จ");
      await onRefresh().catch(() => undefined);
    } finally {
      setBatchProgress(null);
    }
  }

  if (!board.titles.length) {
    return <p className="text-sm text-muted">ยังไม่มีเรื่องในระบบ เพิ่มเรื่องก่อนจัดการตอน</p>;
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-2">
        <h2 className="text-lg font-bold">จัดการตอนและไฟล์วิดีโอ</h2>
        <p className="text-xs leading-relaxed text-muted">
          สร้างจำนวนตอนทั้งหมด อัปโหลดหรือวางลิงก์รายตอน และจับคู่ไฟล์หลายไฟล์เข้ากับตอนเรียงลำดับได้
          ทุกค่าที่บันทึกจะขึ้นหน้าดูหนังทันที
        </p>
      </div>

      <label className="text-xs text-muted">
        เลือกเรื่อง
        <select className={field} value={titleId} onChange={(e) => onTitleChange(Number(e.target.value))}>
          {board.titles.map((m) => (
            <option key={m.id} value={m.id}>
              {m.title} ({board.episodes.filter((ep) => ep.titleId === m.id).length} ตอน)
            </option>
          ))}
        </select>
      </label>

      <p className={clsx("rounded-xl border p-3 text-sm", "border-line bg-panel text-muted")}>{ffmpegNote}</p>

      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-line bg-panel p-3 text-xs text-muted">
        <span>
          HDD:{" "}
          {caps?.hdd.configured
            ? `เชื่อมต่อแล้ว (${caps.hdd.local ? "เมาท์โฟลเดอร์" : "WebDAV"} · ${caps.hdd.playbackMode})`
            : "ยังไม่เชื่อมต่อ"}
        </span>
        <span>
          · บันทึกไฟล์ลง:{" "}
          {caps?.upload.target === "hdd"
            ? `HDD โฟลเดอร์ ${caps.hdd.uploadFolder ?? "uploads"} (โหมด hdd)`
            : "เซิร์ฟเวอร์ (โหมด local)"}
          · อัปโหลดสูงสุด {caps?.upload.maxMb ?? 4096} MB/ไฟล์ · ชิ้นละ {caps?.upload.chunkMb ?? 8} MB
        </span>
        <button
          type="button"
          disabled={scanBusy}
          className="h-9 rounded-lg border border-line px-3 text-xs disabled:opacity-50"
          onClick={() => {
            setScanBusy(true);
            void scanHdd()
              .then(async (result) => {
                await onRefresh();
                onToast(
                  `สแกน ${result.files} ไฟล์ · เรื่องใหม่ ${result.createdTitles} · ตอนใหม่ ${result.createdEpisodes} · อัปเดต ${result.updatedEpisodes}`,
                );
              })
              .catch((e: unknown) => onToast(e instanceof Error ? e.message : "สแกน HDD ไม่สำเร็จ"))
              .finally(() => setScanBusy(false));
          }}
        >
          {scanBusy ? "กำลังสแกน…" : "สแกนไฟล์วิดีโอบน HDD"}
        </button>
      </div>

      <div className="grid gap-3 lg:grid-cols-2">
        <section className="flex flex-col gap-2 rounded-2xl border border-line bg-panel p-4">
          <h3 className="font-bold">สร้างจำนวนตอนรวดเดียว</h3>
          <p className="text-xs leading-relaxed text-muted">
            สร้างตอนที่ 1 ถึง N โดยไม่ทับตอนเดิมที่มีอยู่แล้ว
          </p>
          <div className="flex flex-wrap items-end gap-2">
            <label className="text-xs text-muted">
              จำนวนตอนทั้งหมด (N)
              <input
                className={clsx(field, "mt-1 w-32")}
                type="number"
                min={1}
                max={200}
                value={count}
                onChange={(e) => setCount(e.target.value)}
              />
            </label>
            <button
              type="button"
              disabled={busy !== null}
              className="h-11 rounded-xl bg-accent px-4 text-sm font-semibold text-on-accent disabled:opacity-50"
              onClick={() => {
                const n = Math.floor(Number(count));
                if (!Number.isInteger(n) || n < 1 || n > 200) {
                  onToast("จำนวนตอนต้องอยู่ระหว่าง 1 ถึง 200");
                  return;
                }
                setBusy("bulk");
                void bulkGenerateEpisodes({ data: { titleId, count: n, trim: trimEnd } })
                  .then(async (res) => {
                    await onRefresh();
                    onToast(
                      `ตอนทั้งหมด ${res.totalEpisodes} ตอน · สร้างใหม่ ${res.created} · ลบตอนท้ายที่ไม่มีไฟล์ ${res.removed}`,
                    );
                  })
                  .catch((e: unknown) => onToast(e instanceof Error ? e.message : "สร้างตอนไม่สำเร็จ"))
                  .finally(() => setBusy(null));
              }}
            >
              {busy === "bulk" ? "กำลังสร้าง…" : "สร้างตอน 1..N"}
            </button>
          </div>
          <label className="flex items-center gap-2 text-xs text-muted">
            <input type="checkbox" checked={trimEnd} onChange={(e) => setTrimEnd(e.target.checked)} />
            เมื่อลดจำนวนตอน ให้ลบตอนท้ายที่ยังไม่มีไฟล์ออก
          </label>
        </section>

        <section className="flex flex-col gap-2 rounded-2xl border border-line bg-panel p-4">
          <h3 className="font-bold">จับคู่ไฟล์แบบกลุ่ม (Batch)</h3>
          <label className="text-xs text-muted">
            เริ่มที่ตอนที่
            <input
              className={clsx(field, "mt-1 w-28")}
              type="number"
              min={1}
              max={9999}
              value={startNo}
              onChange={(e) => setStartNo(e.target.value)}
            />
          </label>
          <textarea
            className={clsx(field, "min-h-24")}
            value={lines}
            onChange={(e) => setLines(e.target.value)}
            placeholder={
              "วางลิงก์หรือพาธ บรรทัดละ 1 ตอน\nhttps://example.com/ep1.mp4\nMovies/ep2.mp4\nhttps://example.com/ep3.m3u8"
            }
          />
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={busy !== null}
              className="h-10 rounded-xl border border-accent px-3 text-xs font-semibold text-accent-2 disabled:opacity-50"
              onClick={() => {
                const start = Math.max(1, Math.floor(Number(startNo) || 1));
                setBusy("map");
                void bulkMapEpisodeSources({ data: { titleId, startNo: start, lines } })
                  .then(async (res) => {
                    await onRefresh();
                    setLines("");
                    onToast(`จับคู่ ${res.mapped} ตอน (ตอนที่ ${res.startNo}–${res.endNo}) แล้ว`);
                  })
                  .catch((e: unknown) => onToast(e instanceof Error ? e.message : "จับคู่ไฟล์ไม่สำเร็จ"))
                  .finally(() => setBusy(null));
              }}
            >
              {busy === "map" ? "กำลังจับคู่…" : "จับคู่ลิงก์/พาธเข้ากับตอน"}
            </button>
            <label
              className={clsx(
                "inline-flex h-10 cursor-pointer items-center rounded-xl border border-line px-3 text-xs",
                batchProgress ? "pointer-events-none opacity-50" : "",
              )}
            >
              {batchProgress ? "กำลังอัปโหลด…" : "เลือกไฟล์วิดีโอหลายไฟล์เพื่ออัปโหลด"}
              <input
                className="sr-only"
                type="file"
                multiple
                accept={VIDEO_ACCEPT}
                onChange={(e) => {
                  const files = Array.from(e.target.files ?? []);
                  e.target.value = "";
                  if (files.length) void uploadBatch(files);
                }}
              />
            </label>
          </div>
          <p className="text-xs text-muted">
            บรรทัดที่ 1 = ตอนที่ {Math.max(1, Math.floor(Number(startNo) || 1))} แล้วไล่ลงมาทีละตอน ·
            ไฟล์ที่เลือกจะอัปโหลดเรียงลำดับเข้าแต่ละตอนให้อัตโนมัติ
          </p>
          {batchProgress ? (
            <div className="flex flex-col gap-1">
              <p className="text-xs text-accent-2">{batchProgress.label}</p>
              <div className="h-2 w-full overflow-hidden rounded-full bg-panel-2">
                <div
                  className="h-full bg-accent transition-all"
                  style={{ width: `${batchProgress.pct}%` }}
                />
              </div>
            </div>
          ) : null}
        </section>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
        <p>
          ตอนทั้งหมด <b>{episodes.length}</b> ตอน ·{" "}
          <span className="text-ok">มีไฟล์แล้ว {withFile}</span> ·{" "}
          <span className="text-muted">ยังไม่มีไฟล์ {episodes.length - withFile}</span>
        </p>
        <p className="text-xs text-muted">ปุ่มขึ้น/ลงสลับเลขตอนและลำดับการเล่น</p>
      </div>

      {episodes.length === 0 ? (
        <p className="rounded-2xl border border-dashed border-line px-4 py-8 text-center text-sm text-muted">
          ยังไม่มีตอน กด “สร้างตอน 1..N” เพื่อเริ่มต้น
        </p>
      ) : (
        <ul className="flex flex-col gap-2">
          {episodes.map((ep) => (
            <EpisodeEditor
              key={ep.id}
              ep={ep}
              titleId={titleId}
              uploading={uploadRowId === ep.id}
              uploadPct={uploadRowId === ep.id ? uploadPct : 0}
              onUpload={(file) => void uploadOne(ep.id, file)}
              onRefresh={onRefresh}
              onToast={onToast}
            />
          ))}
        </ul>
      )}
    </div>
  );
}

function EpisodeEditor({
  ep,
  titleId,
  uploading,
  uploadPct,
  onUpload,
  onRefresh,
  onToast,
}: {
  ep: EpisodeRow;
  titleId: number;
  uploading: boolean;
  uploadPct: number;
  onUpload: (file: File) => void;
  onRefresh: () => Promise<void>;
  onToast: (m: string) => void;
}) {
  const initialSource = ep.sourceType === "url" ? ep.src : ep.hddKey;
  const [no, setNo] = useState(String(ep.no));
  const [title, setTitle] = useState(ep.title || `ตอนที่ ${ep.no}`);
  const [minutes, setMinutes] = useState(
    ep.durationMinutes != null ? String(ep.durationMinutes) : "",
  );
  const [source, setSource] = useState(initialSource);
  const [subtitle, setSubtitle] = useState(ep.subtitle ?? "");
  const [vip, setVip] = useState(ep.isVip);
  const [published, setPublished] = useState(ep.isPublished);
  const [busy, setBusy] = useState<string | null>(null);
  const hasFile = episodeHasFile(ep);

  useEffect(() => {
    setNo(String(ep.no));
    setTitle(ep.title || `ตอนที่ ${ep.no}`);
    setMinutes(ep.durationMinutes != null ? String(ep.durationMinutes) : "");
    setSource(ep.sourceType === "url" ? ep.src : ep.hddKey);
    setSubtitle(ep.subtitle ?? "");
    setVip(ep.isVip);
    setPublished(ep.isPublished);
  }, [
    ep.id,
    ep.no,
    ep.title,
    ep.durationMinutes,
    ep.src,
    ep.hddKey,
    ep.sourceType,
    ep.subtitle,
    ep.isVip,
    ep.isPublished,
  ]);

  async function save() {
    const epNo = Math.floor(Number(no));
    if (!Number.isInteger(epNo) || epNo < 1 || epNo > 9999) {
      onToast("เลขตอนต้องเป็นจำนวนเต็ม 1–9999");
      return;
    }
    const trimmedMinutes = minutes.trim();
    let durationMinutes: number | null = null;
    if (trimmedMinutes !== "") {
      const parsed = Math.round(Number(trimmedMinutes));
      if (!Number.isFinite(parsed) || parsed < 1 || parsed > 10000) {
        onToast("ความยาวตอนต้องเป็นจำนวนนาที 1–10000");
        return;
      }
      durationMinutes = parsed;
    }
    const cls = classifySource(source, ep);
    if (!cls.ok) {
      onToast("พาธไฟล์ไม่ถูกต้อง ต้องเป็นพาธสัมพัทธ์ ห้าม .. หรือพาธเต็ม");
      return;
    }
    setBusy("save");
    try {
      await saveEpisode({
        data: {
          id: ep.id,
          titleId,
          no: epNo,
          title: title.trim() || `ตอนที่ ${epNo}`,
          dur: durationMinutes ? `${durationMinutes} นาที` : ep.dur || "—",
          durationMinutes,
          src: cls.src,
          subtitle: subtitle.trim(),
          sourceType: cls.sourceType,
          fallbackUrl: ep.fallbackUrl ?? "",
          hddKey: cls.hddKey,
          subtitles: ep.subtitles ?? "[]",
          isVip: vip,
          isPublished: published,
        },
      });
      await onRefresh();
      onToast("บันทึกตอนแล้ว");
    } catch (e) {
      onToast(e instanceof Error ? e.message : "บันทึกตอนไม่สำเร็จ");
    } finally {
      setBusy(null);
    }
  }

  async function remove() {
    if (!window.confirm(`ลบตอนที่ ${ep.no}? ประวัติการดูของตอนนี้จะถูกลบด้วย`)) return;
    setBusy("delete");
    try {
      await deleteEpisode({ data: ep.id });
      await onRefresh();
      onToast("ลบตอนแล้ว");
    } catch (e) {
      onToast(e instanceof Error ? e.message : "ลบตอนไม่สำเร็จ");
    } finally {
      setBusy(null);
    }
  }

  async function move(dir: -1 | 1) {
    setBusy("move");
    try {
      await moveEpisode({ data: { id: ep.id, dir } });
      await onRefresh();
      onToast("เลื่อนลำดับตอนแล้ว");
    } catch (e) {
      onToast(e instanceof Error ? e.message : "เลื่อนตอนไม่สำเร็จ");
    } finally {
      setBusy(null);
    }
  }

  return (
    <li className="rounded-2xl border border-line bg-panel p-3 text-sm">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-bold">ตอน {ep.no}</span>
          <span
            className={clsx(
              "rounded-full border px-2 py-0.5 text-xs",
              hasFile
                ? "border-ok/40 bg-ok/10 text-ok"
                : "border-gold/40 bg-gold/10 text-gold",
            )}
          >
            {hasFile
              ? `มีไฟล์แล้ว · ${SOURCE_LABELS[ep.sourceType as keyof typeof SOURCE_LABELS] ?? "ลิงก์ภายนอก"}`
              : "ยังไม่มีไฟล์"}
          </span>
          {ep.isPublished ? null : (
            <span className="rounded-full border border-line px-2 py-0.5 text-xs text-muted">
              ฉบับร่าง
            </span>
          )}
          {ep.isVip ? (
            <span className="rounded-full border border-gold/40 px-2 py-0.5 text-xs text-gold">VIP</span>
          ) : null}
        </div>
        <div className="flex flex-wrap gap-1.5">
          <button
            type="button"
            disabled={busy !== null || uploading}
            className="h-9 rounded-lg border border-line px-3 text-xs disabled:opacity-50"
            onClick={() => void move(-1)}
          >
            ขึ้น
          </button>
          <button
            type="button"
            disabled={busy !== null || uploading}
            className="h-9 rounded-lg border border-line px-3 text-xs disabled:opacity-50"
            onClick={() => void move(1)}
          >
            ลง
          </button>
          <button
            type="button"
            disabled={busy !== null || uploading}
            className="h-9 rounded-lg border border-danger px-3 text-xs text-danger disabled:opacity-50"
            onClick={() => void remove()}
          >
            ลบตอน
          </button>
        </div>
      </div>

      <div className="grid gap-2 sm:grid-cols-12">
        <label className="text-xs text-muted sm:col-span-2">
          เลขตอน
          <input
            className={clsx(field, "mt-1")}
            type="number"
            min={1}
            max={9999}
            value={no}
            onChange={(e) => setNo(e.target.value)}
          />
        </label>
        <label className="text-xs text-muted sm:col-span-5">
          ชื่อตอน
          <input
            className={clsx(field, "mt-1")}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder={`ตอนที่ ${ep.no}`}
          />
        </label>
        <label className="text-xs text-muted sm:col-span-2">
          ความยาว (นาที)
          <input
            className={clsx(field, "mt-1")}
            type="number"
            min={1}
            max={10000}
            value={minutes}
            onChange={(e) => setMinutes(e.target.value)}
            placeholder="เช่น 45"
          />
        </label>
        <div className="flex items-end gap-3 pb-2 text-xs sm:col-span-3">
          <label className="flex items-center gap-1.5">
            <input type="checkbox" checked={vip} onChange={(e) => setVip(e.target.checked)} /> VIP
          </label>
          <label className="flex items-center gap-1.5">
            <input
              type="checkbox"
              checked={published}
              onChange={(e) => setPublished(e.target.checked)}
            />{" "}
            เผยแพร่
          </label>
        </div>
        <label className="text-xs text-muted sm:col-span-8">
          ลิงก์วิดีโอ (https / .m3u8 / CID) หรือพาธไฟล์บน HDD
          <input
            className={clsx(field, "mt-1")}
            value={source}
            onChange={(e) => setSource(e.target.value)}
            placeholder="https://…mp4 หรือ Movies/ep1.mp4"
          />
        </label>
        <label className="text-xs text-muted sm:col-span-4">
          ลิงก์ซับ .vtt (ถ้ามี)
          <input
            className={clsx(field, "mt-1")}
            value={subtitle}
            onChange={(e) => setSubtitle(e.target.value)}
            placeholder="https://…/th.vtt"
          />
        </label>
      </div>

      {uploading ? (
        <div className="mt-3 flex flex-col gap-1">
          <p className="text-xs text-accent-2">กำลังอัปโหลด {uploadPct}%</p>
          <div className="h-2 w-full overflow-hidden rounded-full bg-panel-2">
            <div className="h-full bg-accent transition-all" style={{ width: `${uploadPct}%` }} />
          </div>
        </div>
      ) : null}

      <div className="mt-3 flex flex-wrap gap-2">
        <button
          type="button"
          disabled={busy !== null || uploading}
          className="h-10 rounded-xl bg-accent px-4 text-sm font-semibold text-on-accent disabled:opacity-50"
          onClick={() => void save()}
        >
          {busy === "save" ? "กำลังบันทึก…" : "บันทึกตอนนี้"}
        </button>
        <label
          className={clsx(
            "inline-flex h-10 cursor-pointer items-center rounded-xl border border-accent px-3 text-xs font-semibold text-accent-2",
            busy !== null || uploading ? "pointer-events-none opacity-50" : "",
          )}
        >
          {uploading ? `กำลังอัปโหลด ${uploadPct}%` : "อัปโหลดไฟล์ตอนนี้"}
          <input
            className="sr-only"
            type="file"
            accept={VIDEO_ACCEPT}
            disabled={busy !== null || uploading}
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (file) onUpload(file);
            }}
          />
        </label>
      </div>
    </li>
  );
}
