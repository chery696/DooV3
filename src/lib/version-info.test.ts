import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  normalizeBuiltAt,
  normalizeCommit,
  resolveVersionInfo,
  versionPayload,
} from "./version-info.ts";

const SHA = "5f663cf1c9a4b2e8d7c6f5a4b3c2d1e0f9a8b7c6";

describe("version info", () => {
  it("prefers the commit baked in at build time", () => {
    const info = resolveVersionInfo({
      bakedCommit: SHA,
      bakedAt: "2026-12-18T10:41:00.000Z",
      env: { GIT_COMMIT: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" },
    });
    assert.equal(info.source, "build");
    assert.equal(info.commit, SHA);
    assert.equal(info.shortCommit, "5f663cf");
    assert.equal(info.builtAt, "2026-12-18T10:41:00.000Z");
  });

  it("falls back to the host environment, then to unknown", () => {
    const fromGit = resolveVersionInfo({ env: { GIT_COMMIT: SHA.toUpperCase() } });
    assert.equal(fromGit.source, "env");
    assert.equal(fromGit.commit, SHA, "hashes are lower-cased so they compare cleanly");

    const fromVercel = resolveVersionInfo({ env: { VERCEL_GIT_COMMIT_SHA: SHA } });
    assert.equal(fromVercel.source, "env");

    const nothing = resolveVersionInfo({});
    assert.deepEqual(nothing, { commit: null, shortCommit: null, builtAt: null, source: "unknown" });
  });

  it("ignores anything that is not a commit id", () => {
    for (const junk of ["", "  ", "unknown", "HEAD", "main", "xyz1234", 42, null, undefined]) {
      assert.equal(normalizeCommit(junk), null, `rejects ${JSON.stringify(junk)}`);
    }
    assert.equal(normalizeCommit(`  ${SHA}  `), SHA);
  });

  it("never serves a half-parsed build time", () => {
    assert.equal(normalizeBuiltAt("2026-12-18T10:41:00Z"), "2026-12-18T10:41:00.000Z");
    assert.equal(normalizeBuiltAt("yesterday"), null);
    assert.equal(normalizeBuiltAt(""), null);
    assert.equal(normalizeBuiltAt(undefined), null);
  });

  it("serves a stable, minimal payload", () => {
    const payload = versionPayload(resolveVersionInfo({ bakedCommit: SHA, bakedAt: "2026-12-18T10:41:00Z" }));
    assert.deepEqual(payload, {
      commit: SHA,
      shortCommit: "5f663cf",
      builtAt: "2026-12-18T10:41:00.000Z",
      source: "build",
    });
    assert.deepEqual(Object.keys(payload).sort(), ["builtAt", "commit", "shortCommit", "source"]);

    const unknown = versionPayload(resolveVersionInfo({}));
    assert.equal(unknown.commit, "unknown");
    assert.equal(unknown.shortCommit, "unknown");
    assert.equal(unknown.builtAt, null);
  });
});
