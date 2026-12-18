import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { beginUploadWrite, busyUploadIds, isUploadWriting } from "./upload-lock.ts";

describe("upload write guard", () => {
  it("marks an id busy until it is released", () => {
    const release = beginUploadWrite("a");
    assert.equal(isUploadWriting("a"), true);
    release();
    assert.equal(isUploadWriting("a"), false);
    assert.deepEqual(busyUploadIds(), []);
  });

  it("counts nested writes on the same id", () => {
    const outer = beginUploadWrite("b");
    const inner = beginUploadWrite("b");
    inner();
    assert.equal(isUploadWriting("b"), true, "outer write still runs");
    outer();
    assert.equal(isUploadWriting("b"), false);
  });

  it("ignores a double release", () => {
    const release = beginUploadWrite("c");
    release();
    release();
    const again = beginUploadWrite("c");
    again();
    assert.equal(isUploadWriting("c"), false);
  });

  it("tracks several ids apart", () => {
    const a = beginUploadWrite("d");
    const b = beginUploadWrite("e");
    a();
    assert.equal(isUploadWriting("d"), false);
    assert.equal(isUploadWriting("e"), true);
    b();
  });

  it("treats an empty id as not busy", () => {
    const release = beginUploadWrite("");
    assert.equal(isUploadWriting(""), false);
    release();
  });
});
