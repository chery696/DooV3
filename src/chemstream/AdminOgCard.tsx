import { useCallback, useEffect, useRef, useState } from "react";
import {
  adminCancelOgBackfill,
  adminOgBackfillStatus,
  adminOgStatus,
  adminRegenerateOg,
  adminStartOgBackfill,
  type OgBackfillPayload,
  type OgStatusPayload,
} from "./api";
import { composeOgTitle } from "@/lib/og/og-core";

const STATUS_LABEL: Record<string, string> = {
  idle: "ยังไม่สร้าง",
  queued: "รอคิว",
  running: "กำลังสร้าง…",
  ready: "สร้างแล้ว",
  error: "สร้างไม่สำเร็จ",
  skipped: "ข้าม (โปสเตอร์เล็ก/ไม่มี)",
};

const STATUS_TONE: Record<string, string> = {
  idle: "border-line text-muted",
  queued: "border-line text-muted",
  running: "border-accent text-accent",
  ready: "border-ok text-ok",
  error: "border-danger text-danger",
  skipped: "border-gold text-gold",
};

export function AdminOgCard({
  titleId,
  poster,
  originalTitle,
  year,
  siteLabel,
  onToast,
}: {
  titleId: number;
  poster: string;
  originalTitle: string;
  year: number;
  siteLabel: string;
  onToast: (message: string) => void;
}) {
  const [state, setState] = useState<OgStatusPayload | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const timer = useRef<number | null>(null);

  const load = useCallback(async () => {
    try {
      const next = await adminOgStatus({ data: { id: titleId } });
      setState(next);
      setError("");
      return next;
    } catch (err) {
      setError((err as Error).message || "อ่านสถานะไม่สำเร็จ");
      return null;
    }
  }, [titleId]);

  useEffect(() => {
    void load();
  }, [load]);

  // Poll only while a job is actually in the queue or running.
  useEffect(() => {
    const active = state?.status === "queued" || state?.status === "running";
    if (!active) return;
    timer.current = window.setTimeout(() => void load(), 2000);
    return () => {
      if (timer.current) window.clearTimeout(timer.current);
    };
  }, [state, load]);

  const regenerate = async () => {
    setBusy(true);
    try {
      await adminRegenerateOg({ data: { id: titleId } });
      onToast("สั่งสร้าง OG Image แล้ว กำลังทำเบื้องหลัง");
      setState((prev) => (prev ? { ...prev, status: "queued", error: "" } : prev));
      await load();
    } catch (err) {
      onToast((err as Error).message || "สั่งสร้างไม่สำเร็จ");
    } finally {
      setBusy(false);
    }
  };

  const shareTitle = state?.shareTitle || composeOgTitle({ title: "", originalTitle, year });
  const preview = state?.cardUrl || poster;
  const status = state?.status ?? "idle";

  return (
    <div className="flex flex-col gap-3 rounded-xl border border-line bg-panel-2 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-sm font-semibold text-fg">OG Image (การ์ดแชร์ 1200×630)</div>
        <span className={`rounded-full border px-2 py-0.5 text-[11px] ${STATUS_TONE[status] ?? "border-line text-muted"}`}>
          {STATUS_LABEL[status] ?? status}
          {state?.version ? ` · v${state.version}` : ""}
        </span>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <div className="mb-1 text-[11px] text-muted">ไฟล์ที่มีอยู่</div>
          {preview ? (
            <img
              src={preview}
              alt="OG Image ปัจจุบัน"
              width={1200}
              height={630}
              className="aspect-[1200/630] w-full rounded-lg border border-line object-cover"
              loading="lazy"
            />
          ) : (
            <div className="flex aspect-[1200/630] w-full items-center justify-center rounded-lg border border-dashed border-line text-xs text-muted">
              ยังไม่มีรูป
            </div>
          )}
        </div>
        <div>
          <div className="mb-1 text-[11px] text-muted">ตัวอย่างเมื่อแชร์บน LINE / Facebook / X</div>
          <div className="overflow-hidden rounded-lg border border-line bg-panel">
            {preview ? (
              <img
                src={preview}
                alt="ตัวอย่างการ์ดแชร์"
                width={1200}
                height={630}
                className="aspect-[1200/630] w-full object-cover"
                loading="lazy"
              />
            ) : (
              <div className="flex aspect-[1200/630] w-full items-center justify-center text-xs text-muted">ไม่มีรูป</div>
            )}
            <div className="border-t border-line px-2 py-1.5">
              <div className="line-clamp-2 text-xs font-semibold text-fg">{shareTitle || "ชื่อเรื่อง"}</div>
              <div className="text-[11px] text-muted">{siteLabel}</div>
            </div>
          </div>
        </div>
      </div>

      {state?.error ? <p className="text-xs text-danger">เหตุผล: {state.error}</p> : null}
      {error ? <p className="text-xs text-danger">{error}</p> : null}
      {!state?.cardUrl ? (
        <p className="text-[11px] text-muted">
          ยังใช้โปสเตอร์เป็นรูปแชร์ก่อน — กดสร้างเพื่อให้ได้การ์ด 1200×630 พร้อมชื่อเรื่อง
        </p>
      ) : null}

      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className="h-9 rounded-lg bg-accent px-3 text-xs font-semibold text-on-accent disabled:opacity-60"
          disabled={busy || status === "running" || status === "queued"}
          onClick={() => void regenerate()}
        >
          {state?.cardUrl ? "สร้าง OG ใหม่" : "สร้าง OG Image"}
        </button>
        <button
          type="button"
          className="h-9 rounded-lg border border-line px-3 text-xs"
          onClick={() => void load()}
        >
          รีเฟรชสถานะ
        </button>
      </div>
    </div>
  );
}

const BACKFILL_RUN_LABELS: Record<string, string> = {
  running: "กำลังทำงาน",
  finished: "เสร็จแล้ว",
  cancelled: "หยุดกลางทาง",
  aborted: "ถูกขัดจังหวะ (เซิร์ฟเวอร์รีสตาร์ท)",
};

function backfillRunLabel(status: string): string {
  return BACKFILL_RUN_LABELS[status] ?? status;
}

export function AdminOgBackfill({ onToast }: { onToast: (message: string) => void }) {
  const [state, setState] = useState<OgBackfillPayload | null>(null);
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setState(await adminOgBackfillStatus());
    } catch {
      /* the panel simply stays empty */
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!state?.running) return;
    const id = window.setTimeout(() => void load(), 3000);
    return () => window.clearTimeout(id);
  }, [state, load]);

  const start = async () => {
    setBusy(true);
    try {
      setState(await adminStartOgBackfill({ data: { password } }));
      setPassword("");
      onToast("เริ่มสร้าง OG ให้ทุกเรื่องที่ยังไม่มี (ทำทีละเรื่อง)");
    } catch (err) {
      onToast((err as Error).message || "เริ่มไม่สำเร็จ");
    } finally {
      setBusy(false);
    }
  };

  const stop = async () => {
    setBusy(true);
    try {
      setState(await adminCancelOgBackfill());
      onToast("หยุดคิวแล้ว ทำต่อได้ภายหลังโดยกดเริ่มอีกครั้ง");
    } catch (err) {
      onToast((err as Error).message || "หยุดไม่สำเร็จ");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-2 rounded-xl border border-line bg-panel-2 p-3">
      <div className="text-sm font-semibold text-fg">สร้าง OG ให้ทั้งคลัง</div>
      <p className="text-[11px] text-muted">
        ไล่สร้างทีละเรื่องผ่านคิวเดียวกับปุ่มด้านบน ข้ามเรื่องที่มีรูปแล้ว กดหยุดได้ทุกเมื่อแล้วกลับมาทำต่อ
      </p>
      {state ? (
        <p className="text-xs text-muted">
          ความคืบหน้า {state.done}/{state.total} · พัง {state.failed} · ข้าม {state.skipped}
          {state.running ? " · กำลังทำงาน" : ""}
        </p>
      ) : null}
      {state?.last ? (
        <p className="text-[11px] text-muted">
          รอบล่าสุด ({backfillRunLabel(state.last.status)}): {state.last.done}/{state.last.total} · พัง{" "}
          {state.last.failed} · ข้าม {state.last.skipped}
          {state.last.startedAt ? ` · ${new Date(state.last.startedAt).toLocaleString("th-TH")}` : ""}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <input
          type="password"
          className="h-9 w-40 rounded-lg border border-line bg-panel px-2 text-xs"
          placeholder="รหัสผ่านแอดมิน"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
        <button
          type="button"
          className="h-9 rounded-lg bg-accent px-3 text-xs font-semibold text-on-accent disabled:opacity-60"
          disabled={busy || state?.running || password.length < 1}
          onClick={() => void start()}
        >
          เริ่มสร้างทั้งหมด
        </button>
        <button
          type="button"
          className="h-9 rounded-lg border border-line px-3 text-xs disabled:opacity-60"
          disabled={busy || !state?.running}
          onClick={() => void stop()}
        >
          หยุด
        </button>
      </div>
    </div>
  );
}
