#!/usr/bin/env node
/**
 * Copy the PGLite runtime assets next to the SERVER BUNDLE.
 *
 * `@electric-sql/pglite` loads `pglite.data`, `pglite.wasm` and `initdb.wasm`
 * with `new URL("./pglite.data", import.meta.url)`. The server bundle is a
 * single chunk (Nitro inlines the package), so that URL points at the build
 * output folder — where the bundler never emits the three assets. Result: a
 * built app with no `DATABASE_URL` crashed on boot with
 *   ENOENT … .vercel/output/functions/__server.func/_libs/pglite.data
 * and every page answered "Something went wrong".
 *
 * This runs after `vite build`, finds the bundled PGLite chunk(s) in the known
 * build folders, and copies the three assets from node_modules next to each.
 * Deploys (VERCEL=1) skip it: they must run on `DATABASE_URL`, so shipping 17 MB
 * of WASM into the production function buys nothing.
 */
import { copyFile, readdir, readFile, stat } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const PACKAGE_DIST = join(root, "node_modules", "@electric-sql", "pglite", "dist");
const ASSETS = ["pglite.data", "pglite.wasm", "initdb.wasm"];
/** Build folders that may hold a bundled server (Vercel preset, node presets). */
const BUILD_DIRS = [".vercel/output/functions", ".output/server", ".output/functions"];
/** PGlite reads its assets relative to the chunk, so only same-folder copies help. */
const MAX_DEPTH = 6;

function isBundleWithPglite(name, text) {
  return name.endsWith(".mjs") && text.includes("pglite.data") && text.includes("import.meta.url");
}

/** Folders whose bundled PGlite chunk needs the assets next to it. */
async function findPgliteDirs(dir, depth = 0) {
  if (depth > MAX_DEPTH) return [];
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  const found = [];
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      found.push(...(await findPgliteDirs(full, depth + 1)));
      continue;
    }
    if (!entry.isFile() || !entry.name.endsWith(".mjs")) continue;
    let text;
    try {
      text = await readFile(full, "utf8");
    } catch {
      continue;
    }
    if (isBundleWithPglite(entry.name, text)) found.push(dir);
  }
  return [...new Set(found)];
}

async function exists(path) {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

async function main() {
  if (process.env.VERCEL === "1") {
    console.log("[pglite-assets] VERCEL=1 — skipping (production runs on DATABASE_URL).");
    return;
  }
  if (!(await exists(PACKAGE_DIST))) {
    console.log("[pglite-assets] @electric-sql/pglite is not installed — nothing to copy.");
    return;
  }
  const targets = [];
  for (const dir of BUILD_DIRS) {
    targets.push(...(await findPgliteDirs(resolve(root, dir))));
  }
  if (targets.length === 0) {
    console.log("[pglite-assets] no bundled PGlite in the build output — nothing to copy.");
    return;
  }
  const missing = [];
  for (const asset of ASSETS) {
    if (!(await exists(join(PACKAGE_DIST, asset)))) missing.push(asset);
  }
  if (missing.length) {
    console.log(`[pglite-assets] assets not found in the package: ${missing.join(", ")}`);
    return;
  }
  for (const dir of [...new Set(targets)]) {
    for (const asset of ASSETS) {
      await copyFile(join(PACKAGE_DIST, asset), join(dir, asset));
    }
    console.log(`[pglite-assets] copied ${ASSETS.join(", ")} → ${dir}`);
  }
}

main().catch((err) => {
  // A missing fallback database must never fail the build itself.
  console.error("[pglite-assets] failed:", err?.message || err);
});
