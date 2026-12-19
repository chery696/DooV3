import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { sortTrending } from "./trending.ts";

describe("sortTrending", () => {
  it("puts the most watched first", () => {
    const list = sortTrending([
      { id: 1, score: 9.5, viewCount: 3 },
      { id: 2, score: 7, viewCount: 40 },
      { id: 3, score: 8, viewCount: 12 },
    ]);
    assert.deepEqual(list.map((m) => m.id), [2, 3, 1]);
  });

  it("falls back to the editorial score when nothing has been watched", () => {
    const list = sortTrending([
      { id: 1, score: 7.1 },
      { id: 2, score: 9.4 },
      { id: 3, score: 8.2 },
    ]);
    assert.deepEqual(list.map((m) => m.id), [2, 3, 1]);
  });

  it("limits the row and keeps the input untouched", () => {
    const input = [
      { id: 1, score: 7, viewCount: 1 },
      { id: 2, score: 9, viewCount: 5 },
    ];
    const list = sortTrending(input, 1);
    assert.deepEqual(list.map((m) => m.id), [2]);
    assert.deepEqual(input.map((m) => m.id), [1, 2]);
  });
});
