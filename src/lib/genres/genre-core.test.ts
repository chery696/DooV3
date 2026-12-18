import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  GENRE_NAME_MAX,
  MAX_TITLE_GENRES,
  genreCreateSchema,
  genreMergeSchema,
  genrePageCopy,
  genrePath,
  genreDisplayPath,
  genrePageParamSchema,
  genreSlug,
  genreUpdateSchema,
  moveId,
  nextSortOrder,
  paginate,
  sortGenres,
  titleGenresSchema,
} from "./genre-core.ts";

describe("genre names and slugs", () => {
  it("keeps Thai text readable and collapses whitespace", () => {
    assert.equal(genreSlug("  ซีรี่ย์  เกาหลี "), "ซีรี่ย์-เกาหลี");
    assert.equal(genreSlug("Sci-Fi"), "sci-fi");
    assert.equal(genrePath("ซีรี่ย์เกาหลี"), `/genre/${encodeURIComponent("ซีรี่ย์เกาหลี")}`);
    assert.equal(genreDisplayPath("ซีรี่ย์เกาหลี"), "/genre/ซีรี่ย์เกาหลี");
  });

  it("rejects empty, over-long and control-character names", () => {
    assert.equal(genreCreateSchema.safeParse({ name: "   " }).success, false);
    assert.equal(genreCreateSchema.safeParse({ name: "a".repeat(GENRE_NAME_MAX + 1) }).success, false);
    assert.equal(genreCreateSchema.safeParse({ name: "Action\u0000" }).success, false);
    assert.equal(genreCreateSchema.safeParse({ name: "  Action  " }).data?.name, "Action");
  });

  it("bounds the SEO fields", () => {
    assert.equal(genreUpdateSchema.safeParse({ id: 1, seoTitle: "x".repeat(121) }).success, false);
    assert.equal(genreUpdateSchema.safeParse({ id: 1, seoDescription: "x".repeat(301) }).success, false);
    assert.equal(genreUpdateSchema.safeParse({ id: 1, seoTitle: "หมวด Action" }).success, true);
    assert.equal(genreUpdateSchema.safeParse({ id: 0 }).success, false);
  });

  it("refuses to merge a genre into itself and caps per-title genres", () => {
    assert.equal(genreMergeSchema.safeParse({ sourceId: 2, targetId: 2 }).success, false);
    assert.equal(genreMergeSchema.safeParse({ sourceId: 2, targetId: 3 }).success, true);
    const tooMany = Array.from({ length: MAX_TITLE_GENRES + 1 }, (_, i) => i + 1);
    assert.equal(titleGenresSchema.safeParse({ titleId: 1, genreIds: tooMany }).success, false);
  });
});

describe("genre ordering", () => {
  it("sorts by stored order then name", () => {
    const rows = [
      { sort_order: 2, name: "ข" },
      { sort_order: 0, name: "ง" },
      { sort_order: 0, name: "ก" },
    ];
    assert.deepEqual(
      sortGenres(rows).map((row) => row.name),
      ["ก", "ง", "ข"],
    );
  });

  it("moves ids without leaving gaps and stops at the edges", () => {
    assert.deepEqual(moveId([1, 2, 3], 2, "up"), [2, 1, 3]);
    assert.deepEqual(moveId([1, 2, 3], 3, "down"), [1, 2, 3]);
    assert.deepEqual(moveId([1, 2, 3], 9, "up"), [1, 2, 3]);
    assert.equal(nextSortOrder([{ sort_order: 4 }, { sort_order: 1 }]), 5);
  });
});

describe("genre pagination and copy", () => {
  it("clamps the page into range", () => {
    const items = Array.from({ length: 30 }, (_, i) => i);
    assert.deepEqual(paginate(items, 1, 24).items.length, 24);
    assert.equal(paginate(items, 99, 24).page, 2);
    assert.equal(paginate(items, 0, 24).page, 1);
    assert.equal(paginate([], 5, 24).pages, 1);
  });

  it("prefers the admin SEO copy and falls back to generated text", () => {
    const custom = genrePageCopy({ name: "Action", seo_title: "หนังแอคชั่นมันส์ ๆ", seo_description: "คำอธิบาย" }, "ChemStream+", 9);
    assert.equal(custom.title, "หนังแอคชั่นมันส์ ๆ");
    assert.equal(custom.description, "คำอธิบาย");
    const auto = genrePageCopy({ name: "Action", seo_title: "", seo_description: "" }, "ChemStream+", 9);
    assert.equal(auto.title, "ดูAction พากย์ไทย/ซับไทย HD");
    assert.match(auto.description, /รวมAction 9 เรื่อง/);
  });
});

describe("genrePageParamSchema", () => {
  it("accepts a real page number from a query string", () => {
    assert.equal(genrePageParamSchema.parse("3"), 3);
    assert.equal(genrePageParamSchema.parse(2), 2);
  });

  it("falls back to page 1 for junk, zero, negatives and overflow", () => {
    for (const value of ["abc", "", "0", "-4", "1e9", "2.5", null]) {
      assert.equal(genrePageParamSchema.parse(value), undefined);
    }
  });
});
