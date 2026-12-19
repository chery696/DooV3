import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { buildContinueWatching, watchedPercent } from "./continue-watching.ts";

const row = (over: Partial<Parameters<typeof buildContinueWatching>[0][number]> = {}) => ({
  titleId: 1,
  ep: 1,
  seconds: 600,
  durationMinutes: 60,
  done: false,
  updatedAt: "2026-01-01T00:00:00.000Z",
  ...over,
});

describe("watchedPercent", () => {
  it("converts seconds against the episode length", () => {
    assert.equal(watchedPercent(900, 30), 0.5);
  });

  it("treats an unknown duration as zero progress", () => {
    assert.equal(watchedPercent(900, null), 0);
    assert.equal(watchedPercent(900, 0), 0);
  });

  it("never leaves the 0..1 range", () => {
    assert.equal(watchedPercent(-5, 30), 0);
    assert.equal(watchedPercent(99_999, 30), 1);
  });
});

describe("buildContinueWatching", () => {
  it("keeps unfinished titles and drops finished ones", () => {
    const items = buildContinueWatching([
      row({ titleId: 1 }),
      row({ titleId: 2, done: true }),
    ]);
    assert.deepEqual(items.map((i) => i.titleId), [1]);
  });

  it("drops rows that are effectively at the end", () => {
    const items = buildContinueWatching([
      row({ titleId: 1, seconds: 3590, durationMinutes: 60 }),
      row({ titleId: 2, seconds: 60, durationMinutes: 60 }),
    ]);
    assert.deepEqual(items.map((i) => i.titleId), [2]);
  });

  it("orders by the most recent play", () => {
    const items = buildContinueWatching([
      row({ titleId: 1, updatedAt: "2026-01-01T00:00:00.000Z" }),
      row({ titleId: 2, updatedAt: "2026-03-01T00:00:00.000Z" }),
      row({ titleId: 3, updatedAt: "2026-02-01T00:00:00.000Z" }),
    ]);
    assert.deepEqual(items.map((i) => i.titleId), [2, 3, 1]);
  });

  it("keeps rows without a duration and honours the limit", () => {
    const items = buildContinueWatching(
      [
        row({ titleId: 1, durationMinutes: null, updatedAt: "2026-03-01T00:00:00.000Z" }),
        row({ titleId: 2, updatedAt: "2026-02-01T00:00:00.000Z" }),
        row({ titleId: 3, updatedAt: "2026-01-01T00:00:00.000Z" }),
      ],
      { limit: 2 },
    );
    assert.deepEqual(items.map((i) => i.titleId), [1, 2]);
  });
});
