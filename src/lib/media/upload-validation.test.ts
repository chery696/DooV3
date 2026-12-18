import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { MediaError } from "./errors.ts";
import { isValidUploadId, validateUploadMeta } from "./upload-validation.ts";

const limits = { maxBytes: 10 * 1024 * 1024 };

function rejectsWith(fn: () => unknown, status: number, code: string): void {
  assert.throws(
    fn,
    (error: unknown) =>
      error instanceof MediaError && error.status === status && error.code === code,
  );
}

describe("isValidUploadId", () => {
  it("accepts only UUID upload ids", () => {
    assert.equal(isValidUploadId("123e4567-e89b-12d3-a456-426614174000"), true);
    assert.equal(isValidUploadId("123E4567-E89B-12D3-A456-426614174000"), true);
  });

  it("rejects traversal, absolute paths, null bytes and junk", () => {
    for (const bad of [
      "../../etc/passwd",
      "../123e4567-e89b-12d3-a456-426614174000",
      "123e4567-e89b-12d3-a456-426614174000/../../x",
      "/tmp/123e4567-e89b-12d3-a456-426614174000",
      "123e4567-e89b-12d3-a456-426614174000\0.txt",
      "",
      "not-a-uuid",
    ]) {
      assert.equal(isValidUploadId(bad), false, `expected false for ${JSON.stringify(bad)}`);
    }
  });
});

describe("validateUploadMeta", () => {
  it("accepts supported video metadata and strips any directory part", () => {
    assert.deepEqual(
      validateUploadMeta({
        filename: "../../Movies/Film.2024.mp4",
        mime: "video/mp4",
        bytes: 1024,
        limits,
      }),
      { filename: "Film.2024.mp4", mime: "video/mp4" },
    );
    assert.deepEqual(
      validateUploadMeta({
        filename: "show.m3u8",
        mime: "",
        bytes: 512,
        limits,
      }),
      { filename: "show.m3u8", mime: "application/vnd.apple.mpegurl" },
    );
  });

  it("rejects invalid, hidden, traversal and control-character filenames", () => {
    for (const filename of [
      "",
      "   ",
      ".hidden.mp4",
      "a..b.mp4",
      "bad\u0000name.mp4",
      "bad\nname.mp4",
      "bad<tag>.mp4",
      "bad:name.mp4",
      "a".repeat(181) + ".mp4",
    ]) {
      rejectsWith(
        () => validateUploadMeta({ filename, mime: "video/mp4", bytes: 10, limits }),
        400,
        "name",
      );
    }
  });

  it("rejects unsupported extensions and mismatched MIME types", () => {
    rejectsWith(
      () => validateUploadMeta({ filename: "shell.php", mime: "video/mp4", bytes: 10, limits }),
      415,
      "type",
    );
    rejectsWith(
      () => validateUploadMeta({ filename: "film.mp4", mime: "text/html", bytes: 10, limits }),
      415,
      "mime",
    );
    rejectsWith(
      () => validateUploadMeta({ filename: "film.mp4", mime: "image/svg+xml", bytes: 10, limits }),
      415,
      "mime",
    );
  });

  it("rejects invalid and oversized byte counts", () => {
    for (const bytes of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
      rejectsWith(
        () => validateUploadMeta({ filename: "film.mp4", mime: "video/mp4", bytes, limits }),
        400,
        "size",
      );
    }
    rejectsWith(
      () =>
        validateUploadMeta({
          filename: "film.mp4",
          mime: "video/mp4",
          bytes: limits.maxBytes + 1,
          limits,
        }),
      413,
      "too-large",
    );
  });

  it("accepts octet-stream mime only for a valid video extension", () => {
    assert.equal(
      validateUploadMeta({
        filename: "film.webm",
        mime: "application/octet-stream",
        bytes: 10,
        limits,
      }).mime,
      "application/octet-stream",
    );
  });
});
