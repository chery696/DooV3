import { getSql } from "@/lib/db";
import type { CategorySummary, SeoEpisode, SeoTitle } from "./model";
import { seoSlugify } from "./text";
import { episodePath, categoryPath, isSeriesKind } from "./paths";

type Row = {
  id: number;
  slug: string;
  title: string;
  original_title: string | null;
  year: number;
  kind: string;
  region: string;
  cat: string;
  parent_cat: string | null;
  genre: string;
  audio: string | null;
  score: number | null;
  view_count: number | null;
  rating_avg: number | null;
  rating_count: number | null;
  poster: string | null;
  og_image: string | null;
  og_image_version: number | null;
  blurb: string | null;
  synopsis: string | null;
  runtime: string | null;
  status: string;
  created_at: string | Date | null;
  updated_at: string | Date | null;
  ep_id: number | null;
  ep_no: number | null;
  ep_slug: string | null;
  ep_title: string | null;
  ep_dur: string | null;
  duration_minutes: number | null;
  ep_published: boolean | null;
  subtitles: string | null;
  ep_updated_at: string | Date | null;
};

const PLACEHOLDER_IMG = "/og.jpg";
const warnedMissingSynopsis = new Set<string>();

function iso(value: string | Date | null | undefined): string | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function subtitleLangs(raw: string | null | undefined): string[] {
  try {
    const parsed = JSON.parse(raw || "[]");
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((item) => (item && typeof item === "object" ? String((item as { lang?: unknown }).lang ?? "") : ""))
      .filter(Boolean);
  } catch {
    return [];
  }
}

function warnMissingSynopsis(slug: string): void {
  if (warnedMissingSynopsis.has(slug)) return;
  warnedMissingSynopsis.add(slug);
  // เจ้าของเว็บควรเติมเรื่องย่อจริงใน DB — ระบบใช้ fallback จาก genre+ปี ไปก่อน
  console.warn(`[seo] title "${slug}" has no synopsis in DB — using genre/year fallback description`);
}

function toSeoTitle(rows: Row[]): SeoTitle {
  const first = rows[0];
  const episodes: SeoEpisode[] = [];
  for (const row of rows) {
    if (row.ep_id == null || row.ep_no == null) continue;
    episodes.push({
      id: Number(row.ep_id),
      no: Number(row.ep_no),
      slug: row.ep_slug || `ep-${row.ep_no}`,
      title: row.ep_title || `ตอนที่ ${row.ep_no}`,
      dur: row.ep_dur || "",
      durationMinutes: row.duration_minutes == null ? null : Number(row.duration_minutes),
      isPublished: row.ep_published !== false,
      subtitleLangs: subtitleLangs(row.subtitles),
      updatedAt: iso(row.ep_updated_at),
    });
  }
  episodes.sort((a, b) => a.no - b.no);
  if (episodes.length === 0) {
    // A published title with no episode rows still plays as episode 1 (same as getCatalog).
    episodes.push({
      id: 0,
      no: 1,
      slug: "ep-1",
      title: "ตอนที่ 1",
      dur: first.runtime || "",
      durationMinutes: null,
      isPublished: true,
      subtitleLangs: [],
      updatedAt: iso(first.updated_at),
    });
  }
  if (!first.synopsis?.trim()) warnMissingSynopsis(first.slug);
  const audio = (first.audio || "").split(",").map((s) => s.trim()).filter(Boolean);
  return {
    id: Number(first.id),
    slug: first.slug,
    title: first.title,
    originalTitle: first.original_title || "",
    year: Number(first.year),
    kind: first.kind,
    region: first.region,
    cat: first.cat,
    parentCat: first.parent_cat || "",
    genre: first.genre,
    audio,
    score: Number(first.score || 0),
    viewCount: Number(first.view_count ?? 0),
    ratingAvg: Number(first.rating_avg ?? 0),
    ratingCount: Number(first.rating_count ?? 0),
    poster: first.poster || PLACEHOLDER_IMG,
    ogImage: first.og_image || "",
    ogImageVersion: Number(first.og_image_version ?? 0),
    blurb: first.blurb || "",
    synopsis: first.synopsis || "",
    runtime: first.runtime || "",
    status: first.status,
    createdAt: iso(first.created_at),
    updatedAt: iso(first.updated_at),
    episodes,
  };
}

const PUBLIC_ROWS_SQL = `
  select t.id, t.slug, t.title, coalesce(t.original_title, '') as original_title,
         t.year, t.kind, t.region, t.cat, coalesce(t.parent_cat, '') as parent_cat, t.genre,
         t.audio, t.score, coalesce(t.view_count, 0) as view_count,
         coalesce((select round(avg(r.stars)::numeric, 1) from title_ratings r
                    where r.title_id = t.id and r.hidden = false), 0)::float8 as rating_avg,
         coalesce((select count(*) from title_ratings r
                    where r.title_id = t.id and r.hidden = false), 0)::int as rating_count,
         t.poster, coalesce(t.og_image, '') as og_image,
         coalesce(t.og_image_version, 0) as og_image_version, t.blurb, t.synopsis,
         coalesce(t.runtime, '') as runtime, t.status, t.created_at, t.updated_at,
         e.id as ep_id, e.no as ep_no, coalesce(e.slug, '') as ep_slug,
         coalesce(e.title, '') as ep_title, coalesce(e.dur, '') as ep_dur,
         e.duration_minutes, e.is_published as ep_published, e.subtitles,
         e.updated_at as ep_updated_at
  from titles t
  left join episodes e on e.title_id = t.id and e.is_published is not false
  where t.status = 'published'
  order by t.id, e.sort, e.no
`;

function groupRows(rows: Row[]): SeoTitle[] {
  const map = new Map<number, Row[]>();
  for (const row of rows) {
    const id = Number(row.id);
    const list = map.get(id);
    if (list) list.push(row);
    else map.set(id, [row]);
  }
  return [...map.values()].map(toSeoTitle);
}

/** All published titles with only published episodes — used by sitemap/RSS/search. */
export async function listPublishedTitles(): Promise<SeoTitle[]> {
  try {
    const sql = await getSql();
    const rows = await sql.query<Row>(PUBLIC_ROWS_SQL);
    return groupRows(rows);
  } catch (err) {
    console.error("[seo] listPublishedTitles failed:", err);
    return [];
  }
}

export type SlugLookup =
  | { kind: "title"; title: SeoTitle }
  | { kind: "redirect"; slug: string; titleKind: string }
  | { kind: "gone" };

export async function findPublishedTitleBySlug(rawSlug: string): Promise<SlugLookup> {
  const slug = rawSlug.trim().toLowerCase();
  if (!slug) return { kind: "gone" };
  const sql = await getSql();
  const rows = await sql.query<Row>(
    `${PUBLIC_ROWS_SQL.replace("order by t.id, e.sort, e.no", "")}
     and t.slug = $1 order by e.sort, e.no`,
    [slug],
  );
  if (rows.length) return { kind: "title", title: toSeoTitle(rows) };
  const old = await sql<{ slug: string; kind: string; status: string }>`
    select t.slug, t.kind, t.status from slug_redirects r
    join titles t on t.id = r.title_id
    where r.old_slug = ${slug}
  `;
  if (old[0] && old[0].status === "published") {
    return { kind: "redirect", slug: old[0].slug, titleKind: old[0].kind };
  }
  return { kind: "gone" };
}

export async function findPublishedTitleById(id: number): Promise<SeoTitle | null> {
  if (!Number.isFinite(id) || id <= 0) return null;
  const sql = await getSql();
  const rows = await sql.query<Row>(
    `${PUBLIC_ROWS_SQL.replace("order by t.id, e.sort, e.no", "")}
     and t.id = $1 order by e.sort, e.no`,
    [Math.floor(id)],
  );
  return rows.length ? toSeoTitle(rows) : null;
}

export type CategoryResult = { slug: string; name: string; titles: SeoTitle[] };

export async function findCategoryBySlug(rawSlug: string): Promise<CategoryResult | null> {
  const wanted = seoSlugify(rawSlug);
  if (!wanted) return null;
  const titles = await listPublishedTitles();
  const match = titles.filter((t) => seoSlugify(t.cat) === wanted);
  if (!match.length) return null;
  return { slug: seoSlugify(match[0].cat), name: match[0].cat, titles: match };
}

export async function listPublicCategories(): Promise<CategorySummary[]> {
  const titles = await listPublishedTitles();
  const map = new Map<string, CategorySummary>();
  for (const t of titles) {
    const slug = seoSlugify(t.cat);
    if (!slug) continue;
    const existing = map.get(slug);
    if (!existing) {
      map.set(slug, { slug, name: t.cat, count: 1, latestUpdatedAt: t.updatedAt });
    } else {
      existing.count += 1;
      if (t.updatedAt && (!existing.latestUpdatedAt || t.updatedAt > existing.latestUpdatedAt)) {
        existing.latestUpdatedAt = t.updatedAt;
      }
    }
  }
  return [...map.values()];
}

/** Search only published titles by title/slug/genre/category; used by /search. */
export async function searchPublishedTitles(query: string): Promise<SeoTitle[]> {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const titles = await listPublishedTitles();
  return titles.filter((t) =>
    [t.title, t.originalTitle, t.slug, t.genre, t.cat, t.region, String(t.year)]
      .join(" ")
      .toLowerCase()
      .includes(q),
  );
}

/** Sitemap builder context: all titles + categories + generated latest episode links. */
export type SeoCatalog = { titles: SeoTitle[]; categories: CategorySummary[] };

export async function loadSeoCatalog(): Promise<SeoCatalog> {
  const titles = await listPublishedTitles();
  const map = new Map<string, CategorySummary>();
  for (const t of titles) {
    const slug = seoSlugify(t.cat);
    if (!slug) continue;
    const existing = map.get(slug);
    if (!existing) map.set(slug, { slug, name: t.cat, count: 1, latestUpdatedAt: t.updatedAt });
    else {
      existing.count += 1;
      if (t.updatedAt && (!existing.latestUpdatedAt || t.updatedAt > existing.latestUpdatedAt)) {
        existing.latestUpdatedAt = t.updatedAt;
      }
    }
  }
  return { titles, categories: [...map.values()] };
}

export function categoryUrlFor(cat: string): string {
  return categoryPath(cat);
}

export function episodeUrlFor(t: SeoTitle, no: number): string {
  return isSeriesKind(t.kind) ? episodePath(t.kind, t.slug, no) : titlePathSafe(t);
}

function titlePathSafe(t: SeoTitle): string {
  return isSeriesKind(t.kind) ? `/series/${encodeURIComponent(t.slug)}` : `/movie/${encodeURIComponent(t.slug)}`;
}

/** old_slug → current slug/kind for published titles (used by legacy 301 routes). */
export async function listSlugRedirects(): Promise<Record<string, { slug: string; kind: string }>> {
  try {
    const sql = await getSql();
    const rows = await sql<{ old_slug: string; slug: string; kind: string }>`
      select r.old_slug, t.slug, t.kind
      from slug_redirects r
      join titles t on t.id = r.title_id
      where t.status = 'published'
    `;
    const out: Record<string, { slug: string; kind: string }> = {};
    for (const row of rows) out[row.old_slug] = { slug: row.slug, kind: row.kind };
    return out;
  } catch (err) {
    console.error("[seo] listSlugRedirects failed:", err);
    return {};
  }
}
