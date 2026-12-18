import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mediaLocalRoots, uploadLocalRoot } from "./hdd.server.ts";

describe("upload root", () => {
  it("honours an explicit UPLOAD_LOCAL_DIR", () => {
    const roots = mediaLocalRoots({ UPLOAD_LOCAL_DIR: "/mnt/hdd/uploads", NODE_ENV: "development" });
    assert.equal(roots[roots.length - 1], "/mnt/hdd/uploads");
  });

  it("keeps the tmp fallback in production, where the filesystem is read-only", () => {
    assert.equal(
      uploadLocalRoot({ NODE_ENV: "production" }),
      join(tmpdir(), "chemstream-uploads", "media"),
    );
    assert.deepEqual(mediaLocalRoots({ NODE_ENV: "production" }), [
      join(tmpdir(), "chemstream-uploads", "media"),
    ]);
  });

  it("uses a project folder in development so cards survive a restart", () => {
    const root = uploadLocalRoot({ NODE_ENV: "development" });
    assert.equal(root, join(process.cwd(), ".data", "uploads", "media"));
    assert.ok(!root.startsWith(tmpdir()), "development does not write to tmp");
    assert.ok(
      mediaLocalRoots({ NODE_ENV: "development" }).includes(join(tmpdir(), "chemstream-uploads", "media")),
      "files written before the switch stay readable",
    );
  });
});
