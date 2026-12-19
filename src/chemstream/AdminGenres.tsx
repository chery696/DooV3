import { useCallback, useEffect, useMemo, useState } from "react";
import clsx from "clsx";
import { ArrowDown, ArrowUp, Loader2, Merge, Pencil, Plus, Trash2 } from "lucide-react";
import {
  adminGenreCreate,
  adminGenreDelete,
  adminGenreList,
  adminGenreMerge,
  adminGenreMove,
  adminGenreToggle,
  adminGenreUpdate,
  adminSetTitleGenres,
  adminTitleGenres,
  type GenreSummary,
} from "./api";
import { GENRE_NAME_MAX, GENRE_SEO_DESCRIPTION_MAX, GENRE_SEO_TITLE_MAX, genreDisplayPath, genreSlug } from "@/lib/genres/genre-core";

type Toast = (message: string) => void;

export function AdminGenres({ onToast, onChanged }: { onToast: Toast; onChanged?: () => void }) {
  const [rows, setRows] = useState<GenreSummary[] | null>(null);
  const [busy, setBusy] = useState<string>("");
  const [error, setError] = useState("");
  const [newName, setNewName] = useState("");
  const [editing, setEditing] = useState<GenreSummary | null>(null);
  const [mergeFrom, setMergeFrom] = useState<GenreSummary | null>(null);
  const [mergeInto, setMergeInto] = useState<string>("");

  const load = useCallback(async () => {
    setError("");
    try {
      setRows(await adminGenreList());
    } catch (err) {
      setError(err instanceof Error ? err.message : "โหลดหมวดหมู่ไม่สำเร็จ");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const run = useCallback(
    async (key: string, task: () => Promise<unknown>, success: string) => {
      setBusy(key);
      setError("");
      try {
        await task();
        await load();
        onChanged?.();
        onToast(success);
      } catch (err) {
        setError(err instanceof Error ? err.message : "ทำรายการไม่สำเร็จ");
      } finally {
        setBusy("");
      }
    },
    [load, onChanged, onToast],
  );

  const mergeTargets = useMemo(
    () => (rows ?? []).filter((row) => mergeFrom && Number(row.id) !== Number(mergeFrom.id)),
    [rows, mergeFrom],
  );

  async function addGenre() {
    const name = newName.trim();
    if (!name) return;
    await run("create", () => adminGenreCreate({ data: { name } }), `เพิ่มหมวด "${name}" แล้ว`);
    setNewName("");
  }

  async function saveEdit(genre: GenreSummary, name: string, seoTitle: string, seoDescription: string) {
    await run(
      `edit-${genre.id}`,
      () => adminGenreUpdate({ data: { id: genre.id, name, seoTitle, seoDescription } }),
      "บันทึกหมวดหมู่แล้ว",
    );
    setEditing(null);
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="rounded-2xl border border-accent/40 bg-panel p-4">
        <h2 className="flex items-center gap-2 font-bold text-gold">
          <Plus className="size-4" /> เพิ่มหมวดหมู่ใหม่
        </h2>
        <p className="mt-1 break-words text-xs text-muted">
          ชื่อหมวดใช้ทำ URL อัตโนมัติ (เช่น &quot;ซีรี่ย์เกาหลี&quot; → {genreDisplayPath(genreSlug("ซีรี่ย์เกาหลี"))}) และเรียงลำดับได้ด้านล่าง
        </p>
        <div className="mt-3 flex flex-wrap gap-2">
          <input
            value={newName}
            onChange={(event) => setNewName(event.target.value)}
            maxLength={GENRE_NAME_MAX}
            placeholder="ชื่อหมวด เช่น ซีรี่ย์เกาหลี"
            className="h-11 min-w-0 flex-1 rounded-xl border border-line bg-bg px-3"
            onKeyDown={(event) => {
              if (event.key === "Enter") void addGenre();
            }}
          />
          <button
            type="button"
            disabled={!newName.trim() || busy === "create"}
            onClick={() => void addGenre()}
            className="h-11 rounded-xl bg-accent px-5 font-semibold text-on-accent disabled:opacity-50"
          >
            {busy === "create" ? "กำลังเพิ่ม…" : "เพิ่มหมวด"}
          </button>
        </div>
      </div>

      {error ? <p className="rounded-xl border border-red-500/40 bg-red-500/10 p-3 text-sm text-red-300">{error}</p> : null}

      {rows === null ? (
        <p className="flex items-center gap-2 text-sm text-muted">
          <Loader2 className="size-4 animate-spin" /> กำลังโหลดหมวดหมู่…
        </p>
      ) : rows.length === 0 ? (
        <p className="rounded-2xl border border-line bg-panel p-6 text-sm text-muted">ยังไม่มีหมวดหมู่ — เพิ่มจากช่องด้านบน</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {rows.map((genre, index) => (
            <li key={genre.id} className="rounded-2xl border border-line bg-panel p-3">
              <div className="flex flex-wrap items-center gap-2">
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-center gap-2 font-semibold">
                    <span className="truncate">{genre.name}</span>
                    <span
                      className={clsx(
                        "rounded-full px-2 py-0.5 text-[11px]",
                        genre.is_active ? "bg-emerald-500/15 text-emerald-300" : "bg-zinc-500/20 text-zinc-300",
                      )}
                    >
                      {genre.is_active ? "แสดงอยู่" : "ซ่อนอยู่"}
                    </span>
                    <span className="text-xs text-muted">{genre.count} เรื่อง</span>
                  </p>
                  <p className="truncate text-xs text-muted">
                    {genreDisplayPath(genre.slug)}
                    {genre.seo_title ? ` · SEO: ${genre.seo_title}` : ""}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-1">
                  <IconButton
                    label={`เลื่อน ${genre.name} ขึ้น`}
                    disabled={index === 0 || busy !== ""}
                    onClick={() => void run(`up-${genre.id}`, () => adminGenreMove({ data: { id: genre.id, direction: "up" } }), "เลื่อนลำดับแล้ว")}
                  >
                    <ArrowUp className="size-4" />
                  </IconButton>
                  <IconButton
                    label={`เลื่อน ${genre.name} ลง`}
                    disabled={index === rows.length - 1 || busy !== ""}
                    onClick={() => void run(`down-${genre.id}`, () => adminGenreMove({ data: { id: genre.id, direction: "down" } }), "เลื่อนลำดับแล้ว")}
                  >
                    <ArrowDown className="size-4" />
                  </IconButton>
                  <button
                    type="button"
                    disabled={busy !== ""}
                    onClick={() => setEditing(genre)}
                    className="h-9 rounded-lg border border-line px-3 text-xs"
                  >
                    <Pencil className="mr-1 inline size-3.5" /> แก้ไข
                  </button>
                  <button
                    type="button"
                    disabled={busy !== ""}
                    onClick={() =>
                      void run(
                        `toggle-${genre.id}`,
                        () => adminGenreToggle({ data: { id: genre.id, isActive: !genre.is_active } }),
                        genre.is_active ? "ซ่อนหมวดแล้ว" : "เปิดแสดงหมวดแล้ว",
                      )
                    }
                    className="h-9 rounded-lg border border-line px-3 text-xs"
                  >
                    {genre.is_active ? "ซ่อน" : "เปิดแสดง"}
                  </button>
                  <button
                    type="button"
                    disabled={busy !== "" || rows.length < 2}
                    onClick={() => {
                      setMergeFrom(genre);
                      setMergeInto("");
                    }}
                    className="h-9 rounded-lg border border-line px-3 text-xs"
                  >
                    <Merge className="mr-1 inline size-3.5" /> รวมหมวด
                  </button>
                  <button
                    type="button"
                    disabled={busy !== ""}
                    onClick={() => {
                      if (!window.confirm(`ลบหมวด "${genre.name}"? เรื่องที่อยู่ในหมวดจะยังอยู่ แต่จะถูกถอดออกจากหมวดนี้`)) return;
                      void run(`delete-${genre.id}`, () => adminGenreDelete({ data: { id: genre.id } }), "ลบหมวดแล้ว");
                    }}
                    className="h-9 rounded-lg border border-red-500/40 px-3 text-xs text-red-300"
                  >
                    <Trash2 className="mr-1 inline size-3.5" /> ลบ
                  </button>
                </div>
              </div>

              {editing?.id === genre.id ? (
                <GenreEditForm genre={genre} busy={busy === `edit-${genre.id}`} onCancel={() => setEditing(null)} onSave={saveEdit} />
              ) : null}

              {mergeFrom?.id === genre.id ? (
                <div className="mt-3 flex flex-wrap items-center gap-2 rounded-xl border border-gold/40 bg-bg p-3 text-sm">
                  <span>รวม &quot;{genre.name}&quot; เข้ากับ:</span>
                  <select
                    value={mergeInto}
                    onChange={(event) => setMergeInto(event.target.value)}
                    className="h-10 rounded-lg border border-line bg-panel px-2"
                  >
                    <option value="">เลือกหมวดปลายทาง</option>
                    {mergeTargets.map((row) => (
                      <option key={row.id} value={String(row.id)}>
                        {row.name} ({row.count})
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    disabled={!mergeInto || busy !== ""}
                    onClick={() => {
                      const target = mergeTargets.find((row) => String(row.id) === mergeInto);
                      if (!target) return;
                      if (!window.confirm(`รวม "${genre.name}" เข้ากับ "${target.name}"? หมวด "${genre.name}" จะถูกลบ`)) return;
                      void run(
                        `merge-${genre.id}`,
                        () => adminGenreMerge({ data: { sourceId: genre.id, targetId: target.id } }),
                        "รวมหมวดแล้ว",
                      );
                      setMergeFrom(null);
                    }}
                    className="h-10 rounded-lg bg-accent px-4 font-semibold text-on-accent disabled:opacity-50"
                  >
                    ยืนยันรวม
                  </button>
                  <button type="button" onClick={() => setMergeFrom(null)} className="h-10 rounded-lg border border-line px-4">
                    ยกเลิก
                  </button>
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function IconButton({
  label,
  disabled,
  onClick,
  children,
}: {
  label: string;
  disabled: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
      className="grid size-9 place-items-center rounded-lg border border-line disabled:opacity-40"
    >
      {children}
    </button>
  );
}

function GenreEditForm({
  genre,
  busy,
  onCancel,
  onSave,
}: {
  genre: GenreSummary;
  busy: boolean;
  onCancel: () => void;
  onSave: (genre: GenreSummary, name: string, seoTitle: string, seoDescription: string) => Promise<void>;
}) {
  const [name, setName] = useState(genre.name);
  const [seoTitle, setSeoTitle] = useState(genre.seo_title);
  const [seoDescription, setSeoDescription] = useState(genre.seo_description);
  return (
    <div className="mt-3 flex flex-col gap-2 rounded-xl border border-line bg-bg p-3">
      <label className="text-xs text-muted">
        ชื่อหมวด
        <input
          value={name}
          onChange={(event) => setName(event.target.value)}
          maxLength={GENRE_NAME_MAX}
          className="mt-1 h-10 w-full rounded-lg border border-line bg-panel px-3 text-sm text-fg"
        />
      </label>
      <label className="text-xs text-muted">
        SEO title (ไม่บังคับ — ใช้เป็นหัวข้อหน้าและ &lt;title&gt;)
        <input
          value={seoTitle}
          onChange={(event) => setSeoTitle(event.target.value)}
          maxLength={GENRE_SEO_TITLE_MAX}
          className="mt-1 h-10 w-full rounded-lg border border-line bg-panel px-3 text-sm text-fg"
        />
      </label>
      <label className="text-xs text-muted">
        SEO description (ไม่บังคับ)
        <textarea
          value={seoDescription}
          onChange={(event) => setSeoDescription(event.target.value)}
          maxLength={GENRE_SEO_DESCRIPTION_MAX}
          rows={2}
          className="mt-1 w-full rounded-lg border border-line bg-panel px-3 py-2 text-sm text-fg"
        />
      </label>
      <div className="flex gap-2">
        <button
          type="button"
          disabled={busy || !name.trim()}
          onClick={() => void onSave(genre, name.trim(), seoTitle.trim(), seoDescription.trim())}
          className="h-10 rounded-lg bg-accent px-4 font-semibold text-on-accent disabled:opacity-50"
        >
          {busy ? "กำลังบันทึก…" : "บันทึก"}
        </button>
        <button type="button" onClick={onCancel} className="h-10 rounded-lg border border-line px-4">
          ยกเลิก
        </button>
      </div>
    </div>
  );
}

/**
 * Multi-genre picker for one title. Rendered inside the title form once the
 * title exists (new titles get an id only after the first save).
 */
export function TitleGenrePicker({ titleId, onToast }: { titleId: number; onToast: Toast }) {
  const [all, setAll] = useState<GenreSummary[] | null>(null);
  const [selected, setSelected] = useState<number[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const [genres, ids] = await Promise.all([
          adminGenreList(),
          adminTitleGenres({ data: { titleId } }),
        ]);
        if (!alive) return;
        setAll(genres);
        setSelected(ids);
      } catch (err) {
        if (alive) setError(err instanceof Error ? err.message : "โหลดหมวดของเรื่องนี้ไม่สำเร็จ");
      }
    })();
    return () => {
      alive = false;
    };
  }, [titleId]);

  function toggle(id: number) {
    setSelected((prev) => (prev.includes(id) ? prev.filter((value) => value !== id) : [...prev, id]));
  }

  async function save() {
    setSaving(true);
    setError("");
    try {
      await adminSetTitleGenres({ data: { titleId, genreIds: selected } });
      onToast("บันทึกหมวดของเรื่องนี้แล้ว");
    } catch (err) {
      setError(err instanceof Error ? err.message : "บันทึกหมวดไม่สำเร็จ");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="rounded-xl border border-line bg-bg p-3">
      <p className="text-xs font-semibold text-fg">หมวดหมู่ของเรื่องนี้ (เลือกได้หลายหมวด)</p>
      <p className="mt-1 text-[11px] text-muted">
        เรื่องจะไปปรากฏในหน้า /genre/ ของทุกหมวดที่เลือก — หมวดแรกที่เลือกจะถูกใช้เป็นแนวหลักบนการ์ด
      </p>
      {error ? <p className="mt-2 text-xs text-red-300">{error}</p> : null}
      {all === null ? (
        <p className="mt-2 flex items-center gap-2 text-xs text-muted">
          <Loader2 className="size-3.5 animate-spin" /> กำลังโหลด…
        </p>
      ) : all.length === 0 ? (
        <p className="mt-2 text-xs text-muted">ยังไม่มีหมวดในระบบ — สร้างได้ที่แท็บ &quot;หมวดหมู่&quot;</p>
      ) : (
        <>
          <div className="mt-2 flex flex-wrap gap-2">
            {all.map((genre) => {
              const checked = selected.includes(Number(genre.id));
              return (
                <label
                  key={genre.id}
                  className={clsx(
                    "flex cursor-pointer items-center gap-2 rounded-lg border px-2.5 py-1.5 text-xs",
                    checked ? "border-accent bg-accent/15 text-fg" : "border-line text-muted",
                  )}
                >
                  <input type="checkbox" checked={checked} onChange={() => toggle(Number(genre.id))} />
                  {genre.name}
                </label>
              );
            })}
          </div>
          <button
            type="button"
            disabled={saving}
            onClick={() => void save()}
            className="mt-3 h-9 rounded-lg bg-accent px-4 text-xs font-semibold text-on-accent disabled:opacity-50"
          >
            {saving ? "กำลังบันทึก…" : "บันทึกหมวดของเรื่องนี้"}
          </button>
        </>
      )}
    </div>
  );
}
