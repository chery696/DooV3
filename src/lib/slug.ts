/**
 * URL slug rules — one place, used by titles and any future entity.
 * Lowercase latin letters, digits and single dashes only.
 */
export function slugify(raw: string): string {
  const s = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(s)) {
    throw new Error("slug ใช้ได้เฉพาะตัวอักษรอังกฤษ ตัวเลข และขีด");
  }
  return s;
}

export function isValidSlug(slug: string): boolean {
  return /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug);
}
