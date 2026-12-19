import type { SeoTitle } from "./model.ts";

export function sortNewestTitles(titles: SeoTitle[]): SeoTitle[] {
  return [...titles].sort((a, b) => {
    const da = a.createdAt || a.updatedAt || "";
    const db = b.createdAt || b.updatedAt || "";
    return db.localeCompare(da) || b.id - a.id;
  });
}

export function sortPopularTitles(titles: SeoTitle[]): SeoTitle[] {
  return [...titles].sort(
    (a, b) =>
      (b.viewCount ?? 0) - (a.viewCount ?? 0) ||
      b.score - a.score ||
      b.year - a.year ||
      a.id - b.id,
  );
}

export function paginateTitles(titles: SeoTitle[], page: number, pageSize: number): {
  items: SeoTitle[];
  page: number;
  totalPages: number;
} {
  const totalPages = Math.max(1, Math.ceil(titles.length / pageSize));
  const current = Math.min(Math.max(1, Math.floor(page)), totalPages);
  const start = (current - 1) * pageSize;
  return { items: titles.slice(start, start + pageSize), page: current, totalPages };
}
