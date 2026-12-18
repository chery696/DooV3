/**
 * Pure helpers for the genre taxonomy: validation limits, ordering maths and
 * the shapes shared by the store, the server functions and the UI.
 */
import { z } from "zod";
import { seoSlugify } from "../seo/text.ts";

export const GENRE_NAME_MAX = 60;
export const GENRE_SEO_TITLE_MAX = 120;
export const GENRE_SEO_DESCRIPTION_MAX = 300;
export const GENRE_PAGE_SIZE = 24;
export const MAX_TITLE_GENRES = 8;

export type GenreRow = {
  id: number;
  name: string;
  slug: string;
  sort_order: number;
  is_active: boolean;
  seo_title: string;
  seo_description: string;
};

export type GenreSummary = GenreRow & { count: number };

/** Control characters are rejected everywhere: they break URLs, meta and JSON-LD. */
export function hasControlChars(value: string): boolean {
  // eslint-disable-next-line no-control-regex
  return /[\u0000-\u001f\u007f]/.test(value);
}

export function normalizeGenreName(raw: string): string {
  return String(raw ?? "").normalize("NFKC").replace(/\s+/g, " ").trim();
}

export function genreSlug(raw: string): string {
  return seoSlugify(normalizeGenreName(raw));
}

const textField = (max: number, label: string) =>
  z
    .string()
    .transform((value) => normalizeGenreName(value))
    .refine((value) => value.length <= max, `${label} ยาวเกิน ${max} ตัวอักษร`)
    .refine((value) => !hasControlChars(value), `${label} มีอักขระต้องห้าม`);

export const genreNameSchema = textField(GENRE_NAME_MAX, "ชื่อหมวดหมู่").refine(
  (value) => value.length > 0,
  "กรุณากรอกชื่อหมวดหมู่",
);

export const genreSeoTitleSchema = z
  .string()
  .default("")
  .transform((value) => normalizeGenreName(value))
  .refine((value) => value.length <= GENRE_SEO_TITLE_MAX, `SEO title ยาวเกิน ${GENRE_SEO_TITLE_MAX} ตัวอักษร`)
  .refine((value) => !hasControlChars(value), "SEO title มีอักขระต้องห้าม");

export const genreSeoDescriptionSchema = z
  .string()
  .default("")
  .transform((value) => normalizeGenreName(value))
  .refine(
    (value) => value.length <= GENRE_SEO_DESCRIPTION_MAX,
    `SEO description ยาวเกิน ${GENRE_SEO_DESCRIPTION_MAX} ตัวอักษร`,
  )
  .refine((value) => !hasControlChars(value), "SEO description มีอักขระต้องห้าม");

/** Page coming from a query string: junk, zero or out-of-range values mean page 1. */
export const genrePageParamSchema = z.preprocess((value) => {
  if (value === undefined || value === null || value === "") return undefined;
  const page = Number(value);
  return Number.isInteger(page) && page >= 1 && page <= 500 ? page : undefined;
}, z.number().int().min(1).max(500).optional());

export const genreIdSchema = z.number().int().positive();
export const genreIdsSchema = z.array(genreIdSchema).max(MAX_TITLE_GENRES, `เลือกได้สูงสุด ${MAX_TITLE_GENRES} หมวด`);

export const genreCreateSchema = z.object({
  name: genreNameSchema,
  seoTitle: genreSeoTitleSchema.optional(),
  seoDescription: genreSeoDescriptionSchema.optional(),
});

export const genreUpdateSchema = z.object({
  id: genreIdSchema,
  name: genreNameSchema.optional(),
  seoTitle: genreSeoTitleSchema.optional(),
  seoDescription: genreSeoDescriptionSchema.optional(),
});

export const genreMoveSchema = z.object({
  id: genreIdSchema,
  direction: z.enum(["up", "down"]),
});

export const genreToggleSchema = z.object({
  id: genreIdSchema,
  isActive: z.boolean(),
});

export const genreDeleteSchema = z.object({ id: genreIdSchema });

export const genreMergeSchema = z
  .object({ sourceId: genreIdSchema, targetId: genreIdSchema })
  .refine((value) => value.sourceId !== value.targetId, "เลือกหมวดปลายทางให้ต่างจากต้นทาง");

export const titleGenresSchema = z.object({
  titleId: z.number().int().positive(),
  genreIds: genreIdsSchema,
});

export class GenreError extends Error {}

/** Sorted by the stored order, then name, so equal orders never flicker. */
export function sortGenres<T extends { sort_order: number; name: string }>(rows: T[]): T[] {
  return [...rows].sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name, "th"));
}

export function nextSortOrder(rows: { sort_order: number }[]): number {
  return rows.reduce((max, row) => Math.max(max, row.sort_order), -1) + 1;
}

/** Moves one id inside the list; returns the input unchanged when it cannot move. */
export function moveId(ids: number[], id: number, direction: "up" | "down"): number[] {
  const index = ids.indexOf(id);
  if (index < 0) return [...ids];
  const target = direction === "up" ? index - 1 : index + 1;
  if (target < 0 || target >= ids.length) return [...ids];
  const next = [...ids];
  [next[index], next[target]] = [next[target], next[index]];
  return next;
}

/** Contiguous 0..n-1 positions for the given order. */
export function orderPositions(count: number): number[] {
  return Array.from({ length: Math.max(count, 0) }, (_, index) => index);
}

export function paginate<T>(
  items: T[],
  page: number,
  size = GENRE_PAGE_SIZE,
): { items: T[]; page: number; pages: number } {
  const pages = Math.max(Math.ceil(items.length / size), 1);
  const current = Math.min(Math.max(Math.floor(page) || 1, 1), pages);
  return { items: items.slice((current - 1) * size, current * size), page: current, pages };
}

/** Genre page copy: admin override first, generated text otherwise. */
export function genrePageCopy(
  genre: { name: string; seo_title: string; seo_description: string },
  siteName: string,
  count: number,
): { title: string; description: string } {
  const title = genre.seo_title.trim() || `ดู${genre.name} พากย์ไทย/ซับไทย HD`;
  const description =
    genre.seo_description.trim() ||
    `รวม${genre.name} ${count} เรื่อง ดูออนไลน์ พากย์ไทย/ซับไทย ชัด HD ที่ ${siteName}`;
  return { title, description };
}

/** Public URL for a genre page (Thai slugs stay readable, they are encoded). */
export function genrePath(slug: string): string {
  return `/genre/${encodeURIComponent(slug)}`;
}

/** The same path with the slug left decoded, for showing an admin the readable URL. */
export function genreDisplayPath(slug: string): string {
  return `/genre/${slug}`;
}
