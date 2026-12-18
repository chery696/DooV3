import { pendingMigrations } from "../../scripts/migration-plan.mjs";
import { canAutoResetDataDir } from "./db-reset-policy";

/** Which database backend is active. */
export type DbSource = "neon" | "pglite";

// An empty/whitespace DATABASE_URL (an easy misconfig in deploy UIs) must mean
// "unset" — otherwise production would silently run on the PGLite fallback.
// A placeholder value (such as the `host`/`user`/`password`/`dbname` example
// shipped in `.env.example`) or an unparseable string is also treated as
// "unset", so a copied example never makes the app try to resolve the host
// name `host` (`getaddrinfo ENOTFOUND host`).
function isPlaceholderDatabaseUrl(value: string): boolean {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return true;
  }
  const host = url.hostname.toLowerCase();
  const user = safeDecode(url.username).toLowerCase();
  const password = safeDecode(url.password);
  const db = url.pathname.replace(/^\/+/, "").split("/")[0].toLowerCase();
  if (!host) return true;
  if (host === "host") return true;
  if (
    user === "user" &&
    password === "password" &&
    (db === "" || db === "dbname" || db === "db")
  ) {
    return true;
  }
  return false;
}

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

const rawDatabaseUrl =
  typeof process !== "undefined" ? process.env.DATABASE_URL : undefined;
const trimmedDatabaseUrl = rawDatabaseUrl?.trim();
export const databaseUrl =
  trimmedDatabaseUrl && !isPlaceholderDatabaseUrl(trimmedDatabaseUrl)
    ? trimmedDatabaseUrl
    : undefined;

/**
 * Active backend: real **Neon** when `DATABASE_URL` is set (deployed / configured
 * sandbox), otherwise a local embedded **PGLite** (Postgres compiled to WASM) so
 * the app has a working database even with nothing configured — the live preview
 * included. Swap in Neon later by just setting `DATABASE_URL`; no code changes.
 */
export let dbSource: DbSource = databaseUrl ? "neon" : "pglite";

/**
 * Minimal shared SQL surface, satisfied by both Neon and PGLite. Both the
 * tagged-template and `.query()` forms resolve to an array of row objects:
 *
 *   const sql = await getSql();
 *   const rows = await sql`select * from todos where id = ${id}`; // parameterized
 *   const rows2 = await sql.query("select * from todos where id = $1", [id]);
 */
export interface Sql {
  <T = Record<string, unknown>>(
    strings: TemplateStringsArray,
    ...values: unknown[]
  ): Promise<T[]>;
  query<T = Record<string, unknown>>(
    text: string,
    params?: unknown[],
  ): Promise<T[]>;
  /**
   * Run `fn` inside a real transaction on ONE connection. Required whenever a
   * user action changes more than one row (points + ledger + unlock): a pooled
   * `query()` call may land on a different connection, so BEGIN must be bound to
   * the same client as the work.
   */
  transaction<T>(fn: (tx: Sql) => Promise<T>): Promise<T>;
}

/**
 * Init state lives on globalThis as promises: dev HMR creates new instances of
 * this module, and two instances racing module-level state would open a second
 * pool or run two concurrent PGLite migration passes (whose duplicate
 * `_migrations` insert rejects — and would get memoized, poisoning every later
 * `getSql()`). A failed init clears its slot so the next call retries.
 */
const globalRef = globalThis as typeof globalThis & {
  __pgSqlPromise__?: Promise<Sql>;
  __pgliteInstance__?: Promise<import("@electric-sql/pglite").PGlite>;
  __pgliteMigrateChain__?: Promise<void>;
};

/**
 * Result-type parity: Postgres sends every value as text plus a type OID — the
 * JS value is the DRIVER's parsing choice, and pg and PGLite disagree (pg:
 * int8 -> string, date -> local-midnight Date; PGLite: int8 -> BigInt, which
 * JSON.stringify rejects, date -> UTC Date). Normalize both so preview and
 * production return identical, JSON-safe shapes:
 *   int8/bigint (incl. count(*)) -> number (past 2^53 loses precision — cast
 *                                   `::text` if you ever need huge integers)
 *   date                         -> 'YYYY-MM-DD' string
 *   interval                     -> Postgres interval text
 * numeric already comes back as a string on both (arbitrary precision).
 */
const OID_INT8 = 20;
const OID_DATE = 1082;
const OID_INTERVAL = 1186;
const identity = (v: string) => v;

type Run = <T>(text: string, params: unknown[]) => Promise<T[]>;

/** Wrap a query runner in the tagged-template + `.query()` + `.transaction()` surface. */
function toSql(run: Run, transaction?: Sql["transaction"]): Sql {
  const sql = (async <T = Record<string, unknown>>(
    strings: TemplateStringsArray,
    ...values: unknown[]
  ): Promise<T[]> => {
    // Rebuild with $1, $2, … placeholders so values stay parameterized.
    let text = strings[0];
    for (let i = 0; i < values.length; i += 1) text += `$${i + 1}${strings[i + 1]}`;
    return run<T>(text, values);
  }) as unknown as Sql;
  sql.query = <T = Record<string, unknown>>(text: string, params: unknown[] = []) =>
    run<T>(text, params);
  sql.transaction =
    transaction ??
    (async <T>(fn: (tx: Sql) => Promise<T>): Promise<T> => {
      await run("begin", []);
      try {
        const out = await fn(sql);
        await run("commit", []);
        return out;
      } catch (err) {
        await run("rollback", []).catch(() => undefined);
        throw err;
      }
    });
  return sql;
}

function createNeonSql(): Promise<Sql> {
  globalRef.__pgSqlPromise__ ??= (async () => {
    // Regular Postgres driver: node-postgres (`pg`) — works directly with Neon's
    // pooled endpoint. One pool per process; warm serverless instances reuse it.
    const { Pool, types } = await import("pg");
    types.setTypeParser(OID_INT8, Number);
    types.setTypeParser(OID_DATE, identity);
    types.setTypeParser(OID_INTERVAL, identity);
    // A wrong or dead host must fail the request, not hang it forever: pg waits
    // without a limit by default, and the page would never answer. Pooled
    // connections are bounded and idle clients are recycled.
    const numEnv = (key: string, fallback: number, min: number, max: number) => {
      const n = Number((process.env[key] ?? "").trim() || fallback);
      if (!Number.isFinite(n)) return fallback;
      return Math.min(Math.max(Math.floor(n), min), max);
    };
    const pool = new Pool({
      connectionString: databaseUrl,
      connectionTimeoutMillis: 10_000,
      idleTimeoutMillis: 30_000,
      max: numEnv("DB_POOL_MAX", 10, 1, 100),
      query_timeout: numEnv("DB_QUERY_TIMEOUT_MS", 30_000, 1000, 300_000),
    });
    // An idle client error (network drop, server restart) emits on the pool; an
    // unhandled 'error' event would crash the Node process, so log and continue.
    pool.on("error", (err) => {
      console.error("[db] idle client error:", err instanceof Error ? err.message : err);
    });
    const transient = (err: unknown): boolean => {
      const e = err as { code?: string; message?: string } | null;
      const code = String(e?.code ?? "");
      if (["ECONNRESET", "ETIMEDOUT", "ECONNREFUSED", "EPIPE", "57P01", "57P02", "57P03", "08000", "08003", "08006"].includes(code)) {
        return true;
      }
      const msg = String(e?.message ?? "").toLowerCase();
      return msg.includes("connection terminated") || msg.includes("timeout expired");
    };
    const runOn = (
      client: { query: (text: string, params: unknown[]) => Promise<{ rows: unknown[] }> },
      retryRead = false,
    ) =>
      async <T>(text: string, params: unknown[]) => {
        const isRead = /^\s*(select|with)\b/i.test(text);
        try {
          const res = await client.query(text, params);
          return res.rows as T[];
        } catch (err) {
          if (retryRead && isRead && transient(err)) {
            await new Promise((resolve) => setTimeout(resolve, 120));
            const res = await client.query(text, params);
            return res.rows as T[];
          }
          throw err;
        }
      };
    // Bind BEGIN/COMMIT to a single pooled client so multi-row writes are atomic.
    return toSql(runOn(pool, true), async <T>(fn: (tx: Sql) => Promise<T>): Promise<T> => {
      const client = await pool.connect();
      try {
        await client.query("begin", []);
        const out = await fn(toSql(runOn(client)));
        await client.query("commit", []);
        return out;
      } catch (err) {
        await client.query("rollback", []).catch(() => undefined);
        throw err;
      } finally {
        client.release();
      }
    });
  })().catch((err) => {
    globalRef.__pgSqlPromise__ = undefined;
    throw err;
  });
  return globalRef.__pgSqlPromise__;
}

/**
 * Folder for the embedded PGLite files.
 *
 * Without a `dataDir` PGLite keeps everything in memory, so every dev-server
 * restart threw the bootstrap admin account away. A file on disk keeps it.
 * `PGLITE_DATA_DIR` overrides the location. Deployments have no writable disk
 * and always run on `DATABASE_URL` (see `createSql`), so this is local only.
 */
function explicitPgliteDataDir(): string | undefined {
  if (typeof process === "undefined") return undefined;
  return process.env.PGLITE_DATA_DIR?.trim() || undefined;
}

function pgliteDataDir(): string | undefined {
  if (typeof process === "undefined") return undefined;
  const explicit = explicitPgliteDataDir();
  if (explicit) return explicit;
  // Build output has no disk to write to; keep the build on the memory default.
  if (process.env.VERCEL === "1") return undefined;
  return `${process.cwd()}/.data/pglite`;
}

async function createPgliteSql(): Promise<Sql> {
  // Embedded Postgres, imported on demand so it never loads on the Neon path.
  // One instance per process, shared across HMR module instances, so data
  // survives source edits and dev-server restarts.
  globalRef.__pgliteInstance__ ??= (async () => {
    const { PGlite } = await import("@electric-sql/pglite");
    const { mkdir, rename } = await import("node:fs/promises");
    const dataDir = pgliteDataDir();
    const open = async () => {
      if (dataDir) {
        // PGlite needs the folder to exist before it opens its files.
        await mkdir(dataDir, { recursive: true });
        console.log(`[db] PGLite data dir: ${dataDir}`);
      }
      const instance = new PGlite({
        dataDir,
        parsers: {
          [OID_INT8]: Number,
          [OID_DATE]: identity,
          [OID_INTERVAL]: identity,
        },
      });
      await instance.waitReady;
      await instance.exec(
        "create table if not exists _migrations (name text primary key, applied_at timestamptz not null default now())",
      );
      return instance;
    };
    try {
      return await open();
    } catch (err) {
      if (!dataDir || !canAutoResetDataDir(Boolean(explicitPgliteDataDir()), process.env.VERCEL === "1")) {
        throw err;
      }
      // A half-written dev database (two processes on one folder, a killed
      // server) makes PGlite abort on every open and leaves the site blank.
      // Move it aside so it can be inspected, then start clean.
      const aside = `${dataDir}.corrupt-${Date.now()}`;
      await rename(dataDir, aside).catch(() => undefined);
      console.warn(
        `[db] PGLite data dir could not be opened — moved it to ${aside} and created a fresh database:`,
        (err as { message?: string })?.message || err,
      );
      return await open();
    }
  })().catch((err) => {
    globalRef.__pgliteInstance__ = undefined;
    throw err;
  });
  const pg = await globalRef.__pgliteInstance__;

  // Apply migrations/ (the single schema source) so preview matches production.
  // SQL is inlined by the bundler via import.meta.glob (no runtime fs); applied
  // files are tracked in _migrations. The glob does not descend, so the opt-in
  // auth schema under migrations/auth/ stays out. Runs once per module instance
  // — so an HMR reload after adding a migration file applies it live — with
  // passes serialized on a global chain so concurrent callers never
  // double-apply.
  const migrate = async (): Promise<void> => {
    const migrations = import.meta.glob("/migrations/*.sql", {
      query: "?raw",
      import: "default",
      eager: true,
    }) as Record<string, string>;
    const doneRows = await pg.query<{ name: string }>(
      "select name from _migrations",
    );
    const done = doneRows.rows.map((r) => r.name);
    for (const { name, path } of pendingMigrations(Object.keys(migrations), done)) {
      // Apply + record atomically (parity with scripts/migrate.mjs) so a failed
      // statement can't leave a file half-applied but untracked.
      await pg.transaction(async (tx) => {
        await tx.exec(migrations[path]);
        await tx.query("insert into _migrations (name) values ($1)", [name]);
      });
    }
  };
  const pass = (globalRef.__pgliteMigrateChain__ ?? Promise.resolve())
    .catch(() => undefined) // an earlier failed pass must not wedge the chain
    .then(migrate);
  globalRef.__pgliteMigrateChain__ = pass;
  await pass;

  return toSql(
    async <T>(text: string, params: unknown[]) => {
      const result = await pg.query<T>(text, params);
      return result.rows;
    },
    // PGLite exposes an async transaction helper bound to its single connection.
    async <T>(fn: (tx: Sql) => Promise<T>): Promise<T> =>
      pg.transaction((tx) =>
        fn(
          toSql(async <R>(text: string, params: unknown[]) => {
            const result = await tx.query<R>(text, params);
            return result.rows;
          }),
        ),
      ),
  );
}

let sqlPromise: Promise<Sql> | null = null;

async function createSql(): Promise<Sql> {
  if (typeof window !== "undefined") {
    throw new Error(
      "@/lib/db is server-only — call getSql() from a createServerFn handler " +
        "or a server route loader, never from client code.",
    );
  }
  // A deployed app must never silently fall back to the in-memory PGLite: the
  // preview would look healthy while every write is lost on the next request.
  // A placeholder DATABASE_URL (e.g. the copied `.env.example` value) is never a
  // real requirement: treat it as local dev so the app falls back to PGLite
  // instead of crashing. On Vercel a placeholder still fails loudly.
  const placeholder = Boolean(trimmedDatabaseUrl) && isPlaceholderDatabaseUrl(trimmedDatabaseUrl as string);
  const needsRealDb =
    process.env.VERCEL === "1" ||
    (process.env.CHEM_REQUIRE_DB === "1" && !placeholder);
  if (!databaseUrl && needsRealDb) {
    throw new Error(
      "DATABASE_URL is required in this environment. " +
        "Refusing to run the production app on the in-memory PGLite fallback. " +
        "Set DATABASE_URL to a persistent PostgreSQL connection string.",
    );
  }
  // In local/dev mode, if an external DATABASE_URL is set but unreachable,
  // fall back to PGLite instead of crashing the page with ENOTFOUND/timeout.
  if (databaseUrl && !needsRealDb) {
    try {
      const { Pool } = await import("pg");
      const pool = new Pool({ connectionString: databaseUrl, connectionTimeoutMillis: 5_000 });
      const client = await pool.connect();
      await client.query("select 1");
      client.release();
      await pool.end();
    } catch (err) {
      console.warn(
        "[db] external DATABASE_URL is unreachable — falling back to PGLite:",
        (err as { message?: string })?.message || err,
      );
      dbSource = "pglite";
      return createPgliteSql();
    }
  }
  if (databaseUrl) dbSource = "neon";
  return dbSource === "neon" ? createNeonSql() : createPgliteSql();
}

/**
 * Get the shared, **server-only** SQL client. Neon when `DATABASE_URL` is set,
 * otherwise the local PGLite fallback. Memoized — safe to call per request.
 *
 * Schema comes from `migrations/*.sql`, auto-applied before the first query on
 * both backends — define tables there, never inline in server functions.
 */
export function getSql(): Promise<Sql> {
  sqlPromise ??= createSql().catch((err) => {
    sqlPromise = null; // don't memoize failures — let the next call retry
    throw err;
  });
  return sqlPromise;
}

/**
 * The shared PGLite instance (preview only), with `migrations/*.sql` applied.
 * Lets Better Auth persist to the SAME embedded DB as app data in preview (via a
 * Kysely dialect). Throws when `DATABASE_URL` is set (that path uses Neon).
 */
export async function getPglite(): Promise<import("@electric-sql/pglite").PGlite> {
  if (dbSource !== "pglite") {
    throw new Error("getPglite() is only available on the PGLite fallback (no DATABASE_URL)");
  }
  await getSql();
  const pg = await globalRef.__pgliteInstance__;
  if (!pg) throw new Error("PGLite instance failed to initialize");
  return pg;
}

/**
 * Finish DB bootstrap before the server handles traffic.
 *
 * - **PGLite** (preview / no `DATABASE_URL`): open the in-memory DB and apply
 *   `migrations/*.sql`. Idempotent — concurrent callers share one promise.
 * - **Neon**: no-op (pool is created lazily on first query).
 *
 * Vite `configureServer` awaits this at dev startup; production imports of this
 * module kick it off immediately (see bottom of file).
 */
export function ensureDbReady(): Promise<void> {
  if (dbSource !== "pglite") return Promise.resolve();
  return getSql().then(() => undefined);
}

// Server-only eager start: kick PGLite bootstrap as soon as this module loads in
// Node. Client bundles never hit this path (`getSql` throws in the browser).
const globalBoot = globalThis as typeof globalThis & {
  __pgBootstrapPromise__?: Promise<void>;
};
if (typeof window === "undefined" && dbSource === "pglite") {
  // Log and stop instead of rethrowing: a rejected bootstrap promise nobody
  // awaits is an unhandled rejection, and unhandled rejections crash recent
  // Node versions — turning a database problem into a dead server. `getSql()`
  // clears its slot on failure, so the next request retries.
  globalBoot.__pgBootstrapPromise__ ??= ensureDbReady().catch((err) => {
    globalBoot.__pgBootstrapPromise__ = undefined;
    console.error("[db] PGLite bootstrap failed:", err);
  });
}
