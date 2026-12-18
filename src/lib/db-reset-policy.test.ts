import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { canAutoResetDataDir } from "./db-reset-policy.ts";

describe("PGLite reset policy", () => {
  it("recreates the throwaway dev folder", () => {
    assert.equal(canAutoResetDataDir(false, false), true);
  });

  it("never wipes an explicitly configured folder", () => {
    assert.equal(canAutoResetDataDir(true, false), false);
  });

  it("never wipes anything on a deployment", () => {
    assert.equal(canAutoResetDataDir(false, true), false);
    assert.equal(canAutoResetDataDir(true, true), false);
  });
});
