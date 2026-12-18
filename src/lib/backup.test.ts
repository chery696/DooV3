import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { validateBackupPayload } from "./backup.ts";

const base = {
  generatedAt: "2026-01-01T00:00:00.000Z",
  instanceId: "abc",
  titles: [{ id: 1, slug: "hanuman", title: "หนุมาน" }],
  episodes: [{ id: 10, title_id: 1, no: 1 }],
  redirects: [],
  settings: [{ key: "ads", value: "" }],
};

describe("validateBackupPayload", () => {
  it("accepts a well formed backup from the same instance", () => {
    const result = validateBackupPayload(base, "abc");
    assert.equal(result.ok, true);
    if (result.ok) {
      assert.equal(result.payload.titles.length, 1);
      assert.deepEqual(result.warnings, []);
    }
  });

  it("refuses a dump from another database", () => {
    const result = validateBackupPayload(base, "other");
    assert.equal(result.ok, false);
  });

  it("refuses a payload without titles", () => {
    const result = validateBackupPayload({ generatedAt: "x", redirects: [], settings: [], episodes: [] });
    assert.equal(result.ok, false);
  });

  it("refuses a malformed title row", () => {
    const result = validateBackupPayload({ ...base, titles: [{ id: "1" }] });
    assert.equal(result.ok, false);
  });

  it("warns when an old backup has no instance id", () => {
    const result = validateBackupPayload({ ...base, instanceId: undefined });
    assert.equal(result.ok, true);
    if (result.ok) assert.equal(result.warnings.length, 1);
  });

  it("refuses a non-object payload", () => {
    assert.equal(validateBackupPayload("nope").ok, false);
    assert.equal(validateBackupPayload(null).ok, false);
  });
});
