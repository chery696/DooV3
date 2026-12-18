import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { normalizeCommit, resolveBuildStamp } from "./build-stamp.mjs";

const SHA = "5f663cf1c9a4b2e8d7c6f5a4b3c2d1e0f9a8b7c6";
const NOW = new Date("2026-12-18T10:41:00.000Z");

describe("build stamp", () => {
  it("uses the platform commit on Vercel before the local git answer", () => {
    const stamp = resolveBuildStamp({
      env: { VERCEL_GIT_COMMIT_SHA: SHA },
      gitCommit: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      now: NOW,
    });
    assert.equal(stamp.commit, SHA);
    assert.equal(stamp.builtAt, NOW.toISOString());
  });

  it("falls back to git when the host says nothing", () => {
    assert.equal(resolveBuildStamp({ gitCommit: SHA, now: NOW }).commit, SHA);
    assert.equal(resolveBuildStamp({ env: { GIT_COMMIT: SHA }, now: NOW }).commit, SHA);
  });

  it("leaves the commit empty instead of inventing one", () => {
    const stamp = resolveBuildStamp({ env: { VERCEL_GIT_COMMIT_SHA: "" }, gitCommit: "not-a-sha", now: NOW });
    assert.equal(stamp.commit, null);
    assert.equal(stamp.builtAt, NOW.toISOString(), "the build time is still recorded");
  });

  it("rejects non-hash strings", () => {
    for (const junk of ["", "unknown", "main", "HEAD", null, undefined, 7]) {
      assert.equal(normalizeCommit(junk), null);
    }
    assert.equal(normalizeCommit(SHA.toUpperCase()), SHA);
  });
});
