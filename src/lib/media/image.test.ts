import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { detectImage, stripImageMetadata } from "./image.ts";

function jpegWithExif(): Buffer {
  const app1Payload = Buffer.concat([Buffer.from("Exif", "ascii"), Buffer.from([0, 0])]);
  const app1 = Buffer.alloc(4 + app1Payload.length);
  app1[0] = 0xff;
  app1[1] = 0xe1;
  app1.writeUInt16BE(2 + app1Payload.length, 2);
  app1Payload.copy(app1, 4);
  const app0 = Buffer.from([0xff, 0xe0, 0x00, 0x04, 0x00, 0x00]);
  return Buffer.concat([Buffer.from([0xff, 0xd8]), app1, app0, Buffer.from([0xff, 0xd9])]);
}

function pngChunk(type: string, data: Buffer): Buffer {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, "ascii");
  return Buffer.concat([head, data, Buffer.alloc(4)]);
}

function pngWithExif(): Buffer {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  return Buffer.concat([
    signature,
    pngChunk("IHDR", Buffer.alloc(13)),
    pngChunk("eXIf", Buffer.from("Exif data", "ascii")),
    pngChunk("tEXt", Buffer.from("XML:com.adobe.xmp\u0000payload", "latin1")),
    pngChunk("IDAT", Buffer.from([1, 2, 3])),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

function gifWithComment(): Buffer {
  return Buffer.concat([
    Buffer.from("GIF89a", "ascii"),
    Buffer.from([0x21, 0xfe, 0x05]),
    Buffer.from("hello", "ascii"),
    Buffer.from([0x00, 0x3b]),
  ]);
}

describe("stripImageMetadata", () => {
  it("removes a JPEG Exif APP1 segment and keeps the image markers", () => {
    const input = jpegWithExif();
    assert.equal(detectImage(input), "jpeg");
    const out = stripImageMetadata(input);
    assert.equal(out.kind, "jpeg");
    assert.equal(out.removed, 1);
    assert.equal(out.data.includes(Buffer.from("Exif", "ascii")), false);
    assert.equal(out.data[0], 0xff);
    assert.equal(out.data[1], 0xd8);
    assert.equal(out.data[out.data.length - 2], 0xff);
    assert.equal(out.data[out.data.length - 1], 0xd9);
  });

  it("removes PNG eXIf and XMP text chunks", () => {
    const out = stripImageMetadata(pngWithExif());
    assert.equal(out.kind, "png");
    assert.equal(out.removed, 2);
    const text = out.data.toString("latin1");
    assert.equal(text.includes("eXIf"), false);
    assert.equal(text.includes("XML:com.adobe.xmp"), false);
    assert.ok(text.includes("IHDR"));
    assert.ok(text.includes("IDAT"));
    assert.ok(text.includes("IEND"));
  });

  it("removes a GIF comment extension", () => {
    const out = stripImageMetadata(gifWithComment());
    assert.equal(out.kind, "gif");
    assert.equal(out.removed, 1);
    assert.equal(out.data.toString("latin1").includes("hello"), false);
    assert.equal(out.data.toString("latin1").endsWith(";"), true);
  });

  it("returns an unknown file untouched", () => {
    const input = Buffer.from("not an image");
    const out = stripImageMetadata(input);
    assert.equal(out.kind, "unknown");
    assert.equal(out.removed, 0);
    assert.equal(out.data.equals(input), true);
  });
});
