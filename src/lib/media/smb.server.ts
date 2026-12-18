/**
 * SMB2 client for the router HDD (server-only).
 *
 * - Termux cannot mount CIFS, so files are read through @marsaud/smb2 streams.
 * - One connection is reused per process config, bounded by a read queue
 *   (SMB_MAX_CONCURRENT_READS, default 8) and a short timeout (5s default).
 * - Failures invalidate the connection, then reconnect in the background with
 *   5s → 15s → 30s → 60s backoff. Credentials are never logged.
 */
import { Readable } from "node:stream";
import SMB2 from "@marsaud/smb2";
import type { Sql } from "../db";
import { MediaError } from "./errors.ts";
import {
  buildSmbListing,
  normalizeSmbPath,
  smbNativePath,
  type SmbDirEntry,
} from "./smb-policy.ts";
import { resolveSmbConfig, type SmbConfig, type SmbPublicSettings } from "./smb-settings.server.ts";

type RawEntry = { name: string; size?: number; modifiedAt?: string | null; isDirectory?: boolean };
type LibEntry = {
  name?: string;
  size?: number;
  mtime?: Date | string;
  isDirectory?: boolean | (() => boolean);
};

/** Minimal SMB client shape used by the stream layer (injectable for tests). */
export type SmbClientLike = {
  readdir(path: string, options?: { stats?: boolean }): Promise<unknown> | unknown;
  stat(path: string): Promise<unknown> | unknown;
  createReadStream(
    path: string,
    options?: { start?: number; end?: number; autoClose?: boolean },
  ): Promise<Readable> | Readable;
  disconnect(): void;
};

export type SmbClientFactory = (config: SmbConfig) => SmbClientLike;

type Conn = { key: string; client: SmbClientLike; createdAt: number };

type SmbGlobal = {
  conn: Conn | null;
  factory: SmbClientFactory | null;
  waiters: (() => void)[];
  active: number;
  reconnectTimer: ReturnType<typeof setTimeout> | null;
  reconnectAttempt: number;
  lastErrorLoggedAt: number;
  statCache: Map<string, { size: number; mtimeMs: number; expiresAt: number }>;
};
const g = globalThis as typeof globalThis & { __chemSmb?: SmbGlobal };
const state: SmbGlobal =
  g.__chemSmb ??
  (g.__chemSmb = {
    conn: null,
    factory: null,
    waiters: [],
    active: 0,
    reconnectTimer: null,
    reconnectAttempt: 0,
    lastErrorLoggedAt: 0,
    statCache: new Map(),
  });

const MAX_READS = (() => {
  const n = Math.floor(Number(process.env.SMB_MAX_CONCURRENT_READS ?? 8));
  return Number.isFinite(n) && n >= 1 ? Math.min(n, 32) : 8;
})();
const STAT_TTL_MS = 30_000;
const BACKOFF_MS = [5000, 15000, 30000, 60000];

function connectionKey(config: SmbConfig): string {
  return `${config.host}:${config.port}/${config.share}/${config.domain}/${config.username}`;
}

function log(tag: string, message: string): void {
  // Never include passwords or full credentials.
  console.warn(`[SMB] ${tag}: ${message}`);
}

function offlineMessage(config: SmbConfig | null): string {
  const host = config?.host ? ` ${config.host}` : "";
  return `เชื่อมต่อ HDD${host} ไม่ได้ — ตรวจว่า HDD เสียบเราเตอร์และ share เปิดอยู่`;
}

export function invalidateSmbConnection(reason = "reset"): void {
  const conn = state.conn;
  state.conn = null;
  if (conn) {
    try {
      conn.client.disconnect();
    } catch {
      /* ignore socket close errors */
    }
  }
  log("conn", `connection cleared (${reason})`);
}

/** Inject a fake SMB client factory (tests/dev QA only). Pass null to restore. */
export function setSmbClientFactoryForTests(factory: SmbClientFactory | null): void {
  state.factory = factory;
}

export function resetSmbStateForTests(): void {
  if (state.reconnectTimer) clearTimeout(state.reconnectTimer);
  state.reconnectTimer = null;
  state.reconnectAttempt = 0;
  state.factory = null;
  state.active = 0;
  state.waiters = [];
  state.statCache.clear();
  if (state.conn) {
    try {
      state.conn.client.disconnect();
    } catch {
      /* ignore */
    }
  }
  state.conn = null;
}

async function acquireReadSlot(): Promise<() => void> {
  if (state.active >= MAX_READS) {
    await new Promise<void>((resolve) => state.waiters.push(resolve));
  }
  state.active += 1;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    state.active = Math.max(0, state.active - 1);
    const next = state.waiters.shift();
    if (next) next();
  };
}

async function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new MediaError(504, "smb-timeout", `HDD ไม่ตอบสนอง (${label})`)), ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function getClient(config: SmbConfig): SmbClientLike {
  const key = connectionKey(config);
  if (state.conn && state.conn.key === key) return state.conn.client;
  if (state.conn) invalidateSmbConnection("settings changed");
  const client: SmbClientLike = state.factory
    ? state.factory(config)
    : new SMB2({
        share: `\\\\${config.host}\\${config.share}`,
        domain: config.domain || "",
        username: config.username || "",
        password: config.password || "",
        port: config.port,
        autoCloseTimeout: 0,
      });
  state.conn = { key, client, createdAt: Date.now() };
  return client;
}

function scheduleReconnect(config: SmbConfig): void {
  if (state.reconnectTimer) return;
  const delay = BACKOFF_MS[Math.min(state.reconnectAttempt, BACKOFF_MS.length - 1)] ?? 60000;
  const attempt = state.reconnectAttempt + 1;
  state.reconnectAttempt = attempt;
  const timer = setTimeout(async () => {
    state.reconnectTimer = null;
    try {
      const client = getClient(config);
      await withTimeout(Promise.resolve(client.readdir("", { stats: true })), Math.min(config.timeoutMs, 5000), "reconnect");
      state.reconnectAttempt = 0;
      log("reconnect", `connected after attempt ${attempt}`);
    } catch {
      const now = Date.now();
      if (now - state.lastErrorLoggedAt > 30000) {
        state.lastErrorLoggedAt = now;
        log("reconnect", `attempt ${attempt} failed; retrying with backoff`);
      }
      invalidateSmbConnection("reconnect failed");
      state.conn = null;
      scheduleReconnect(config);
    }
  }, delay);
  timer.unref?.();
  state.reconnectTimer = timer;
  log("reconnect", `will retry in ${Math.round(delay / 1000)}s (attempt ${attempt})`);
}

function handleFailure(config: SmbConfig, error: unknown, label: string): MediaError {
  if (error instanceof MediaError) return error;
  const code = (error as { code?: string } | null)?.code ?? "";
  const message = error instanceof Error ? error.message : String(error ?? "");
  const now = Date.now();
  if (now - state.lastErrorLoggedAt > 10000) {
    state.lastErrorLoggedAt = now;
    log("error", `${label} failed (${code || "ERR"}): ${message.slice(0, 160)}`);
  }
  invalidateSmbConnection(label);
  scheduleReconnect(config);
  if (/STATUS_OBJECT_NAME_NOT_FOUND|STATUS_OBJECT_PATH_NOT_FOUND|STATUS_NO_SUCH_FILE/i.test(code || message)) {
    return new MediaError(404, "smb-not-found", "ไม่พบไฟล์หรือโฟลเดอร์นี้บน HDD");
  }
  if (/STATUS_LOGON_FAILURE|STATUS_ACCESS_DENIED/i.test(code || message)) {
    return new MediaError(503, "smb-auth", "เข้า HDD ไม่ได้ — ตรวจชื่อผู้ใช้หรือรหัสผ่าน SMB");
  }
  return new MediaError(503, "smb-offline", offlineMessage(config));
}

/** Load encrypted/env SMB settings and connection state summary. */
export async function smbStatus(sql: Sql): Promise<SmbPublicSettings> {
  const { settings } = await resolveSmbConfig(sql);
  return settings;
}

/** Load full config or throw a clean 503. */
export async function requireSmbConfig(sql: Sql): Promise<SmbConfig> {
  const { config } = await resolveSmbConfig(sql);
  if (!config) {
    throw new MediaError(503, "smb-config", "ยังไม่ได้ตั้งค่าการเชื่อมต่อ HDD (SMB) — ตั้งที่หน้าแอดมินก่อน");
  }
  return config;
}

/** Validate that a share-relative path is inside the configured root. */
export function ensureInsideSmbRoot(config: SmbConfig, rawPath: unknown): string {
  const safe = normalizeSmbPath(rawPath);
  if (safe === null) throw new MediaError(400, "smb-path", "พาธบน HDD ไม่ถูกต้อง");
  if (!config.root) return safe;
  if (safe === config.root) return safe;
  if (!safe.startsWith(config.root + "/")) throw new MediaError(400, "smb-path", "พาธอยู่นอกโฟลเดอร์ที่อนุญาตบน HDD");
  return safe;
}

/** Test connection + list top-level folders/files under the configured root. */
export async function testSmbConnection(sql: Sql): Promise<{
  ok: true;
  entries: SmbDirEntry[];
  root: string;
  latencyMs: number;
}> {
  const config = await requireSmbConfig(sql);
  const started = Date.now();
  const release = await acquireReadSlot();
  try {
    const client = getClient(config);
    const native = smbNativePath(config.root);
    let raw: LibEntry[];
    try {
      raw = (await withTimeout(Promise.resolve(client.readdir(native, { stats: true })), config.timeoutMs, "test")) as unknown as LibEntry[];
    } catch (error) {
      if (native === "" && !(error instanceof MediaError)) {
        raw = (await withTimeout(Promise.resolve(client.readdir("\\", { stats: true })), config.timeoutMs, "test")) as unknown as LibEntry[];
      } else {
        throw error;
      }
    }
    state.reconnectAttempt = 0;
    const mapped: RawEntry[] = raw.map((item) => ({
      name: item.name ?? "",
      size: Number(item.size ?? 0),
      modifiedAt: item.mtime ? new Date(item.mtime).toISOString() : null,
      isDirectory: typeof item.isDirectory === "function" ? item.isDirectory() : Boolean(item.isDirectory),
    }));
    const listing = buildSmbListing(config.root, mapped, { showAll: true, limit: 200 });
    return { ok: true, entries: listing.entries, root: config.root, latencyMs: Date.now() - started };
  } catch (error) {
    throw handleFailure(config, error, "test");
  } finally {
    release();
  }
}

export async function listSmbDirectory(
  sql: Sql,
  dir: string,
  options?: { showAll?: boolean; query?: string },
): Promise<{
  dir: string;
  parent: string | null;
  root: string;
  entries: SmbDirEntry[];
  subtitlesByVideo: Record<string, string[]>;
  truncated: boolean;
}> {
  const config = await requireSmbConfig(sql);
  const target = dir === "" ? config.root : ensureInsideSmbRoot(config, dir);
  const release = await acquireReadSlot();
  try {
    const client = getClient(config);
    const raw = await withTimeout(
      Promise.resolve(client.readdir(smbNativePath(target), { stats: true })),
      config.timeoutMs,
      "list",
    );
    const mapped: RawEntry[] = (raw as unknown as LibEntry[]).map((item) => ({
      name: item.name ?? "",
      size: Number(item.size ?? 0),
      modifiedAt: item.mtime ? new Date(item.mtime).toISOString() : null,
      isDirectory: typeof item.isDirectory === "function" ? item.isDirectory() : Boolean(item.isDirectory),
    }));
    state.reconnectAttempt = 0;
    const listing = buildSmbListing(target, mapped, {
      showAll: Boolean(options?.showAll),
      query: String(options?.query ?? ""),
    });
    const parent =
      target && target !== config.root
        ? target.split("/").slice(0, -1).join("/")
        : target && target === config.root
          ? config.root
          : null;
    return {
      dir: target,
      parent: target === config.root ? null : parent,
      root: config.root,
      entries: listing.entries,
      subtitlesByVideo: listing.subtitlesByVideo,
      truncated: listing.truncated,
    };
  } catch (error) {
    throw handleFailure(config, error, "list");
  } finally {
    release();
  }
}

export type SmbFileStat = { size: number; modifiedAt: string | null; mime: string };

export function smbStatCacheKey(config: SmbConfig, relPath: string): string {
  return `${connectionKey(config)}::${relPath}`;
}

export function clearSmbStatCache(relPath?: string): void {
  if (!relPath) state.statCache.clear();
  else for (const key of state.statCache.keys()) if (key.endsWith(`::${relPath}`)) state.statCache.delete(key);
}

/** stat a media source file. Small TTL cache cuts repeated SMB round-trips. */
export async function statSmbFile(
  sql: Sql,
  relPath: string,
  options?: { mime?: string },
): Promise<SmbFileStat> {
  const config = await requireSmbConfig(sql);
  const safe = ensureInsideSmbRoot(config, relPath);
  if (!safe) throw new MediaError(404, "smb-not-found", "ไม่พบไฟล์นี้บน HDD");
  const cacheKey = smbStatCacheKey(config, safe);
  const cached = state.statCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return { size: cached.size, modifiedAt: new Date(cached.mtimeMs).toISOString(), mime: options?.mime ?? "" };
  }
  const release = await acquireReadSlot();
  try {
    const client = getClient(config);
    const stats = (await withTimeout(Promise.resolve(client.stat(smbNativePath(safe))), config.timeoutMs, "stat")) as unknown as LibEntry & {
      isDirectory(): boolean;
    };
    if (stats.isDirectory()) throw new MediaError(400, "smb-not-file", "พาธนี้เป็นโฟลเดอร์ ไม่ใช่ไฟล์วิดีโอ");
    const size = Number(stats.size ?? 0);
    const mtime = stats.mtime ? new Date(stats.mtime).getTime() : Date.now();
    state.statCache.set(cacheKey, { size, mtimeMs: mtime, expiresAt: Date.now() + STAT_TTL_MS });
    state.reconnectAttempt = 0;
    return { size, modifiedAt: new Date(mtime).toISOString(), mime: options?.mime ?? "" };
  } catch (error) {
    if (error instanceof MediaError) throw error;
    throw handleFailure(config, error, "stat");
  } finally {
    release();
  }
}

export type SmbReadStream = {
  node: Readable;
  size: number;
  release: () => void;
};

/**
 * Open an SMB read stream for [start, end] (inclusive). The SMB read slot is
 * held until the stream closes, errors or is destroyed.
 */
export async function openSmbReadStream(sql: Sql, relPath: string, start: number, end: number): Promise<SmbReadStream> {
  const config = await requireSmbConfig(sql);
  const safe = ensureInsideSmbRoot(config, relPath);
  if (!safe) throw new MediaError(404, "smb-not-found", "ไม่พบไฟล์นี้บน HDD");
  const release = await acquireReadSlot();
  try {
    const client = getClient(config);
    const node = await withTimeout(
      Promise.resolve(client.createReadStream(smbNativePath(safe), { start, end, autoClose: true })),
      config.timeoutMs,
      "open",
    );
    let released = false;
    const done = () => {
      if (released) return;
      released = true;
      release();
    };
    node.once("close", done);
    node.once("end", done);
    node.once("error", () => {
      invalidateSmbConnection("stream error");
      if (config) scheduleReconnect(config);
      done();
    });
    state.reconnectAttempt = 0;
    const size = Number((node as unknown as { fileSize?: number }).fileSize ?? 0);
    return { node, size, release: done };
  } catch (error) {
    release();
    throw handleFailure(config, error, "open");
  }
}

/** Read a small text file (subtitle) over SMB with a hard byte cap. */
export async function readSmbTextFile(sql: Sql, relPath: string, maxBytes = 2 * 1024 * 1024): Promise<string> {
  const config = await requireSmbConfig(sql);
  const safe = ensureInsideSmbRoot(config, relPath);
  if (!safe) throw new MediaError(404, "smb-not-found", "ไม่พบไฟล์ซับบน HDD");
  const release = await acquireReadSlot();
  try {
    const client = getClient(config);
    const stream = await withTimeout(
      Promise.resolve(client.createReadStream(smbNativePath(safe), { start: 0, end: maxBytes - 1, autoClose: true })),
      config.timeoutMs,
      "subtitle",
    );
    const chunks: Buffer[] = [];
    let total = 0;
    await withTimeout(
      new Promise<void>((resolve, reject) => {
        stream.on("data", (chunk: Buffer | string) => {
          const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
          total += buf.length;
          if (total > maxBytes) {
            stream.destroy();
            reject(new MediaError(413, "subtitle-size", "ไฟล์ซับใหญ่เกิน 2 MB"));
            return;
          }
          chunks.push(buf);
        });
        stream.on("end", () => resolve());
        stream.on("error", (err) => reject(err));
      }),
      config.timeoutMs,
      "subtitle-read",
    );
    state.reconnectAttempt = 0;
    return Buffer.concat(chunks).toString("utf8");
  } catch (error) {
    if (error instanceof MediaError) throw error;
    throw handleFailure(config, error, "subtitle");
  } finally {
    release();
  }
}

/** List all videos recursively (bounded) for an admin "scan HDD" action. */
export async function listSmbVideos(
  sql: Sql,
  options?: { limit?: number; depth?: number },
): Promise<{ path: string; size: number; modifiedAt: string | null }[]> {
  const config = await requireSmbConfig(sql);
  const limit = Math.min(Math.max(options?.limit ?? 800, 1), 2000);
  const maxDepth = Math.min(Math.max(options?.depth ?? 6, 1), 10);
  const out: { path: string; size: number; modifiedAt: string | null }[] = [];
  const queue: { dir: string; depth: number }[] = [{ dir: config.root, depth: 0 }];
  const seen = new Set<string>();
  while (queue.length && out.length < limit) {
    const { dir, depth } = queue.shift() as { dir: string; depth: number };
    if (seen.has(dir) || depth > maxDepth) continue;
    seen.add(dir);
    const listing = await listSmbDirectory(sql, dir, { showAll: true });
    for (const entry of listing.entries) {
      if (entry.kind === "dir" && depth < maxDepth) queue.push({ dir: entry.path, depth: depth + 1 });
      else if (entry.kind === "video") {
        out.push({ path: entry.path, size: entry.size, modifiedAt: entry.modifiedAt });
        if (out.length >= limit) break;
      }
    }
  }
  return out;
}

/** Stat a list of paths sequentially (used by attach flow). */
export async function statSmbPathsSequential(
  sql: Sql,
  paths: string[],
): Promise<Map<string, { size: number; modifiedAt: string | null }>> {
  const out = new Map<string, { size: number; modifiedAt: string | null }>();
  for (const rel of paths) {
    const stat = await statSmbFile(sql, rel);
    out.set(rel, { size: stat.size, modifiedAt: stat.modifiedAt });
  }
  return out;
}
