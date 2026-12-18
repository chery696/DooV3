import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, stat, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  deleteStaleTempFiles,
  listTempFiles,
  planTempCleanup,
  removeTempFiles,
  staleUploadMs,
  uploadIdFromTempName,
} from "./temp-files.ts";

const ID_A = "11111111-1111-4111-8111-111111111111";
const ID_B = "22222222-2222-4222-8222-222222222222";
const ID_C = "33333333-3333-4333-8333-333333333333";
const HOUR = 3_600_000;
const NOW = 1_700_000_000_000;
const STALE = 6 * HOUR;

describe("uploadIdFromTempName", () => {
  it("reads the id from a chunk file and a poster file", () => {
    assert.equal(uploadIdFromTempName(`${ID_A}.part`), ID_A);
    assert.equal(uploadIdFromTempName(`${ID_A}.poster.jpg`), ID_A);
  });

  it("ignores names that are not ours", () => {
    assert.equal(uploadIdFromTempName("notes.txt"), "");
    assert.equal(uploadIdFromTempName(`${ID_A}.mp4`), "");
    assert.equal(uploadIdFromTempName("film.mp4"), "");
    assert.equal(uploadIdFromTempName(""), "");
  });
});

describe("staleUploadMs", () => {
  it("defaults to six hours", () => {
    assert.equal(staleUploadMs({}), 6 * HOUR);
  });

  it("clamps to the allowed range", () => {
    assert.equal(staleUploadMs({ UPLOAD_STALE_HOURS: "0" }), HOUR);
    assert.equal(staleUploadMs({ UPLOAD_STALE_HOURS: "99999" }), 720 * HOUR);
    assert.equal(staleUploadMs({ UPLOAD_STALE_HOURS: "2" }), 2 * HOUR);
  });

  it("falls back when the value is not a number", () => {
    assert.equal(staleUploadMs({ UPLOAD_STALE_HOURS: "abc" }), 6 * HOUR);
  });
});

describe("planTempCleanup", () => {
  it("deletes a stale file whose session is gone", () => {
    const entries = [{ name: `${ID_A}.part`, modifiedMs: NOW - 7 * HOUR }];
    assert.deepEqual(planTempCleanup(entries, [], NOW, STALE), [`${ID_A}.part`]);
  });

  it("keeps a stale file while its session is still open", () => {
    const entries = [{ name: `${ID_A}.part`, modifiedMs: NOW - 7 * HOUR }];
    assert.deepEqual(planTempCleanup(entries, [ID_A], NOW, STALE), []);
  });

  it("keeps a fresh file, because an upload is running", () => {
    const entries = [{ name: `${ID_B}.part`, modifiedMs: NOW - HOUR }];
    assert.deepEqual(planTempCleanup(entries, [], NOW, STALE), []);
  });

  it("ignores files that are not upload temp files", () => {
    const entries = [
      { name: "movie.mp4", modifiedMs: NOW - 100 * HOUR },
      { name: "readme.txt", modifiedMs: NOW - 100 * HOUR },
    ];
    assert.deepEqual(planTempCleanup(entries, [], NOW, STALE), []);
  });
});

async function makeStaleFile(dir: string, name: string, ageHours = 9) {
  const file = path.join(dir, name);
  await writeFile(file, "half");
  const old = new Date(NOW - ageHours * HOUR);
  await utimes(file, old, old);
  return file;
}

describe("removeTempFiles guards", () => {
  it("keeps a file whose write is running in this process", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "chemstream-busy-"));
    await makeStaleFile(dir, `${ID_A}.part`);

    const removed = await removeTempFiles(dir, [`${ID_A}.part`], {
      now: NOW,
      staleMs: STALE,
      isBusy: (id) => id === ID_A,
    });

    assert.deepEqual(removed, []);
    assert.equal((await listTempFiles(dir)).length, 1);
  });

  it("keeps a file whose session is still open in the database", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "chemstream-open-"));
    await makeStaleFile(dir, `${ID_A}.part`);

    const removed = await removeTempFiles(dir, [`${ID_A}.part`], {
      now: NOW,
      staleMs: STALE,
      hasOpenSession: async (id) => id === ID_A,
    });

    assert.deepEqual(removed, []);
  });

  it("keeps a file that was touched after the folder scan", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "chemstream-touched-"));
    await makeStaleFile(dir, `${ID_A}.part`);
    const file = path.join(dir, `${ID_A}.part`);
    // The scan saw an old file; a write refreshed it before the unlink.
    await utimes(file, new Date(NOW - HOUR), new Date(NOW - HOUR));

    const removed = await removeTempFiles(dir, [`${ID_A}.part`], { now: NOW, staleMs: STALE });

    assert.deepEqual(removed, []);
    assert.equal((await stat(file)).isFile(), true);
  });

  it("deletes a stale file when every guard says idle", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "chemstream-idle-"));
    await makeStaleFile(dir, `${ID_A}.part`);

    const removed = await removeTempFiles(dir, [`${ID_A}.part`], {
      now: NOW,
      staleMs: STALE,
      isBusy: () => false,
      hasOpenSession: async () => false,
    });

    assert.deepEqual(removed, [`${ID_A}.part`]);
    assert.equal((await listTempFiles(dir)).length, 0);
  });

  it("never follows a path out of the temp folder", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "chemstream-escape-"));
    const outside = path.join(path.dirname(dir), `${ID_A}.part`);
    await writeFile(outside, "keep me");

    await removeTempFiles(dir, [`../${ID_A}.part`], { now: NOW, staleMs: STALE });

    assert.equal((await readFile(outside, "utf8")), "keep me");
  });
});

describe("deleteStaleTempFiles on disk", () => {
  it("removes a stale leftover and keeps the stored upload", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "chemstream-cleanup-"));
    const tempDir = path.join(root, "tmp");
    const storedDir = path.join(root, "uploads");
    await mkdir(tempDir, { recursive: true });
    await mkdir(storedDir, { recursive: true });

    // A finished upload: the film lives in the upload folder, not in temp.
    const stored = path.join(storedDir, `${ID_A}.mp4`);
    await writeFile(stored, "film-bytes");

    // A leftover from an abandoned upload, and a running one.
    await makeStaleFile(tempDir, `${ID_B}.part`);
    await makeStaleFile(tempDir, `${ID_C}.part`);

    const removed = await deleteStaleTempFiles(tempDir, {
      activeIds: [ID_C],
      now: NOW,
      staleMs: STALE,
      isBusy: (id) => id === ID_C,
    });

    assert.deepEqual(removed, [`${ID_B}.part`]);
    assert.equal((await listTempFiles(tempDir)).length, 1, "running upload is kept");
    assert.equal((await readFile(stored, "utf8")), "film-bytes", "stored film is untouched");
    assert.equal((await stat(stored)).isFile(), true);
  });

  it("does nothing when the temp folder is missing", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "chemstream-missing-"));
    const removed = await deleteStaleTempFiles(path.join(root, "nope"), {
      activeIds: [],
      now: NOW,
      staleMs: STALE,
    });
    assert.deepEqual(removed, []);
  });
});
