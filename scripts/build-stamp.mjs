#!/usr/bin/env node
/**
 * Run a command with the commit being built baked into Vite's environment, so
 * `/version` can answer "which commit is this?" without a `.git` folder at
 * runtime (a Vercel function has none, and a deployed box may not either).
 *
 *   node scripts/build-stamp.mjs node scripts/with-app-env.mjs vite build
 *
 * Only `VITE_`-prefixed names are used because Vite prefix-matches entries that
 * are already in `process.env`; the hash is public by nature, so exposing it to
 * the bundle costs nothing.
 */
import { execFileSync, spawn } from "node:child_process";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

const COMMIT_RE = /^[0-9a-f]{7,64}$/i;

/** A usable commit id, or null for anything that is not one (empty, "unknown", a branch name). */
export function normalizeCommit(value) {
  if (typeof value !== "string") return null;
  const raw = value.trim();
  return COMMIT_RE.test(raw) ? raw.toLowerCase() : null;
}

/**
 * The stamp for this build. `VERCEL_GIT_COMMIT_SHA` wins on Vercel (it is the
 * platform's own record of the deployed commit), then an explicit `GIT_COMMIT`,
 * then whatever `git rev-parse HEAD` reported.
 */
export function resolveBuildStamp({ env = {}, gitCommit = null, now = new Date() } = {}) {
  const commit =
    normalizeCommit(env.VITE_BUILD_COMMIT) ??
    normalizeCommit(env.VERCEL_GIT_COMMIT_SHA) ??
    normalizeCommit(env.GIT_COMMIT) ??
    normalizeCommit(gitCommit);
  return { commit, builtAt: now.toISOString() };
}

function readGitCommit() {
  try {
    return execFileSync("git", ["rev-parse", "HEAD"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return null;
  }
}

function isEntryPoint() {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return realpathSync(entry) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isEntryPoint()) {
  const [command, ...args] = process.argv.slice(2);
  if (!command) {
    console.error("usage: node scripts/build-stamp.mjs <command> [args...]");
    process.exit(2);
  }
  const stamp = resolveBuildStamp({ env: process.env, gitCommit: readGitCommit() });
  if (!stamp.commit) {
    console.warn("[build-stamp] commit unknown — /version will report \"unknown\" for this build.");
  }
  const child = spawn(command, args, {
    stdio: "inherit",
    env: {
      ...process.env,
      VITE_BUILD_COMMIT: stamp.commit ?? "",
      VITE_BUILD_TIME: stamp.builtAt,
    },
  });
  child.on("exit", (code, signal) => {
    if (signal) {
      process.kill(process.pid, signal);
      return;
    }
    process.exit(code ?? 1);
  });
}
