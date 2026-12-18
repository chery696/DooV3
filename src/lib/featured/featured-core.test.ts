import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  FEATURED_DESCRIPTION_MAX,
  FEATURED_TITLE_MAX,
  MAX_FEATURED_ITEMS,
  buildFeaturedCards,
  canAddFeatured,
  fallbackCards,
  moveId,
  nextPositions,
  normalizeOverride,
  overrideOrNull,
  sortFeatured,
  toFeaturedCard,
  type FeaturedRow,
  type FeaturedTitleRow,
} from "./featured-core.ts";

function title(overrides: Partial<FeaturedTitleRow> = {}): FeaturedTitleRow {
  return {
    id: 1,
    slug: "crash-landing",
    title: "Crash Landing on You",
    year: 2019,
    kind: "ซีรี่ย์",
    genre: "Romance",
    audio: "พากย์ไทย,ซับไทย",
    score: 9.1,
    poster: "/posters/crash.jpg",
    blurb: "เจ้าของบริษัทเฮลิคอปเตอร์ตกในเกาหลีเหนือ",
    synopsis: "เรื่องย่อเต็ม",
    vip: true,
    runtime: "1 ชม. 5 นาที",
    status: "published",
    episode_count: 16,
    ...overrides,
  };
}

function row(overrides: Partial<FeaturedRow> = {}): FeaturedRow {
  return {
    id: 1,
    media_type: "title",
    media_id: 1,
    position: 0,
    is_active: true,
    custom_title: null,
    custom_description: null,
    ...overrides,
  };
}

describe("featured override text", () => {
  it("collapses whitespace and strips control characters", () => {
    assert.equal(normalizeOverride("  ซีรี่ส์\u0000เกาหลี\nมาใหม่  ", 100), "ซีรี่ส์เกาหลี มาใหม่");
    assert.equal(normalizeOverride("a\tb", 100), "a b");
  });

  it("caps length at the field limit", () => {
    assert.equal(normalizeOverride("x".repeat(500), FEATURED_TITLE_MAX).length, FEATURED_TITLE_MAX);
    assert.equal(
      normalizeOverride("ย".repeat(500), FEATURED_DESCRIPTION_MAX).length,
      FEATURED_DESCRIPTION_MAX,
    );
  });

  it("treats blank input as no override", () => {
    assert.equal(overrideOrNull("   \n ", 100), null);
    assert.equal(overrideOrNull(null, 100), null);
    assert.equal(overrideOrNull("ข้อความ", 100), "ข้อความ");
  });

  it("keeps markup as literal text (rendered escaped by React)", () => {
    const evil = '<script>alert("x")</script>';
    const card = toFeaturedCard(row({ custom_title: evil }), title());
    assert.ok(card);
    assert.equal(card.customTitle, evil);
    assert.equal(card.title, evil);
  });
});

describe("featured ordering and limits", () => {
  it("sorts by position then id and caps at the maximum", () => {
    const rows = [
      row({ id: 2, position: 5 }),
      row({ id: 1, position: 5 }),
      row({ id: 3, position: 1 }),
    ];
    assert.deepEqual(sortFeatured(rows).map((r) => r.id), [3, 1, 2]);
    assert.deepEqual(nextPositions(3), [0, 1, 2]);
    assert.equal(canAddFeatured(MAX_FEATURED_ITEMS - 1), true);
    assert.equal(canAddFeatured(MAX_FEATURED_ITEMS), false);
  });

  it("moves an id up/down and never falls off the ends", () => {
    assert.deepEqual(moveId([1, 2, 3], 2, "up"), [2, 1, 3]);
    assert.deepEqual(moveId([1, 2, 3], 2, "down"), [1, 3, 2]);
    assert.deepEqual(moveId([1, 2, 3], 1, "up"), [1, 2, 3]);
    assert.deepEqual(moveId([1, 2, 3], 3, "down"), [1, 2, 3]);
    assert.deepEqual(moveId([1, 2, 3], 99, "down"), [1, 2, 3]);
  });
});

describe("featured card building", () => {
  it("uses the real title data and the canonical href", () => {
    const cards = buildFeaturedCards([row()], new Map([[1, title()]]));
    assert.equal(cards.length, 1);
    assert.equal(cards[0].title, "Crash Landing on You");
    assert.equal(cards[0].href, "/series/crash-landing");
    assert.deepEqual(cards[0].audio, ["พากย์ไทย", "ซับไทย"]);
    assert.equal(cards[0].vip, true);
  });

  it("prefers the admin override over the title's own text", () => {
    const cards = buildFeaturedCards(
      [row({ custom_title: "ซีรีส์เกาหลีมาใหม่!", custom_description: "ดูได้แล้ววันนี้" })],
      new Map([[1, title()]]),
    );
    assert.equal(cards[0].title, "ซีรีส์เกาหลีมาใหม่!");
    assert.equal(cards[0].description, "ดูได้แล้ววันนี้");
  });

  it("skips inactive rows, drafts and titles that no longer exist", () => {
    const rows = [
      row({ id: 1, media_id: 1, position: 0, is_active: false }),
      row({ id: 2, media_id: 2, position: 1 }),
      row({ id: 3, media_id: 3, position: 2 }),
    ];
    const titles = new Map<number, FeaturedTitleRow>([
      [1, title()],
      [2, title({ id: 2, status: "draft" })],
    ]);
    const cards = buildFeaturedCards(rows, titles);
    assert.deepEqual(cards, []);
  });

  it("falls back to the newest published titles when nothing is featured", () => {
    const cards = fallbackCards([
      title({ id: 5, title: "ใหม่สุด" }),
      title({ id: 6, title: "รองลงมา" }),
      title({ id: 7, title: "ฉบับร่าง", status: "draft" }),
    ]);
    assert.deepEqual(cards.map((c) => c.title), ["ใหม่สุด", "รองลงมา"]);
    assert.equal(cards[0].isFallback, true);
    assert.equal(cards[0].href, "/series/crash-landing");
  });
});
