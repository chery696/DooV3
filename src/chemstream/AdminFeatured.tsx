import { useEffect, useRef, useState } from "react";
import { clsx } from "clsx";
import { ArrowDown, ArrowUp, Eye, EyeOff, Search, Trash2 } from "lucide-react";
import {
  adminFeaturedAdd,
  adminFeaturedList,
  adminFeaturedMove,
  adminFeaturedRemove,
  adminFeaturedSearch,
  adminFeaturedToggle,
  adminFeaturedUpdate,
  type AdminFeaturedPayload,
  type FeaturedSearchResult,
} from "./api";
import { FEATURED_DESCRIPTION_MAX, FEATURED_TITLE_MAX } from "@/lib/featured/featured-core";

const field =
  "h-10 w-full rounded-xl border border-line bg-panel-2 px-3 text-sm outline-none focus:border-accent";

function PreviewCard({
  title,
  description,
  poster,
  year,
  score,
}: {
  title: string;
  description: string;
  poster: string;
  year: number;
  score: number;
}) {
  return (
    <div className="grid overflow-hidden rounded-2xl border border-line bg-panel sm:grid-cols-[7rem_1fr]">
      <div className="aspect-[2/3] bg-panel-2 sm:aspect-auto">
        {poster ? (
          <img src={poster} alt="" className="h-full w-full object-cover" loading="lazy" decoding="async" />
        ) : (
          <div className="flex h-full min-h-24 items-center justify-center text-xs text-muted">ไม่มีภาพปก</div>
        )}
      </div>
      <div className="flex min-w-0 flex-col gap-1.5 p-3">
        <p className="line-clamp-2 text-lg font-extrabold leading-tight">{title || "ชื่อเรื่อง"}</p>
        <p className="line-clamp-3 text-xs leading-relaxed text-muted">
          {year || "—"} · {Number(score || 0).toFixed(1)}
          {description ? ` · ${description}` : ""}
        </p>
        <span className="mt-1 w-fit rounded-xl bg-accent px-3 py-1.5 text-xs font-semibold text-on-accent">
          เล่นตอนที่ 1
        </span>
      </div>
    </div>
  );
}

export function AdminFeatured({
  onToast,
  onChanged,
}: {
  onToast: (m: string) => void;
  onChanged?: () => void;
}) {
  const [data, setData] = useState<AdminFeaturedPayload | null>(null);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<FeaturedSearchResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [placement, setPlacement] = useState<"top" | "bottom">("bottom");
  const [editing, setEditing] = useState<number | null>(null);
  const [draftTitle, setDraftTitle] = useState("");
  const [draftDescription, setDraftDescription] = useState("");
  const [busy, setBusy] = useState(false);
  const debounce = useRef<ReturnType<typeof setTimeout> | null>(null);

  async function load() {
    try {
      setData(await adminFeaturedList());
    } catch (e) {
      onToast(e instanceof Error ? e.message : "โหลดรายการแนะนำไม่สำเร็จ");
    }
  }

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (debounce.current) clearTimeout(debounce.current);
    const q = query.trim();
    if (!q) {
      setResults([]);
      setSearching(false);
      return;
    }
    setSearching(true);
    debounce.current = setTimeout(async () => {
      try {
        setResults(await adminFeaturedSearch({ data: { q } }));
      } catch (e) {
        onToast(e instanceof Error ? e.message : "ค้นหาไม่สำเร็จ");
        setResults([]);
      } finally {
        setSearching(false);
      }
    }, 300);
    return () => {
      if (debounce.current) clearTimeout(debounce.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query]);

  async function run(task: () => Promise<unknown>, ok: string) {
    if (busy) return;
    setBusy(true);
    try {
      await task();
      await load();
      onChanged?.();
      onToast(ok);
    } catch (e) {
      onToast(e instanceof Error ? e.message : "ทำไม่สำเร็จ");
    } finally {
      setBusy(false);
    }
  }

  const items = data?.items ?? [];
  const max = data?.max ?? 20;
  const atLimit = items.length >= max;

  return (
    <div className="flex flex-col gap-4">
      <div className="rounded-2xl border border-line bg-panel p-4">
        <p className="text-sm font-bold">หนังแนะนำบนหน้าแรก (carousel)</p>
        <p className="mt-1 text-xs leading-relaxed text-muted">
          เลือกเรื่องที่จะโชว์เป็นการ์ดใหญ่บนหน้าแรก เรียงลำดับด้วยปุ่ม ▲▼ เปิด/ปิดได้โดยไม่ต้องลบ
          และเขียนข้อความทับบนการ์ดได้ สูงสุด {max} เรื่อง
        </p>
        <p className="mt-1 text-xs text-accent-2">
          {items.length}/{max} เรื่อง
          {data?.usingFallback
            ? " · ตอนนี้หน้าแรกใช้รายการสำรอง (เรื่องใหม่ล่าสุด) เพราะยังไม่มีรายการที่เปิดแสดง"
            : ""}
        </p>
      </div>

      <div className="rounded-2xl border border-line bg-panel p-4">
        <p className="mb-2 text-sm font-bold">เพิ่มเรื่อง</p>
        <div className="flex flex-col gap-2 sm:flex-row">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted" />
            <input
              className={clsx(field, "pl-9")}
              placeholder="ค้นหาชื่อไทย / ชื่อต้นฉบับ / slug"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
          <select
            className={clsx(field, "sm:w-40")}
            value={placement}
            onChange={(e) => setPlacement(e.target.value === "top" ? "top" : "bottom")}
          >
            <option value="bottom">แทรกท้ายรายการ</option>
            <option value="top">แทรกต้นรายการ</option>
          </select>
        </div>
        {atLimit ? <p className="mt-2 text-xs text-danger">ถึงขีดจำกัดแล้ว — ลบรายการเก่าก่อนเพิ่มเรื่องใหม่</p> : null}
        {searching ? <p className="mt-2 text-xs text-muted">กำลังค้นหา…</p> : null}
        {results.length > 0 ? (
          <ul className="mt-3 flex flex-col gap-2">
            {results.map((row) => (
              <li key={row.id} className="flex items-center gap-3 rounded-xl border border-line bg-panel-2 p-2">
                <div className="h-14 w-10 shrink-0 overflow-hidden rounded-md bg-panel">
                  {row.poster ? (
                    <img src={row.poster} alt="" className="h-full w-full object-cover" loading="lazy" />
                  ) : null}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold">{row.title}</p>
                  <p className="text-xs text-muted">
                    {row.year} · {row.kind}
                    {row.vip ? " · VIP" : ""}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={busy || row.alreadyFeatured || atLimit}
                  className="h-9 shrink-0 rounded-xl bg-accent px-3 text-xs font-semibold text-on-accent disabled:opacity-40"
                  onClick={() =>
                    void run(
                      () => adminFeaturedAdd({ data: { mediaId: row.id, placement } }),
                      `เพิ่ม “${row.title}” เข้า carousel แล้ว`,
                    )
                  }
                >
                  {row.alreadyFeatured ? "อยู่ในรายการ" : "เพิ่ม"}
                </button>
              </li>
            ))}
          </ul>
        ) : query.trim() && !searching ? (
          <p className="mt-2 text-xs text-muted">ไม่พบเรื่องที่ตรงกับคำค้น</p>
        ) : null}
      </div>

      <div className="flex flex-col gap-2">
        {items.length === 0 ? (
          <p className="rounded-2xl border border-dashed border-line px-4 py-10 text-center text-sm text-muted">
            ยังไม่มีรายการแนะนำ — ค้นหาเรื่องด้านบนเพื่อเพิ่ม
          </p>
        ) : null}
        {items.map((item, index) => (
          <div key={item.featuredId} className="rounded-2xl border border-line bg-panel p-3">
            <div className="flex flex-wrap items-center gap-3">
              <span className="w-6 text-center text-sm font-bold text-muted">{index + 1}</span>
              <div className="h-16 w-11 shrink-0 overflow-hidden rounded-md bg-panel-2">
                {item.posterFallback ? (
                  <img src={item.posterFallback} alt="" className="h-full w-full object-cover" loading="lazy" />
                ) : null}
              </div>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-semibold">{item.rawTitle}</p>
                <p className="text-xs text-muted">
                  {item.year} · {item.kind}
                  {item.vip ? " · VIP" : ""}
                </p>
                {item.customTitle || item.customDescription ? (
                  <p className="mt-1 truncate text-xs text-accent-2">
                    ข้อความทับ: {item.customTitle || "—"}
                    {item.customDescription ? ` · ${item.customDescription}` : ""}
                  </p>
                ) : null}
              </div>
              <span
                className={clsx(
                  "rounded-full px-2 py-0.5 text-[11px] font-semibold",
                  item.isActive ? "bg-ok/20 text-ok" : "bg-panel-2 text-muted",
                )}
              >
                {item.isActive ? "แสดงอยู่" : "ซ่อนอยู่"}
              </span>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  aria-label="เลื่อนขึ้น"
                  disabled={busy || index === 0}
                  className="flex size-9 items-center justify-center rounded-lg border border-line disabled:opacity-30"
                  onClick={() =>
                    void run(
                      () => adminFeaturedMove({ data: { id: item.featuredId, direction: "up" } }),
                      "เลื่อนลำดับแล้ว",
                    )
                  }
                >
                  <ArrowUp className="size-4" />
                </button>
                <button
                  type="button"
                  aria-label="เลื่อนลง"
                  disabled={busy || index === items.length - 1}
                  className="flex size-9 items-center justify-center rounded-lg border border-line disabled:opacity-30"
                  onClick={() =>
                    void run(
                      () => adminFeaturedMove({ data: { id: item.featuredId, direction: "down" } }),
                      "เลื่อนลำดับแล้ว",
                    )
                  }
                >
                  <ArrowDown className="size-4" />
                </button>
                <button
                  type="button"
                  aria-label={item.isActive ? "ซ่อนจากหน้าแรก" : "แสดงบนหน้าแรก"}
                  disabled={busy}
                  className="flex size-9 items-center justify-center rounded-lg border border-line disabled:opacity-30"
                  onClick={() =>
                    void run(
                      () => adminFeaturedToggle({ data: { id: item.featuredId, isActive: !item.isActive } }),
                      item.isActive ? "ซ่อนจากหน้าแรกแล้ว" : "เปิดแสดงบนหน้าแรกแล้ว",
                    )
                  }
                >
                  {item.isActive ? <Eye className="size-4" /> : <EyeOff className="size-4" />}
                </button>
                <button
                  type="button"
                  aria-label="แก้ข้อความบนการ์ด"
                  className="h-9 rounded-lg border border-line px-2 text-xs"
                  onClick={() => {
                    setEditing(editing === item.featuredId ? null : item.featuredId);
                    setDraftTitle(item.customTitle);
                    setDraftDescription(item.customDescription);
                  }}
                >
                  ข้อความ
                </button>
                <button
                  type="button"
                  aria-label="ลบออกจาก carousel"
                  disabled={busy}
                  className="flex size-9 items-center justify-center rounded-lg border border-danger/50 text-danger disabled:opacity-30"
                  onClick={() => {
                    if (!confirm(`ลบ “${item.rawTitle}” ออกจากรายการแนะนำ?`)) return;
                    void run(
                      () => adminFeaturedRemove({ data: { id: item.featuredId } }),
                      "ลบออกจาก carousel แล้ว",
                    );
                  }}
                >
                  <Trash2 className="size-4" />
                </button>
              </div>
            </div>

            {editing === item.featuredId ? (
              <div className="mt-3 grid gap-2 rounded-xl border border-line bg-panel-2 p-3 md:grid-cols-2">
                <label className="text-xs text-muted">
                  ชื่อบนการ์ด (เว้นว่าง = ใช้ชื่อจริงของเรื่อง)
                  <input
                    className={clsx(field, "mt-1")}
                    maxLength={FEATURED_TITLE_MAX}
                    value={draftTitle}
                    onChange={(e) => setDraftTitle(e.target.value)}
                    placeholder={item.rawTitle}
                  />
                </label>
                <label className="text-xs text-muted">
                  คำอธิบายบนการ์ด (ไม่เกิน {FEATURED_DESCRIPTION_MAX} ตัวอักษร)
                  <input
                    className={clsx(field, "mt-1")}
                    maxLength={FEATURED_DESCRIPTION_MAX}
                    value={draftDescription}
                    onChange={(e) => setDraftDescription(e.target.value)}
                    placeholder={item.rawDescription}
                  />
                </label>
                <div className="md:col-span-2">
                  <p className="mb-1 text-xs text-muted">ตัวอย่างการ์ดจริงบนหน้าแรก</p>
                  <PreviewCard
                    title={draftTitle || item.rawTitle}
                    description={draftDescription || item.rawDescription}
                    poster={item.posterFallback}
                    year={item.year}
                    score={item.score}
                  />
                </div>
                <div className="flex flex-wrap gap-2 md:col-span-2">
                  <button
                    type="button"
                    disabled={busy}
                    className="h-10 rounded-xl bg-accent px-4 text-sm font-semibold text-on-accent disabled:opacity-40"
                    onClick={async () => {
                      await run(
                        () =>
                          adminFeaturedUpdate({
                            data: {
                              id: item.featuredId,
                              customTitle: draftTitle || null,
                              customDescription: draftDescription || null,
                            },
                          }),
                        "บันทึกข้อความบนการ์ดแล้ว",
                      );
                      setEditing(null);
                    }}
                  >
                    บันทึก
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    className="h-10 rounded-xl border border-line px-4 text-sm disabled:opacity-40"
                    onClick={async () => {
                      setDraftTitle("");
                      setDraftDescription("");
                      await run(
                        () =>
                          adminFeaturedUpdate({
                            data: { id: item.featuredId, customTitle: null, customDescription: null },
                          }),
                        "ล้างข้อความ กลับไปใช้ข้อมูลเดิมของเรื่องแล้ว",
                      );
                      setEditing(null);
                    }}
                  >
                    ล้างกลับใช้ข้อมูลเดิมของเรื่อง
                  </button>
                </div>
              </div>
            ) : null}
          </div>
        ))}
      </div>
    </div>
  );
}
