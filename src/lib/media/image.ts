/**
 * Remove metadata (EXIF / XMP / Photoshop / GIF comment) from an uploaded
 * cover image before it is stored. Pure and dependency-free.
 *
 * Only the container bytes change: the image itself is copied untouched, so
 * there is no re-encode and no visible quality loss.
 */

export type ImageKind = "jpeg" | "png" | "webp" | "gif" | "unknown";

export type SanitizedImage = { data: Buffer; kind: ImageKind; removed: number };

export function detectImage(buf: Buffer): ImageKind {
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "jpeg";
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return "png";
  }
  if (buf.length >= 12 && buf.toString("ascii", 0, 4) === "RIFF" && buf.toString("ascii", 8, 12) === "WEBP") {
    return "webp";
  }
  if (buf.length >= 6 && buf.toString("ascii", 0, 3) === "GIF") return "gif";
  return "unknown";
}

const isExifApp1 = (payload: Buffer) =>
  payload.length >= 6 && payload.toString("ascii", 0, 4) === "Exif";

const isXmpApp1 = (payload: Buffer) =>
  payload.length >= 28 && payload.toString("ascii", 0, 28) === "http://ns.adobe.com/xap/1.0/";

const isPhotoshopApp13 = (payload: Buffer) =>
  payload.length >= 13 && payload.toString("ascii", 0, 13) === "Photoshop 3.0";

function stripJpeg(buf: Buffer): SanitizedImage {
  const out: Buffer[] = [buf.subarray(0, 2)];
  let offset = 2;
  let removed = 0;
  while (offset + 3 < buf.length) {
    if (buf[offset] !== 0xff) {
      out.push(buf.subarray(offset));
      return { data: Buffer.concat(out), kind: "jpeg", removed };
    }
    let markerEnd = offset + 1;
    while (markerEnd < buf.length && buf[markerEnd] === 0xff) markerEnd += 1;
    const marker = buf[markerEnd];
    if (marker === undefined) break;
    // Start of scan (or end of image): the rest is entropy-coded data.
    if (marker === 0xda || marker === 0xd9) {
      out.push(buf.subarray(offset));
      return { data: Buffer.concat(out), kind: "jpeg", removed };
    }
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      out.push(buf.subarray(offset, markerEnd + 1));
      offset = markerEnd + 1;
      continue;
    }
    const length = buf.readUInt16BE(markerEnd + 1);
    const segmentEnd = markerEnd + 1 + length;
    if (length < 2 || segmentEnd > buf.length) {
      out.push(buf.subarray(offset));
      return { data: Buffer.concat(out), kind: "jpeg", removed };
    }
    const payload = buf.subarray(markerEnd + 3, segmentEnd);
    const drop =
      (marker === 0xe1 && (isExifApp1(payload) || isXmpApp1(payload))) ||
      (marker === 0xed && isPhotoshopApp13(payload));
    if (drop) removed += 1;
    else out.push(buf.subarray(offset, segmentEnd));
    offset = segmentEnd;
  }
  out.push(buf.subarray(offset));
  return { data: Buffer.concat(out), kind: "jpeg", removed };
}

const PNG_META_CHUNKS = new Set(["eXIf"]);

function stripPng(buf: Buffer): SanitizedImage {
  const out: Buffer[] = [buf.subarray(0, 8)];
  let offset = 8;
  let removed = 0;
  while (offset + 12 <= buf.length) {
    const length = buf.readUInt32BE(offset);
    const type = buf.toString("ascii", offset + 4, offset + 8);
    const end = offset + 12 + length;
    if (end > buf.length) break;
    const data = buf.subarray(offset + 8, offset + 8 + length);
    const keyword = data.toString("latin1", 0, Math.min(data.length, 40));
    const xmpText = keyword.startsWith("XML:com.adobe.xmp");
    if (PNG_META_CHUNKS.has(type) || ((type === "tEXt" || type === "iTXt" || type === "zTXt") && xmpText)) {
      removed += 1;
    } else {
      out.push(buf.subarray(offset, end));
    }
    offset = end;
    if (type === "IEND") break;
  }
  if (offset < buf.length) out.push(buf.subarray(offset));
  return { data: Buffer.concat(out), kind: "png", removed };
}

const WEBP_META_CHUNKS = new Set(["EXIF", "XMP "]);

function stripWebp(buf: Buffer): SanitizedImage {
  const out: Buffer[] = [buf.subarray(0, 12)];
  const body: Buffer[] = [];
  let offset = 12;
  let removed = 0;
  while (offset + 8 <= buf.length) {
    const fourcc = buf.toString("ascii", offset, offset + 4);
    const length = buf.readUInt32LE(offset + 4);
    const end = offset + 8 + length + (length % 2);
    if (end > buf.length) break;
    if (WEBP_META_CHUNKS.has(fourcc)) removed += 1;
    else body.push(buf.subarray(offset, end));
    offset = end;
  }
  if (offset < buf.length) body.push(buf.subarray(offset));
  const payload = Buffer.concat(body);
  const header = Buffer.from(out[0]);
  header.writeUInt32LE(payload.length + 4, 4);
  const result = Buffer.concat([header, payload]);
  return { data: result, kind: "webp", removed };
}

function stripGif(buf: Buffer): SanitizedImage {
  const out: Buffer[] = [];
  let offset = 0;
  let removed = 0;
  while (offset < buf.length) {
    const byte = buf[offset];
    // Comment extension: 0x21 0xFE, then sub-blocks until a zero length.
    if (byte === 0x21 && buf[offset + 1] === 0xfe) {
      let cursor = offset + 2;
      while (cursor < buf.length && buf[cursor] !== 0) cursor += 1 + buf[cursor];
      cursor += 1;
      removed += 1;
      offset = cursor;
      continue;
    }
    out.push(buf.subarray(offset, offset + 1));
    offset += 1;
    if (byte === 0x3b) break;
  }
  return { data: Buffer.concat(out), kind: "gif", removed };
}

/** Strip metadata from a supported image. Unknown formats are returned as-is. */
export function stripImageMetadata(input: Buffer): SanitizedImage {
  const kind = detectImage(input);
  if (kind === "jpeg") return stripJpeg(input);
  if (kind === "png") return stripPng(input);
  if (kind === "webp") return stripWebp(input);
  if (kind === "gif") return stripGif(input);
  return { data: input, kind, removed: 0 };
}
