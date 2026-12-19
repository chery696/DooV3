import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { aggregateRatings, formatAvg, normalizeReview, validStars } from "./rating.ts";

describe("validStars", () => {
  it("accepts the whole 1–5 range", () => {
    for (const value of [1, 2, 3, 4, 5]) assert.equal(validStars(value), value);
    assert.equal(validStars("4"), 4);
  });

  it("rejects zero, six, fractions and junk", () => {
    for (const value of [0, 6, -1, 3.5, "abc", null, undefined, Number.NaN]) {
      assert.equal(validStars(value), null);
    }
  });
});

describe("normalizeReview", () => {
  it("trims and collapses horizontal whitespace", () => {
    assert.equal(normalizeReview("  สนุก   มาก \t จริงๆ  "), "สนุก มาก จริงๆ");
  });

  it("normalises line endings and caps blank lines", () => {
    assert.equal(normalizeReview("a\r\nb\r\n\r\n\r\n\r\nc"), "a\nb\n\nc");
  });

  it("drops control characters that would break JSON-LD", () => {
    assert.equal(normalizeReview("ดี\u0000มาก\u0007"), "ดีมาก");
  });

  it("caps the length and treats empty input as no review", () => {
    assert.equal(normalizeReview("x".repeat(2000)).length, 1000);
    assert.equal(normalizeReview(""), "");
    assert.equal(normalizeReview(null), "");
  });
});

describe("aggregateRatings", () => {
  it("returns 0/0 when nobody rated", () => {
    assert.deepEqual(aggregateRatings([]), { avg: 0, count: 0 });
  });

  it("rounds to one decimal", () => {
    assert.deepEqual(aggregateRatings([5, 4, 4]), { avg: 4.3, count: 3 });
    assert.deepEqual(aggregateRatings([3]), { avg: 3, count: 1 });
  });
});

describe("formatAvg", () => {
  it("always shows one decimal", () => {
    assert.equal(formatAvg(4), "4.0");
    assert.equal(formatAvg(4.25), "4.3");
    assert.equal(formatAvg(0), "0.0");
  });
});
