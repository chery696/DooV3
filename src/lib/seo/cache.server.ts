/**
 * In-memory cache for generated sitemap/RSS responses. TTL = 1 hour matches
 * Cache-Control: public, max-age=3600. Call invalidateSeoCache() after media
 * changes so the next request regenerates immediately.
 */
import { createHash } from "node:crypto";

export const SEO_CACHE_TTL_MS = 60 * 60 * 1000;
export const CACHE_CONTROL = "public, max-age=3600";

type Entry = { body: string; etag: string; expiresAt: number; contentType: string };

const store = new Map<string, Entry>();

export function etagFor(body: string): string {
  return `"${createHash("sha1").update(body).digest("hex")}"`;
}

export function seoCacheGet(key: string): Entry | undefined {
  const entry = store.get(key);
  if (!entry) return undefined;
  if (entry.expiresAt <= Date.now()) {
    store.delete(key);
    return undefined;
  }
  return entry;
}

export function seoCacheSet(key: string, body: string, contentType: string): Entry {
  const entry: Entry = {
    body,
    etag: etagFor(body),
    expiresAt: Date.now() + SEO_CACHE_TTL_MS,
    contentType,
  };
  store.set(key, entry);
  return entry;
}

/** Invalidate every cached sitemap/RSS body (content changed hook). */
export function invalidateSeoCache(key?: string): void {
  if (key) store.delete(key);
  else store.clear();
}

export function seoTextResponse(request: Request, entry: { body: string; etag: string; contentType: string }): Response {
  const ifNoneMatch = request.headers.get("if-none-match");
  const headers = new Headers({
    "content-type": entry.contentType,
    "cache-control": CACHE_CONTROL,
    etag: entry.etag,
    "x-content-type-options": "nosniff",
  });
  if (ifNoneMatch && ifNoneMatch.split(",").map((v) => v.trim()).includes(entry.etag)) {
    return new Response(null, { status: 304, headers });
  }
  if (request.method === "HEAD") return new Response(null, { status: 200, headers });
  return new Response(entry.body, { status: 200, headers });
}
