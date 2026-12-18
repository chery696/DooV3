/**
 * Router HDD access (server-only).
 *
 * Two ways to reach the disk, both configured only by environment variables:
 *   HDD_LOCAL_DIR  a folder mounted on this machine (NAS share / USB disk)
 *   HDD_BASE_URL   an HTTP(S) endpoint of the router: WebDAV or a file server
 *
 * Playback never buffers a whole film in RAM: local files are streamed with a
 * Range-accurate ReadStream, remote files are proxied as a stream or — the
 * default — the browser is redirected to the router so the web host carries no
 * video bandwidth. No path, host, user or password reaches the browser.
 */
import { createReadStream, type Dirent } from "node:fs";
import { copyFile, lstat, mkdir, open, readdir, realpath, rename, stat, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { sanitizeHddKey, videoMimeFor } from "./source.ts";

export type HddSettings = {
  localDir: string;
  baseUrl: string;
  root: string;
  uploadDir: string;
  username: string;
  password: string;
  playbackMode: "redirect" | "proxy";
  timeoutMs: number;
};

function envValue(env: Record<string, string | undefined>, key: string): string {
  return (env[key] ?? "").trim();
}

/** Validate the operator-configured HDD endpoint (no SSRF via credentials/protocol). */
function safeHddBaseUrl(raw: string): string {
  if (!raw) return "";
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return "";
    if (parsed.username || parsed.password) return "";
    return parsed.toString().replace(/\/+$/, "");
  } catch {
    return "";
  }
}

export function hddSettings(env: Record<string, string | undefined> = process.env): HddSettings | null {
  const localDir = envValue(env, "HDD_LOCAL_DIR");
  const rawBaseUrl = envValue(env, "HDD_BASE_URL");
  const baseUrl = safeHddBaseUrl(rawBaseUrl);
  if (rawBaseUrl && !baseUrl) {
    console.error("[media] HDD_BASE_URL is invalid (needs http/https without credentials) — ignoring remote HDD");
  }
  if (!localDir && !baseUrl) return null;
  const mode = envValue(env, "HDD_PLAYBACK_MODE").toLowerCase() === "proxy" ? "proxy" : "redirect";
  const rawRoot = envValue(env, "HDD_ROOT").replace(/^\/+|\/+$/g, "");
  const root = rawRoot ? sanitizeHddKey(rawRoot) : "";
  const rawUploadDir = envValue(env, "HDD_UPLOAD_DIR") || "uploads";
  const uploadDir = sanitizeHddKey(rawUploadDir) || "uploads";
  const timeout = Number(envValue(env, "HDD_TIMEOUT_MS"));
  return {
    localDir,
    baseUrl,
    root,
    uploadDir,
    username: envValue(env, "HDD_USERNAME"),
    password: envValue(env, "HDD_PASSWORD"),
    playbackMode: mode,
    timeoutMs: Number.isFinite(timeout) && timeout >= 1000 ? Math.min(timeout, 120000) : 15000,
  };
}

/** Public facts about the media setup. No path, host, user or password. */
export function hddStatus(env: Record<string, string | undefined> = process.env) {
  const settings = hddSettings(env);
  return {
    configured: Boolean(settings),
    local: Boolean(settings?.localDir),
    remote: Boolean(settings?.baseUrl),
    playbackMode: settings?.playbackMode ?? "redirect",
    uploadTarget: (envValue(env, "UPLOAD_TARGET") || (settings ? "hdd" : "local")).toLowerCase(),
  };
}

/**
 * Production writes to tmpdir because a deployed filesystem is read-only; in
 * development the project folder keeps posters and share cards across restarts
 * instead of losing them to a tmp sweep.
 */
function defaultUploadRoot(env: Record<string, string | undefined>): string {
  const tmpRoot = path.join(tmpdir(), "chemstream-uploads", "media");
  if ((envValue(env, "NODE_ENV") || "").toLowerCase() === "production") return tmpRoot;
  try {
    return path.join(process.cwd(), ".data", "uploads", "media");
  } catch {
    return tmpRoot;
  }
}

/** Directories a stored key may resolve to, in priority order. */
export function mediaLocalRoots(env: Record<string, string | undefined> = process.env): string[] {
  const roots: string[] = [];
  const settings = hddSettings(env);
  if (settings?.localDir) roots.push(path.resolve(settings.localDir));
  const explicit = envValue(env, "UPLOAD_LOCAL_DIR");
  const uploadRoot = explicit ? path.resolve(explicit) : defaultUploadRoot(env);
  // The tmp folder stays readable so files written before the switch still
  // resolve; new writes land in the root returned last.
  const tmpRoot = path.join(tmpdir(), "chemstream-uploads", "media");
  if (!explicit && uploadRoot !== tmpRoot) roots.push(tmpRoot);
  roots.push(uploadRoot);
  return roots;
}

export function uploadLocalRoot(env: Record<string, string | undefined> = process.env): string {
  const roots = mediaLocalRoots(env);
  return roots[roots.length - 1] as string;
}

/** Resolve a key inside one root. Returns null for any traversal attempt. */
export function resolveInsideRoot(root: string, key: string): string | null {
  const safe = sanitizeHddKey(key);
  if (!safe) return null;
  const rootPath = path.resolve(root);
  const full = path.resolve(rootPath, safe);
  if (full !== rootPath && !full.startsWith(rootPath + path.sep)) return null;
  return full;
}

export function buildRemotePath(settings: HddSettings, key: string): string {
  const safe = sanitizeHddKey(key);
  if (!safe) return "";
  const segments = [settings.root, ...safe.split("/")]
    .filter(Boolean)
    .map((segment) => encodeURIComponent(segment));
  return segments.join("/");
}

export function remoteMediaUrl(settings: HddSettings, key: string): string {
  const relative = buildRemotePath(settings, key);
  return relative ? `${settings.baseUrl}/${relative}` : "";
}

function authHeader(settings: HddSettings): Record<string, string> {
  if (!settings.username) return {};
  const token = Buffer.from(`${settings.username}:${settings.password}`).toString("base64");
  return { authorization: `Basic ${token}` };
}

/** CORS policy for media. Same-origin needs no header; an allowlist opts in. */
export function mediaCorsHeaders(origin: string | null, env: Record<string, string | undefined> = process.env): Headers {
  const headers = new Headers();
  headers.set("accept-ranges", "bytes");
  headers.set("x-content-type-options", "nosniff");
  const allowed = (envValue(env, "MEDIA_CORS_ORIGINS") || "")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);
  const allowAny = allowed.includes("*");
  if (origin && (allowAny || allowed.includes(origin))) {
    headers.set("access-control-allow-origin", allowAny ? "*" : origin);
    headers.set("access-control-expose-headers", "Content-Length, Content-Range, Accept-Ranges, Content-Type");
    headers.set("vary", "Origin");
  }
  return headers;
}

export type RangeSelection = { start: number; end: number } | "invalid" | null;

/** Parse a single `bytes=start-end` range against the file size. */
export function selectRange(header: string | null, size: number): RangeSelection {
  if (!header) return null;
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!match) return "invalid";
  const [, rawStart, rawEnd] = match;
  if (size <= 0) return "invalid";
  let start: number;
  let end: number;
  if (!rawStart) {
    // Suffix range: the last N bytes.
    const suffix = Number(rawEnd);
    if (!Number.isFinite(suffix) || suffix <= 0) return "invalid";
    start = Math.max(0, size - suffix);
    end = size - 1;
  } else {
    start = Number(rawStart);
    end = rawEnd ? Number(rawEnd) : size - 1;
  }
  if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start >= size) return "invalid";
  return { start, end: Math.min(end, size - 1) };
}

export type OpenFile = {
  /** `null` for a HEAD request, where no file handle is opened. */
  stream: ReadableStream<Uint8Array> | null;
  size: number;
  start: number;
  end: number;
  /** 206 when a Range was applied, 200 for the whole file. */
  status: number;
  mime: string;
};

/**
 * Open a local media file with an accurate byte range. `null` = not found.
 * `head: true` reports the headers without opening a file handle.
 */
async function resolveInsideRootReal(root: string, key: string): Promise<string | null> {
  const full = resolveInsideRoot(root, key);
  if (!full) return null;
  try {
    const realRoot = await realpath(path.resolve(root));
    const realFull = await realpath(full);
    if (realFull === realRoot || !realFull.startsWith(realRoot + path.sep)) return null;
    return realFull;
  } catch {
    return null;
  }
}

/**
 * Open a local media file with an accurate byte range. `null` = not found.
 * Every path is resolved with `realpath` and must stay inside its configured
 * root, so a symlink inside the media folder cannot point outside it. The file
 * is opened before the response starts, so permission errors are caught early
 * instead of crashing mid-stream. `head: true` reports headers only.
 */
export async function openLocalMedia(
  key: string,
  rangeHeader: string | null,
  options?: { head?: boolean },
): Promise<OpenFile | null> {
  for (const root of mediaLocalRoots()) {
    const realFull = await resolveInsideRootReal(root, key);
    if (!realFull) continue;
    let handle: Awaited<ReturnType<typeof open>> | null = null;
    try {
      handle = await open(realFull, "r");
      const info = await handle.stat();
      if (!info.isFile()) {
        await handle.close().catch(() => undefined);
        continue;
      }
      const selection = selectRange(rangeHeader, info.size);
      if (selection === "invalid") {
        await handle.close().catch(() => undefined);
        throw Object.assign(new Error("range"), { code: "RANGE" });
      }
      const start = selection?.start ?? 0;
      const end = selection?.end ?? Math.max(0, info.size - 1);
      if (options?.head) {
        await handle.close().catch(() => undefined);
        return {
          stream: null,
          size: info.size,
          start,
          end,
          status: selection ? 206 : 200,
          mime: videoMimeFor(key) || "application/octet-stream",
        };
      }
      const nodeStream = handle.createReadStream({
        start: selection ? start : undefined,
        end: selection ? end : undefined,
        autoClose: true,
      });
      const stream = Readable.toWeb(nodeStream) as unknown as ReadableStream<Uint8Array>;
      return {
        stream,
        size: info.size,
        start,
        end,
        status: selection ? 206 : 200,
        mime: videoMimeFor(key) || "application/octet-stream",
      };
    } catch (err) {
      if (handle) await handle.close().catch(() => undefined);
      if ((err as { code?: string })?.code === "RANGE") throw err;
      continue;
    }
  }
  return null;
}

/** Proxy one range request to the router endpoint and stream the reply back. */
export async function proxyRemoteMedia(
  key: string,
  rangeHeader: string | null,
  origin: string | null,
): Promise<Response | null> {
  const settings = hddSettings();
  if (!settings?.baseUrl) return null;
  const url = remoteMediaUrl(settings, key);
  if (!url) return null;
  try {
    // The URL is always built from the validated operator base URL + encoded
    // key. Redirects are NOT followed automatically, so a compromised upstream
    // cannot bounce this proxy to an internal/metadata host.
    const target = new URL(url);
    const base = new URL(settings.baseUrl);
    if (target.origin !== base.origin) return null;
  } catch {
    return null;
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), settings.timeoutMs);
  let upstream: Response;
  try {
    upstream = await fetch(url, {
      method: "GET",
      headers: {
        ...authHeader(settings),
        ...(rangeHeader ? { range: rangeHeader } : {}),
        accept: "application/octet-stream,video/*;q=0.9,*/*;q=0.5",
      },
      signal: controller.signal,
      redirect: "manual",
    });
  } catch {
    clearTimeout(timer);
    return null;
  }
  clearTimeout(timer);
  if (upstream.status !== 200 && upstream.status !== 206 && upstream.status !== 416) {
    await upstream.body?.cancel().catch(() => undefined);
    return null;
  }
  const headers = mediaCorsHeaders(origin);
  for (const keyName of ["content-type", "content-length", "content-range", "last-modified", "etag"]) {
    const value = upstream.headers.get(keyName);
    if (value) headers.set(keyName, value);
  }
  if (!upstream.body || upstream.status === 416) {
    return new Response(null, { status: upstream.status, headers });
  }
  // Idle timeout: reset before each chunk read; if the upstream stalls while a
  // chunk is pending, abort it instead of holding the connection forever.
  const reader = upstream.body.getReader();
  const stream = new ReadableStream<Uint8Array>({
    async pull(ctrl) {
      const idle = setTimeout(() => controller.abort(), settings.timeoutMs);
      try {
        const { done, value } = await reader.read();
        clearTimeout(idle);
        if (done) {
          ctrl.close();
          return;
        }
        if (value) ctrl.enqueue(value);
      } catch (err) {
        clearTimeout(idle);
        ctrl.error(err);
      }
    },
    cancel(reason) {
      controller.abort();
      return reader.cancel(reason).catch(() => undefined);
    },
  });
  return new Response(stream, { status: upstream.status, headers });
}

/** Redirect the browser to the router URL so the web host carries no video. */
export function buildRedirect(key: string): string {
  const settings = hddSettings();
  if (!settings?.baseUrl) return "";
  const url = remoteMediaUrl(settings, key);
  if (!url) return "";
  const token = envValue(process.env, "HDD_PUBLIC_TOKEN");
  if (!token) return url;
  const target = new URL(url);
  target.searchParams.set("token", token);
  return target.toString();
}

function parseHrefs(xml: string): string[] {
  const out: string[] = [];
  const re = /<[^>]*href[^>]*>([^<]+)</gi;
  let match: RegExpExecArray | null;
  while ((match = re.exec(xml))) {
    const raw = match[1]
      .replace(/&amp;/g, "&")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'");
    out.push(raw);
  }
  return out;
}

export type HddVideo = { key: string; bytes: number; mime: string };

const PROPFIND_BODY = `<?xml version="1.0" encoding="utf-8"?>
<d:propfind xmlns:d="DAV:"><d:prop><d:resourcetype/><d:getcontentlength/></d:prop></d:propfind>`;

/** List video files under the configured HDD folder. Bounded and depth-limited. */
export async function listHddVideos(options?: { limit?: number }): Promise<HddVideo[]> {
  const limit = Math.min(Math.max(options?.limit ?? 800, 1), 5000);
  const settings = hddSettings();
  if (!settings) return [];
  const found: HddVideo[] = [];

  if (settings.localDir) {
    const root = path.resolve(settings.localDir);
    const walk = async (dir: string, depth: number): Promise<void> => {
      if (found.length >= limit || depth > 4) return;
      let entries: Dirent<string>[];
      try {
        entries = await readdir(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const entry of entries) {
        if (found.length >= limit) return;
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          if (!entry.name.startsWith(".")) await walk(full, depth + 1);
          continue;
        }
        if (!entry.isFile() || entry.name.startsWith(".")) continue;
        const mime = videoMimeFor(entry.name);
        if (!mime) continue;
        const relative = path.relative(root, full).split(path.sep).join("/");
        const key = sanitizeHddKey(relative);
        if (!key) continue;
        const info = await stat(full).catch(() => null);
        found.push({ key, bytes: info?.size ?? 0, mime });
      }
    };
    await walk(root, 0);
    return found;
  }

  if (!settings.baseUrl) return [];
  const baseObj = new URL(settings.baseUrl);
  const baseOrigin = baseObj.origin;
  const basePath = baseObj.pathname.replace(/\/+$/, "");
  const allowedUrl = (candidate: string): boolean => {
    try {
      const parsed = new URL(candidate);
      if (parsed.origin !== baseOrigin) return false;
      if (!basePath) return true;
      return parsed.pathname === basePath || parsed.pathname.startsWith(`${basePath}/`);
    } catch {
      return false;
    }
  };
  // WebDAV: PROPFIND one folder at a time, breadth first.
  const startUrl = settings.root
    ? `${settings.baseUrl}/${settings.root
        .split("/")
        .map((segment) => encodeURIComponent(segment))
        .join("/")}`
    : settings.baseUrl;
  const queue: string[] = [startUrl.replace(/\/+$/, "")];
  const seen = new Set<string>();
  while (queue.length && found.length < limit) {
    const url = queue.shift() as string;
    if (seen.has(url) || seen.size > 200 || !allowedUrl(url)) continue;
    seen.add(url);
    let xml = "";
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), settings.timeoutMs);
      try {
        const res = await fetch(url, {
          method: "PROPFIND",
          headers: { ...authHeader(settings), depth: "1", "content-type": "application/xml" },
          body: PROPFIND_BODY,
          signal: controller.signal,
          redirect: "manual",
        });
        if (!res.ok) continue;
        const declared = Number(res.headers.get("content-length") ?? "0");
        if (Number.isFinite(declared) && declared > 5_000_000) continue;
        xml = await res.text();
        if (xml.length > 5_000_000) continue;
      } finally {
        clearTimeout(timer);
      }
    } catch {
      continue;
    }
    const rootPath = new URL(url).pathname.replace(/\/+$/, "");
    for (const href of parseHrefs(xml)) {
      let relative = "";
      if (/^https?:\/\//i.test(href)) {
        try {
          const parsed = new URL(href);
          if (parsed.origin !== baseOrigin) continue;
          relative = parsed.pathname;
        } catch {
          continue;
        }
      } else {
        relative = href.split(/[?#]/)[0] ?? href;
      }
      const withoutRoot = relative.replace(rootPath, "").replace(/^\/+/, "");
      if (!withoutRoot) continue;
      if (href.endsWith("/")) {
        try {
          const nextUrl = new URL(`${url.replace(/\/+$/, "")}/${withoutRoot.replace(/^\/+/, "")}`).toString();
          if (allowedUrl(nextUrl) && !nextUrl.includes("..")) queue.push(nextUrl.replace(/\/+$/, ""));
        } catch {
          /* ignore malformed href */
        }
        continue;
      }
      const name = withoutRoot.split("/").pop() ?? "";
      const mime = videoMimeFor(name);
      if (!mime) continue;
      const key = sanitizeHddKey(withoutRoot);
      if (!key) continue;
      found.push({ key, bytes: 0, mime });
      if (found.length >= limit) break;
    }
  }
  return found;
}

/**
 * Copy a finished upload to the HDD and return the stored key.
 * Local target: move/copy into UPLOAD_LOCAL_DIR. Remote target: WebDAV PUT,
 * streamed from disk so a multi-GB film never sits in memory.
 */
export async function persistUpload(
  tempPath: string,
  filename: string,
  options?: { kind?: "video" | "poster" },
): Promise<{ key: string; target: "local" | "hdd" }> {
  const settings = hddSettings();
  const ext = (filename.toLowerCase().match(/\.([a-z0-9]{2,5})$/)?.[1] ?? "bin").replace(/[^a-z0-9]/g, "");
  const kind = options?.kind ?? "video";
  const folder = kind === "poster" ? "posters" : settings?.uploadDir || "uploads";
  const base = `${folder}/${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}.${ext}`;

  if (settings?.baseUrl && !settings.localDir) {
    const key = sanitizeHddKey(base);
    if (!key) throw new Error("bad key");
    const url = remoteMediaUrl(settings, key);
    const info = await stat(tempPath);
    try {
      const target = new URL(url);
      const base = new URL(settings.baseUrl);
      if (target.origin !== base.origin) throw new Error("hdd origin mismatch");
    } catch {
      throw new Error("invalid hdd endpoint");
    }
    const body = Readable.toWeb(createReadStream(tempPath)) as unknown as ReadableStream<Uint8Array>;
    const res = await fetch(url, {
      method: "PUT",
      headers: {
        ...authHeader(settings),
        "content-type": "application/octet-stream",
        "content-length": String(info.size),
      },
      body,
      // Node's fetch needs this for a streamed request body.
      duplex: "half",
      // Never follow an upstream redirect with a file upload body.
      redirect: "manual",
    } as RequestInit & { duplex: "half" });
    if (!res.ok) throw new Error(`hdd upload failed (${res.status})`);
    return { key, target: "hdd" };
  }

  const root = settings?.localDir ? path.resolve(settings.localDir) : uploadLocalRoot();
  const key = sanitizeHddKey(base);
  const destination = resolveInsideRoot(root, key);
  if (!key || !destination) throw new Error("bad key");
  const parent = path.dirname(destination);
  await mkdir(parent, { recursive: true });
  // Resolve real paths before writing so a symlinked upload folder cannot send
  // an uploaded file outside the configured HDD/local root.
  try {
    const realRoot = await realpath(root);
    const realParent = await realpath(parent);
    if (realParent !== realRoot && !realParent.startsWith(realRoot + path.sep)) {
      throw new Error("upload destination escapes root");
    }
    const existing = await lstat(destination).catch(() => null);
    if (existing?.isSymbolicLink()) throw new Error("upload destination is a symlink");
  } catch (err) {
    throw err instanceof Error ? err : new Error("invalid upload destination");
  }
  try {
    await rename(tempPath, destination);
  } catch {
    await copyFile(tempPath, destination);
    await unlink(tempPath).catch(() => undefined);
  }
  return { key, target: settings?.localDir ? "hdd" : "local" };
}
