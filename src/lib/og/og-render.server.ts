import { readFile } from "node:fs/promises";
import path from "node:path";
import sharp, { type OverlayOptions } from "sharp";
import {
  OG_HEIGHT,
  OG_MAX_BYTES,
  OG_QUALITY_LADDER,
  OG_WIDTH,
  fitPosterPanel,
  isCaptionRenderable,
  pickQuality,
  posterTooSmall,
  wrapCaption,
} from "./og-core.ts";

export class OgSkipError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "OgSkipError";
  }
}

export type OgRenderInput = {
  poster: Buffer;
  title: string;
  originalTitle?: string;
  year?: number | string | null;
  siteName: string;
};

const FONT_FILES = {
  700: path.join(process.cwd(), "public", "fonts", "sarabun-700.ttf"),
  600: path.join(process.cwd(), "public", "fonts", "sarabun-600.ttf"),
} as const;

/** Pango markup is the only channel into the text layer, so escape it. */
export function escapePango(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

/** Full-card canvas with one blurred rounded rect behind the poster panel. */
function shadowSvg(left: number, top: number, width: number, height: number): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${OG_WIDTH}" height="${OG_HEIGHT}">
  <defs>
    <filter id="s" x="-50%" y="-50%" width="200%" height="200%">
      <feGaussianBlur stdDeviation="14"/>
    </filter>
  </defs>
  <rect x="${left}" y="${top + 10}" width="${width}" height="${height}" rx="18"
        fill="#000000" fill-opacity="0.55" filter="url(#s)"/>
</svg>`;
}

function gradientSvg(): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${OG_WIDTH}" height="${OG_HEIGHT}">
  <defs>
    <linearGradient id="g" x1="0" y1="0" x2="0" y2="1">
      <stop offset="55%" stop-color="#0b0713" stop-opacity="0"/>
      <stop offset="100%" stop-color="#0b0713" stop-opacity="0.92"/>
    </linearGradient>
  </defs>
  <rect width="${OG_WIDTH}" height="${OG_HEIGHT}" fill="url(#g)"/>
</svg>`;
}

async function textLayer(text: string, size: number, weight: keyof typeof FONT_FILES, width: number) {
  return sharp({
    text: {
      text: `<span foreground="#ffffff">${escapePango(text)}</span>`,
      font: `Sarabun ${size}`,
      fontfile: FONT_FILES[weight],
      rgba: true,
      dpi: 72,
      width,
      align: "left",
      wrap: "word",
    },
  })
    .png()
    .toBuffer();
}

/**
 * Build a 1200x630 share card: a blurred blow-up of the poster as the backdrop,
 * the untouched poster centred at ~600px tall, and a caption strip at the
 * bottom. Text is rendered with the app's own Sarabun files so Thai renders
 * correctly even on a server without system fonts.
 */
export async function renderOgImage(input: OgRenderInput): Promise<Buffer> {
  const meta = await sharp(input.poster).metadata();
  const width = meta.width ?? 0;
  const height = meta.height ?? 0;
  if (posterTooSmall(width, height)) {
    throw new OgSkipError(`โปสเตอร์เล็กเกินไป (${width}x${height}) — ต้องกว้างอย่างน้อย 600px`);
  }

  const panel = fitPosterPanel(width, height);

  const backdrop = await sharp(input.poster)
    .resize(48, 48, { fit: "inside" })
    .blur(1.5)
    .resize(OG_WIDTH, OG_HEIGHT, { fit: "cover", position: "centre" })
    .modulate({ brightness: 0.62, saturation: 0.85 })
    .toBuffer();

  const posterPanel = await sharp(input.poster)
    .resize({ height: panel.height, width: panel.width, fit: "cover", position: "centre" })
    .toBuffer();

  const posterLeft = Math.round((OG_WIDTH - panel.width) / 2);
  const posterTop = Math.round((OG_HEIGHT - panel.height) / 2) - 24;
  const shadow = await sharp(Buffer.from(shadowSvg(posterLeft, posterTop, panel.width, panel.height)))
    .png()
    .toBuffer();

  const layers: OverlayOptions[] = [
    { input: Buffer.from(gradientSvg()), left: 0, top: 0 },
    { input: shadow, left: 0, top: 0 },
    { input: posterPanel, left: posterLeft, top: posterTop },
  ];

  const captionLines = wrapCaption(input.title, 34, 1);
  const caption = captionLines[0] ?? "";
  if (caption) {
    const titlePng = await textLayer(caption, 46, 700, OG_WIDTH - 120);
    const titleMeta = await sharp(titlePng).metadata();
    layers.push({
      input: titlePng,
      left: 60,
      top: OG_HEIGHT - (titleMeta.height ?? 60) - 78,
    });
  }
  const subtitle = [input.originalTitle, input.year ? String(input.year) : ""]
    .map((v) => String(v ?? "").trim())
    .filter((v) => v && (v === String(input.year) || isCaptionRenderable(v)))
    .join(" · ");
  const subText = subtitle || input.siteName;
  const subPng = await textLayer(subText.slice(0, 90), 30, 600, OG_WIDTH - 120);
  layers.push({ input: subPng, left: 60, top: OG_HEIGHT - 66 });

  const brandPng = await textLayer(input.siteName, 26, 600, 300);
  layers.push({ input: brandPng, left: OG_WIDTH - 360, top: 36 });

  const base = await sharp(backdrop).composite(layers).toBuffer();

  const attempts: { quality: number; bytes: number }[] = [];
  let last: Buffer = Buffer.alloc(0);
  for (const quality of OG_QUALITY_LADDER) {
    last = await sharp(base)
      .jpeg({ quality, mozjpeg: true, chromaSubsampling: "4:2:0" })
      .toBuffer();
    attempts.push({ quality, bytes: last.length });
    if (last.length <= OG_MAX_BYTES) break;
  }
  const best = pickQuality(attempts);
  const winner = attempts.find((a) => a.quality === best);
  if (!winner || winner.bytes !== last.length) {
    last = await sharp(base).jpeg({ quality: best, mozjpeg: true }).toBuffer();
  }
  return last;
}

/** Local poster paths are read from public/; remote posters are fetched once. */
export async function readPosterSource(poster: string): Promise<Buffer> {
  const value = String(poster ?? "").trim();
  if (!value) throw new OgSkipError("เรื่องนี้ยังไม่มีโปสเตอร์");
  if (/^https?:\/\//i.test(value)) {
    const res = await fetch(value, { signal: AbortSignal.timeout(15_000) });
    if (!res.ok) throw new Error(`ดาวน์โหลดโปสเตอร์ไม่สำเร็จ (${res.status})`);
    const type = res.headers.get("content-type") ?? "";
    if (type && !type.startsWith("image/")) throw new Error("ลิงก์โปสเตอร์ไม่ใช่รูปภาพ");
    return Buffer.from(await res.arrayBuffer());
  }
  if (value.startsWith("/api/media/hdd")) {
    throw new OgSkipError("โปสเตอร์อยู่ใน HDD — ต้องอัปโหลดเข้า public ก่อนสร้างการ์ด");
  }
  const relative = value.replace(/^\/+/, "").split("?")[0] ?? "";
  const file = path.resolve(process.cwd(), "public", relative);
  if (!file.startsWith(path.resolve(process.cwd(), "public") + path.sep)) {
    throw new OgSkipError("พาธโปสเตอร์ไม่ถูกต้อง");
  }
  try {
    return await readFile(file);
  } catch {
    // No poster on disk is a skip, not a failure: the meta falls back to the
    // site default card and the admin sees why in the panel.
    throw new OgSkipError("ไม่พบไฟล์โปสเตอร์");
  }
}
