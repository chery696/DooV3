import { describe, it } from "node:test";
import assert from "node:assert/strict";
import sharp from "sharp";
import { OgSkipError, readPosterSource, renderOgImage } from "./og-render.server.ts";
import { OG_HEIGHT, OG_MAX_BYTES, OG_WIDTH } from "./og-core.ts";

const tinyPoster = async () =>
  sharp({ create: { width: 300, height: 450, channels: 3, background: "#332255" } })
    .jpeg()
    .toBuffer();

const fixturePoster = async () => {
  // A 2:3 poster big enough to pass the 600px gate, built in memory so the test
  // does not depend on the catalog art.
  return sharp({ create: { width: 1000, height: 1500, channels: 3, background: "#4a2f7a" } })
    .composite([{ input: Buffer.from('<svg width="1000" height="1500"><circle cx="500" cy="500" r="300" fill="#8f6bff"/></svg>'), left: 0, top: 0 }])
    .jpeg({ quality: 90 })
    .toBuffer();
};

describe("OG image renderer", () => {
  it("produces a 1200x630 JPEG inside the byte budget", async () => {
    const out = await renderOgImage({
      poster: await fixturePoster(),
      title: "คืนเหน็บหนาวที่โซล",
      originalTitle: "Seoul Nights",
      year: 2024,
      siteName: "ChemStream+",
    });
    const meta = await sharp(out).metadata();
    assert.equal(meta.format, "jpeg");
    assert.equal(meta.width, OG_WIDTH);
    assert.equal(meta.height, OG_HEIGHT);
    assert.ok(out.length <= OG_MAX_BYTES, `card is ${Math.round(out.length / 1024)}KB`);
  });

  it("skips a poster narrower than 600px instead of upscaling it", async () => {
    await assert.rejects(
      renderOgImage({ poster: await tinyPoster(), title: "เล็ก", siteName: "ChemStream+" }),
      (err: Error) => err instanceof OgSkipError,
    );
  });

  it("reports a readable error for a broken poster file", async () => {
    await assert.rejects(
      renderOgImage({
        poster: Buffer.from("not-an-image"),
        title: "พัง",
        siteName: "ChemStream+",
      }),
    );
  });

  it("refuses to read a poster outside public/", async () => {
    await assert.rejects(readPosterSource("/../package.json"), (err: Error) => err instanceof OgSkipError);
  });

  it("reads a real catalog poster", async () => {
    const buffer = await readPosterSource("/posters/crash.jpg");
    assert.ok(buffer.length > 1000);
  });
});
