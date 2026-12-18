/**
 * Which commit a build came from (pure — no git, no filesystem).
 *
 * Precedence: the value baked in at build time (`VITE_BUILD_COMMIT`, written by
 * `scripts/build-stamp.mjs`) beats the host environment, because the baked value
 * is the one the running bundle was actually compiled from. Nothing here throws
 * on junk input: a hash that does not look like a hash is reported as unknown
 * rather than echoed back.
 */

export type VersionSource = "build" | "env" | "unknown";

export type VersionInfo = {
  commit: string | null;
  shortCommit: string | null;
  builtAt: string | null;
  source: VersionSource;
};

const COMMIT_RE = /^[0-9a-f]{7,64}$/i;

export function normalizeCommit(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const raw = value.trim();
  return COMMIT_RE.test(raw) ? raw.toLowerCase() : null;
}

/** ISO-8601 in, ISO-8601 out; anything unparseable is null, never a half-date. */
export function normalizeBuiltAt(value: unknown): string | null {
  if (typeof value !== "string" || !value.trim()) return null;
  const parsed = Date.parse(value.trim());
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : null;
}

export function resolveVersionInfo(input: {
  bakedCommit?: unknown;
  bakedAt?: unknown;
  env?: Record<string, string | undefined>;
}): VersionInfo {
  const env = input.env ?? {};
  const builtAt = normalizeBuiltAt(input.bakedAt);
  const baked = normalizeCommit(input.bakedCommit);
  if (baked) {
    return { commit: baked, shortCommit: baked.slice(0, 7), builtAt, source: "build" };
  }
  const fromEnv = normalizeCommit(env.GIT_COMMIT) ?? normalizeCommit(env.VERCEL_GIT_COMMIT_SHA);
  if (fromEnv) {
    return { commit: fromEnv, shortCommit: fromEnv.slice(0, 7), builtAt, source: "env" };
  }
  return { commit: null, shortCommit: null, builtAt, source: "unknown" };
}

/** The exact JSON body `/version` serves — nothing else may leak into it. */
export function versionPayload(info: VersionInfo): {
  commit: string;
  shortCommit: string;
  builtAt: string | null;
  source: VersionSource;
} {
  return {
    commit: info.commit ?? "unknown",
    shortCommit: info.shortCommit ?? "unknown",
    builtAt: info.builtAt,
    source: info.source,
  };
}
