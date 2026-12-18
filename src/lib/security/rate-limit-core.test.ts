import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  BoundedMemoryRateLimiter,
  ConcurrencyLimiter,
  RateLimitError,
  rateLimitHeaders,
} from "./rate-limit-core.ts";

describe("BoundedMemoryRateLimiter", () => {
  it("allows hits up to the limit and blocks the next one with Retry-After", () => {
    const limiter = new BoundedMemoryRateLimiter(100);
    const now = 1_800_000_000_000;
    assert.equal(limiter.consume("login:ip", 2, 60, now).allowed, true);
    assert.equal(limiter.consume("login:ip", 2, 60, now + 1000).allowed, true);
    const blocked = limiter.consume("login:ip", 2, 60, now + 2000);
    assert.equal(blocked.allowed, false);
    assert.equal(blocked.hits, 3);
    assert.ok(blocked.retryAfterSeconds >= 58);
    assert.ok(blocked.retryAfterSeconds <= 60);
  });

  it("opens a fresh window after the window ends", () => {
    const limiter = new BoundedMemoryRateLimiter(100);
    const now = 1_800_000_000_000;
    assert.equal(limiter.consume("k", 1, 60, now).allowed, true);
    assert.equal(limiter.consume("k", 1, 60, now + 1000).allowed, false);
    assert.equal(limiter.consume("k", 1, 60, now + 60_000).allowed, true);
  });

  it("keeps counters independent per key", () => {
    const limiter = new BoundedMemoryRateLimiter(100);
    const now = 1_800_000_000_000;
    assert.equal(limiter.consume("a", 1, 60, now).allowed, true);
    assert.equal(limiter.consume("a", 1, 60, now).allowed, false);
    assert.equal(limiter.consume("b", 1, 60, now).allowed, true);
  });

  it("bounds memory by evicting the oldest entries", () => {
    const limiter = new BoundedMemoryRateLimiter(3);
    const now = 1_800_000_000_000;
    for (const key of ["a", "b", "c", "d", "e"]) {
      limiter.consume(key, 10, 60, now);
    }
    assert.ok(limiter.size <= 3, `expected <= 3 slots, got ${limiter.size}`);
    assert.equal(limiter.consume("e", 1, 60, now).allowed, false);
  });

  it("never throws and clamps invalid limits", () => {
    const limiter = new BoundedMemoryRateLimiter(10);
    const now = 1_800_000_000_000;
    assert.equal(limiter.consume("k", 0, 0, now).allowed, true);
    assert.equal(limiter.consume("k", 0, 0, now + 500).allowed, false);
  });
});

describe("ConcurrencyLimiter", () => {
  it("caps active slots and releases them idempotently", () => {
    const limiter = new ConcurrencyLimiter();
    const releaseA = limiter.acquire("ip:1", 2);
    const releaseB = limiter.acquire("ip:1", 2);
    assert.ok(releaseA);
    assert.ok(releaseB);
    assert.equal(limiter.acquire("ip:1", 2), null);
    releaseA();
    releaseA(); // double release must not free another holder's slot
    const releaseC = limiter.acquire("ip:1", 2);
    assert.ok(releaseC);
    releaseB();
    releaseB();
    releaseC();
    assert.equal(limiter.size, 0);
  });
});

describe("RateLimitError + headers", () => {
  it("normalizes retry seconds and exposes standard headers", () => {
    const error = new RateLimitError(0.2);
    assert.equal(error.status, 429);
    assert.equal(error.code, "rate_limited");
    assert.equal(error.retryAfterSeconds, 1);
    const headers = rateLimitHeaders(error);
    assert.equal(headers.get("retry-after"), "1");
    assert.equal(headers.get("cache-control"), "no-store");
    assert.equal(headers.get("x-content-type-options"), "nosniff");
  });
});
