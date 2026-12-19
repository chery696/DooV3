import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { sortPopularTitles } from "./catalog-lists.ts";
import type { SeoTitle } from "./model.ts";

const title = (over: Partial<SeoTitle>): SeoTitle => ({
  id: 1,
  slug: "s",
  title: "t",
  originalTitle: "",
  year: 2024,
  kind: "หนัง",
  region: "ไทย",
  cat: "หนัง",
  parentCat: "",
  genre: "Action",
  audio: ["พากย์ไทย"],
  score: 8,
  poster: "/p.jpg",
  ogImage: "",
  ogImageVersion: 0,
  blurb: "",
  synopsis: "",
  runtime: "",
  status: "published",
  createdAt: null,
  updatedAt: null,
  episodes: [],
  ...over,
});

describe("sortPopularTitles", () => {
  it("ranks by real plays before the editorial score", () => {
    const list = sortPopularTitles([
      title({ id: 1, score: 9.5, viewCount: 3 }),
      title({ id: 2, score: 7, viewCount: 120 }),
    ]);
    assert.deepEqual(list.map((t) => t.id), [2, 1]);
  });

  it("falls back to score when nothing has been played yet", () => {
    const list = sortPopularTitles([
      title({ id: 1, score: 7 }),
      title({ id: 2, score: 9 }),
    ]);
    assert.deepEqual(list.map((t) => t.id), [2, 1]);
  });
});
