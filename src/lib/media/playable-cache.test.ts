import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createPlayableCache, playableCacheTtlMs } from "./playable-cache.ts";

function clock(start = 1_000) {
  let value = start;
  return { now: () => value, advance: (ms: number) => (value += ms) };
}

describe("createPlayableCache", () => {
  it("asks the database once inside the lifetime", async () => {
    const time = clock();
    const cache = createPlayableCache({ ttlMs: 30_000, now: time.now });
    let calls = 0;
    const lookup = async () => {
      calls += 1;
      return true;
    };

    assert.equal(await cache.remember("Movies/a.mp4", lookup), true);
    assert.equal(await cache.remember("Movies/a.mp4", lookup), true);
    assert.equal(await cache.remember("Movies/a.mp4", lookup), true);
    assert.equal(calls, 1);
  });

  it("asks again after the lifetime", async () => {
    const time = clock();
    const cache = createPlayableCache({ ttlMs: 30_000, now: time.now });
    let calls = 0;
    const lookup = async () => {
      calls += 1;
      return true;
    };

    await cache.remember("Movies/a.mp4", lookup);
    time.advance(30_001);
    await cache.remember("Movies/a.mp4", lookup);
    assert.equal(calls, 2);
    assert.equal(cache.size(), 1);
  });

  it("never stores a negative answer", async () => {
    const time = clock();
    const cache = createPlayableCache({ ttlMs: 30_000, now: time.now });
    let calls = 0;
    const lookup = async () => {
      calls += 1;
      return false;
    };

    assert.equal(await cache.remember("Movies/missing.mp4", lookup), false);
    assert.equal(cache.size(), 0);
    assert.equal(cache.get("Movies/missing.mp4"), undefined);
    await cache.remember("Movies/missing.mp4", lookup);
    assert.equal(calls, 2, "an episode published later plays at once");
  });

  it("is off when the lifetime is zero", async () => {
    const cache = createPlayableCache({ ttlMs: 0 });
    let calls = 0;
    const lookup = async () => {
      calls += 1;
      return true;
    };
    await cache.remember("k", lookup);
    await cache.remember("k", lookup);
    assert.equal(calls, 2);
    assert.equal(cache.size(), 0);
  });

  it("keeps the store under the size cap", async () => {
    const cache = createPlayableCache({ ttlMs: 30_000, maxEntries: 2 });
    cache.set("a", true);
    cache.set("b", true);
    cache.set("c", true);
    assert.equal(cache.size(), 2);
    assert.equal(cache.get("a"), undefined, "oldest entry was dropped");
    assert.equal(cache.get("c"), true);
  });
});

describe("playableCacheTtlMs", () => {
  it("defaults to 30 seconds and accepts a cap", () => {
    assert.equal(playableCacheTtlMs({}), 30_000);
    assert.equal(playableCacheTtlMs({ MEDIA_KEY_CACHE_MS: "0" }), 0);
    assert.equal(playableCacheTtlMs({ MEDIA_KEY_CACHE_MS: "5000" }), 5000);
    assert.equal(playableCacheTtlMs({ MEDIA_KEY_CACHE_MS: "9999999" }), 600_000);
    assert.equal(playableCacheTtlMs({ MEDIA_KEY_CACHE_MS: "abc" }), 30_000);
  });
});
