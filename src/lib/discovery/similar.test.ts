import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { similarTitles, similarityScore } from "./similar.ts";

const base = { id: 1, cat: "ซีรี่ย์เกาหลี", genre: "Romance", region: "เกาหลี", type: "ซีรี่ย์", year: 2020, score: 8 };

describe("similarityScore", () => {
  it("rewards every shared field", () => {
    assert.equal(similarityScore(base, { ...base, id: 2 }), 40 + 25 + 15 + 10 + 10);
  });

  it("gives nothing for an unrelated title", () => {
    assert.equal(
      similarityScore(base, { id: 3, cat: "การ์ตูน", genre: "Action", region: "ญี่ปุ่น", type: "การ์ตูน", year: 2000, score: 5 }),
      0,
    );
  });

  it("shrinks the year bonus as the gap grows", () => {
    const near = similarityScore(base, { ...base, id: 2, genre: "", cat: "", region: "", type: "", year: 2022 });
    const far = similarityScore(base, { ...base, id: 3, genre: "", cat: "", region: "", type: "", year: 2010 });
    assert.equal(near, 8);
    assert.equal(far, 0);
  });
});

describe("similarTitles", () => {
  it("never returns the current title", () => {
    const list = similarTitles([base, { ...base, id: 2 }], base);
    assert.deepEqual(list.map((m) => m.id), [2]);
  });

  it("ranks the closest match first and respects the limit", () => {
    const list = similarTitles(
      [
        { ...base, id: 2, genre: "Action", cat: "หนัง", region: "ไทย", type: "หนัง", year: 2001 },
        { ...base, id: 3 },
        { ...base, id: 4, genre: "Action" },
      ],
      base,
      2,
    );
    assert.deepEqual(list.map((m) => m.id), [3, 4]);
  });

  it("drops titles with no overlap", () => {
    const list = similarTitles(
      [base, { id: 9, cat: "การ์ตูน", genre: "Action", region: "ญี่ปุ่น", type: "การ์ตูน", year: 1999, score: 5 }],
      base,
    );
    assert.deepEqual(list, []);
  });
});
