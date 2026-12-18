import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  OG_HEIGHT,
  OG_WIDTH,
  OG_MAX_BYTES,
  composeOgTitle,
  fitPosterPanel,
  isCaptionRenderable,
  ogMediaKind,
  ogPublicPath,
  ogServeUrl,
  ogCardName,
  ogStorageKey,
  pickQuality,
  posterTooSmall,
  resolveOgImageChain,
  sanitizeOriginalTitle,
  wrapCaption,
} from "./og-core.ts";

describe("og card paths", () => {
  it("stores a deterministic relative key per title", () => {
    assert.equal(ogStorageKey("movie", 12), "og/movie-12.jpg");
    assert.equal(ogStorageKey("series", "seoul-nights"), "og/series-seoul-nights.jpg");
  });

  it("refuses ids that would escape the folder", () => {
    assert.equal(ogStorageKey("movie", "../etc/passwd"), "og/movie-etcpasswd.jpg");
    assert.equal(ogStorageKey("movie", ""), "");
  });

  it("adds a version only after the first rebuild", () => {
    assert.equal(ogPublicPath("og/movie-12.jpg", 0), "og/movie-12.jpg");
    assert.equal(ogPublicPath("og/movie-12.jpg", 3), "og/movie-12.jpg?v=3");
  });

  it("serves from its own cacheable route", () => {
    assert.equal(ogServeUrl("og/movie-12.jpg", 2), "/og/movie-12.jpg?v=2");
    assert.equal(ogServeUrl("", 1), "");
  });

  it("only accepts generated card names", () => {
    assert.equal(ogCardName("movie-12.jpg"), "movie-12.jpg");
    assert.equal(ogCardName("series-3.jpg"), "series-3.jpg");
    assert.equal(ogCardName("../package.json"), "");
    assert.equal(ogCardName("movie-12.png"), "");
    assert.equal(ogCardName("other-12.jpg"), "");
  });

  it("maps the Thai kind column onto the two card folders", () => {
    assert.equal(ogMediaKind("ซีรี่ย์"), "series");
    assert.equal(ogMediaKind("หนัง"), "movie");
    assert.equal(ogMediaKind(""), "movie");
  });
});

describe("original title hygiene", () => {
  it("trims, collapses whitespace and drops control characters", () => {
    assert.equal(sanitizeOriginalTitle("  Crash\u0000 Landing \n on You "), "Crash Landing on You");
  });

  it("caps at 200 characters", () => {
    assert.equal(Array.from(sanitizeOriginalTitle("ก".repeat(300))).length, 200);
  });

  it("builds the og:title with the original title and year", () => {
    assert.equal(
      composeOgTitle({ title: "ซีรีส์โปรด", originalTitle: "Crash Landing on You", year: 2019 }),
      "ซีรีส์โปรด (Crash Landing on You, 2019)",
    );
  });

  it("leaves the title untouched when there is no original title", () => {
    assert.equal(composeOgTitle({ title: "ซีรีส์โปรด", originalTitle: "", year: 2019 }), "ซีรีส์โปรด");
  });

  it("keeps the composed line inside the budget", () => {
    const out = composeOgTitle({ title: "ก".repeat(80), originalTitle: "ข".repeat(80), year: 2024, max: 60 });
    assert.equal(Array.from(out).length, 60);
  });
});

describe("og poster geometry", () => {
  it("treats a narrow poster as unusable", () => {
    assert.equal(posterTooSmall(400, 600), true);
    assert.equal(posterTooSmall(600, 900), false);
    assert.equal(posterTooSmall(0, 0), true);
  });

  it("keeps the 2:3 ratio while leaving a shadow margin", () => {
    const panel = fitPosterPanel(1000, 1500);
    assert.equal(panel.height, Math.round(OG_HEIGHT * 0.94));
    assert.equal(panel.width, Math.round(panel.height * (2 / 3)));
  });

  it("keeps a landscape poster inside the card height", () => {
    const panel = fitPosterPanel(1200, 600);
    assert.ok(panel.height <= OG_HEIGHT);
    assert.ok(panel.width > 0);
  });

  it("wraps a long caption to two lines and marks the cut", () => {
    const lines = wrapCaption("ก".repeat(40), 15, 2);
    assert.equal(lines.length, 2);
    assert.ok(lines[1]?.endsWith("…"));
  });

  it("returns no caption for blank text", () => {
    assert.deepEqual(wrapCaption("   ", 20), []);
  });
});

describe("caption glyph coverage", () => {
  it("accepts Thai and Latin", () => {
    assert.equal(isCaptionRenderable("Crash Landing on You"), true);
    assert.equal(isCaptionRenderable("อารมณ์รักย่านเจริญกรุง"), true);
  });

  it("rejects scripts Sarabun cannot draw, so no tofu boxes ship", () => {
    assert.equal(isCaptionRenderable("사랑의 불시착"), false);
    assert.equal(isCaptionRenderable("Crash Landing on You 사랑"), false);
    assert.equal(isCaptionRenderable(""), false);
  });
});

describe("og quality and fallbacks", () => {
  it("keeps the best quality that still fits the byte budget", () => {
    assert.equal(
      pickQuality([
        { quality: 82, bytes: 400_000 },
        { quality: 78, bytes: 280_000 },
      ]),
      78,
    );
  });

  it("falls back to the smallest quality when nothing fits", () => {
    assert.equal(pickQuality([{ quality: 82, bytes: OG_MAX_BYTES * 2 }]), 82);
  });

  it("prefers the generated card, then the poster, then the site default", () => {
    assert.equal(
      resolveOgImageChain({ ogImage: "/og/movie-1.jpg", poster: "/posters/a.jpg", defaultOgImage: "/og.jpg" }),
      "/og/movie-1.jpg",
    );
    assert.equal(resolveOgImageChain({ ogImage: "", poster: "/posters/a.jpg", defaultOgImage: "/og.jpg" }), "/posters/a.jpg");
    assert.equal(resolveOgImageChain({ ogImage: "", poster: "", defaultOgImage: "/og.jpg" }), "/og.jpg");
    assert.equal(resolveOgImageChain({}), "");
  });

  it("documents the card size", () => {
    assert.equal(OG_WIDTH, 1200);
    assert.equal(OG_HEIGHT, 630);
  });
});
