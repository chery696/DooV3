import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { buildTitleHead } from "../seo/title-head.ts";
import { searchInCatalog } from "../seo/route-logic.ts";
import type { SeoTitle } from "../seo/model.ts";
import type { TitleRouteData } from "../seo/title-types.ts";

function makeTitle(over: Partial<SeoTitle> = {}): SeoTitle {
  return {
    id: 7,
    slug: "seoul-nights",
    title: "คืนเหน็บหนาวที่โซล",
    originalTitle: "Seoul Nights",
    year: 2024,
    kind: "ซีรี่ย์",
    region: "เกาหลี",
    cat: "ซีรี่ย์เกาหลี",
    parentCat: "",
    genre: "Romance",
    audio: ["พากย์ไทย", "ซับไทย"],
    score: 8.2,
    poster: "/posters/seoul.jpg",
    ogImage: "",
    ogImageVersion: 0,
    blurb: "",
    synopsis: "เรื่องย่อ",
    runtime: "60 นาที",
    status: "published",
    createdAt: null,
    updatedAt: null,
    episodes: [
      { id: 1, no: 1, slug: "ep-1", title: "ตอนที่ 1", dur: "60 นาที", durationMinutes: 60, isPublished: true, subtitleLangs: [], updatedAt: null },
      { id: 2, no: 2, slug: "ep-2", title: "ตอนที่ 2", dur: "60 นาที", durationMinutes: 60, isPublished: true, subtitleLangs: [], updatedAt: null },
    ],
    ...over,
  };
}

function makeData(over: Partial<TitleRouteData> = {}, title: Partial<SeoTitle> = {}): TitleRouteData {
  const built = makeTitle(title);
  return {
    title: built,
    episode: built.episodes[0] as TitleRouteData["episode"],
    epNo: 1,
    canonical: "https://chemstream.test/series/seoul-nights",
    canonicalPath: "/series/seoul-nights",
    catalog: [],
    related: [],
    popular: [],
    categories: [],
    config: {
      siteUrl: "https://chemstream.test",
      siteName: "ChemStream+",
      defaultOgImage: "https://chemstream.test/og.jpg",
      gscToken: "",
      logoUrl: "",
    },
    ...over,
  };
}

const metaOf = (head: ReturnType<typeof buildTitleHead>, key: string) => {
  for (const entry of head.meta) {
    if ("content" in entry && (("property" in entry && entry.property === key) || ("name" in entry && entry.name === key))) {
      return entry.content;
    }
  }
  return undefined;
};

const titleOf = (head: ReturnType<typeof buildTitleHead>) =>
  head.meta.find((m) => "title" in m)?.title ?? "";

describe("original title in search", () => {
  it("matches a query typed in the original language", () => {
    const catalog = { titles: [makeTitle()], categories: [], updatedAt: null } as unknown as Parameters<
      typeof searchInCatalog
    >[0];
    assert.equal(searchInCatalog(catalog, "seoul").length, 1);
    assert.equal(searchInCatalog(catalog, "โซล").length, 1);
    assert.equal(searchInCatalog(catalog, "nothing-here").length, 0);
  });
});

describe("share card in the page head", () => {
  it("puts the Thai name plus the original title in og:title only", () => {
    const head = buildTitleHead(makeData());
    assert.equal(metaOf(head, "og:title"), "คืนเหน็บหนาวที่โซล (Seoul Nights, 2024)");
    assert.match(titleOf(head), /คืนเหน็บหนาวที่โซล/);
    assert.ok(!titleOf(head).includes("Seoul Nights"), "<title> keeps the Thai name only");
  });

  it("leaves og:title as the plain title when there is no original title", () => {
    const head = buildTitleHead(makeData({}, { originalTitle: "" }));
    assert.equal(metaOf(head, "og:title"), "คืนเหน็บหนาวที่โซล");
  });

  it("uses the generated card with its version as og:image", () => {
    const head = buildTitleHead(makeData({}, { ogImage: "og/series-7.jpg", ogImageVersion: 4 }));
    assert.equal(metaOf(head, "og:image"), "https://chemstream.test/og/series-7.jpg?v=4");
    assert.equal(metaOf(head, "og:image:width"), "1200");
    assert.equal(metaOf(head, "og:image:height"), "630");
  });

  it("falls back to the poster, then the site default", () => {
    const poster = buildTitleHead(makeData({}, { ogImage: "" }));
    assert.equal(metaOf(poster, "og:image"), "https://chemstream.test/posters/seoul.jpg");
    const fallback = buildTitleHead(makeData({}, { ogImage: "", poster: "" }));
    assert.equal(metaOf(fallback, "og:image"), "https://chemstream.test/og.jpg");
  });

  it("declares 1200x630 only for a real card, never for a poster", () => {
    const card = buildTitleHead(makeData({}, { ogImage: "og/movie-9.jpg", ogImageVersion: 2 }));
    assert.equal(metaOf(card, "og:image:width"), "1200");
    assert.equal(metaOf(card, "og:image:height"), "630");
    const poster = buildTitleHead(makeData({}, { ogImage: "" }));
    assert.equal(metaOf(poster, "og:image:width"), undefined);
    assert.equal(metaOf(poster, "og:image:height"), undefined);
  });

  it("adds alternateName to JSON-LD only when an original title exists", () => {
    const withOriginal = buildTitleHead(makeData());
    const script = withOriginal.scripts[0]?.children ?? "";
    assert.match(script, /"alternateName":"Seoul Nights"/);
    const without = buildTitleHead(makeData({}, { originalTitle: "" }));
    assert.ok(!(without.scripts[0]?.children ?? "").includes("alternateName"));
  });

  it("escapes a hostile original title everywhere it appears", () => {
    const head = buildTitleHead(makeData({}, { originalTitle: "</script><script>alert(1)</script>" }));
    const script = head.scripts[0]?.children ?? "";
    assert.ok(!script.includes("</script>"), "JSON-LD must not contain a raw closing script tag");
    assert.ok(script.includes("\\u003c"), "JSON-LD escapes < as \\u003c");
    const ogTitle = metaOf(head, "og:title") ?? "";
    assert.ok(ogTitle.includes("<script>"), "the text is kept as data for the renderer to escape");
  });
});
