import { resolveSrc, type SubtitleTrack } from "@/lib/media/source";

// Re-exported so existing imports keep working; the rules live in the shared,
// node-free media module.
export { resolveSrc };

export type Episode = {
  no: number;
  dur: string;
  id?: number;
  /** Optional episode name ("ตอนที่ 1" or a custom title). */
  title?: string;
  /** Episode length in whole minutes when set on the row. */
  durationMinutes?: number | null;
  isVip?: boolean;
  isPublished?: boolean;
  /** Direct playback URL for non-SMB sources ("" for on-demand SMB signing). */
  src?: string;
  /** HDD SMB video media source id; signed on demand when the player opens. */
  mediaSourceId?: number | null;
  subtitle?: string;
  sourceType?: "url" | "hdd" | "upload";
  /** Secondary URL the player switches to when the primary fails. */
  fallback?: string;
  /** Subtitle tracks (.vtt) from the episode row. */
  subtitles?: SubtitleTrack[];
};

export type Movie = {
  id: number;
  slug?: string;
  title: string;
  year: number;
  type: "ซีรี่ย์" | "หนัง" | "การ์ตูน";
  region: string;
  cat: string;
  genre: string;
  vip: boolean;
  price: number;
  audio: string[];
  score: number;
  /** Real plays, counted once per viewer per day (see `title_views`). */
  viewCount?: number;
  /** Member rating average (1–5, one decimal) over visible rows only. */
  ratingAvg?: number;
  /** How many members rated the title; 0 means "no score yet". */
  ratingCount?: number;
  poster: string;
  /** Original (foreign) title; drives JSON-LD alternateName and share cards. */
  originalTitle?: string;
  desc: string;
  full: string;
  eps: Episode[];
  parentCat?: string;
  runtime?: string;
  /** 'draft' titles are hidden from members and shown only in the admin desk. */
  status?: string;
};

const eps = (n: number, dur: string): Episode[] =>
  Array.from({ length: n }, (_, i) => ({ no: i + 1, dur }));

export const CATALOG: Movie[] = [
  {
    id: 1,
    title: "Crash Landing on You",
    year: 2019,
    type: "ซีรี่ย์",
    region: "เกาหลี",
    cat: "ซีรี่ย์เกาหลี",
    genre: "Romance",
    vip: true,
    price: 120,
    audio: ["พากย์ไทย", "ซับไทย"],
    score: 9.1,
    poster: "/posters/crash.jpg",
    desc: "เจ้าของบริษัทเฮลิคอปเตอร์ตกในเกาหลีเหนือ แล้วพบรักข้ามเส้นพรมแดน",
    full: "ยูน เซ-รี มหาเศรษฐีสาวชาวเกาหลีใต้ประสบอุบัติเหตุเฮลิคอปเตอร์ตกลงเขตแดนเหนือ และได้รี จอง-ฮยอก นายทหารหนุ่มช่วยชีวิตไว้ ทั้งคู่ต้องปกปิดความจริงท่ามกลางความตึงเครียดสองประเทศ จนความรักก็งอกงามในที่สุด",
    eps: eps(16, "1 ชม. 5 นาที"),
  },
  {
    id: 2,
    title: "หนุมานล้างแค้น",
    year: 2024,
    type: "หนัง",
    region: "ไทย",
    cat: "หนัง",
    genre: "Action",
    vip: false,
    price: 0,
    audio: ["พากย์ไทย", "Original"],
    score: 7.8,
    poster: "/posters/hanuman.jpg",
    desc: "แอ็กชั่นไทยสายเดือด หมัดมวยไทยไม่ยั้ง",
    full: "หนุ่มบ้านนอกเดินทางเข้าเมืองตามหาความจริงเรื่องพ่อ พร้อมมวยไทยล้วน ๆ ที่สาดใส่คู่ต่อสู้ไม่ยั้ง",
    eps: [{ no: 1, dur: "1 ชม. 52 นาที" }],
  },
  {
    id: 3,
    title: "คลินิกป่วนก๊วนหมอ",
    year: 2023,
    type: "ซีรี่ย์",
    region: "จีน",
    cat: "ซีรี่ย์จีน",
    genre: "Comedy",
    vip: false,
    price: 0,
    audio: ["ซับไทย", "Original"],
    score: 8.4,
    poster: "/posters/clinic.jpg",
    desc: "หมอเมืองเล็กกับคดีป่วนประจำวัน",
    full: "คลินิกเล็กในต่างจังหวัด หมอหนุ่มอารมณ์ดี พยาบาลจอมวุ่น และผู้ป่วยสารพัดเรื่อง สร้างเสียงหัวเราะทุกตอน",
    eps: eps(24, "38 นาที"),
  },
  {
    id: 4,
    title: "Dark Forest",
    year: 2025,
    type: "หนัง",
    region: "ฝรั่ง",
    cat: "ซีรี่ย์ฝรั่ง",
    genre: "Thriller",
    vip: true,
    price: 150,
    audio: ["พากย์ไทย", "อังกฤษ"],
    score: 8.9,
    poster: "/posters/forest.jpg",
    desc: "นักสืบตามล่าฆาตกรในป่าต้องสาป",
    full: "นักสืบหญิงเดินลึกเข้าป่าดิบเพื่อไล่รอยฆาตกรต่อเนื่อง แต่ยิ่งใกล้ความจริง เธอยิ่งเชื่อว่าป่าเลือกเหยื่อ ไม่ใช่คนเลือกป่า",
    eps: [{ no: 1, dur: "2 ชม. 8 นาที" }],
  },
  {
    id: 5,
    title: "อารมณ์รักย่านเจริญกรุง",
    year: 2025,
    type: "ซีรี่ย์",
    region: "ไทย",
    cat: "ซีรี่ย์ไทย",
    genre: "Romance",
    vip: false,
    price: 0,
    audio: ["พากย์ไทย"],
    score: 8.0,
    poster: "/posters/yaowarat.jpg",
    desc: "รักสามเหลี่ยมย่านเจริญกรุง",
    full: "ร้านขนมเก่าแก่ย่านเจริญกรุงกลายเป็นจุดตัดของหนุ่มสาวสามคน ระหว่างรัก ความฝัน และการต่อสู้เพื่อรักษาร้านของครอบครัว",
    eps: eps(12, "42 นาที"),
  },
  {
    id: 6,
    title: "Wuxia Sword Master",
    year: 2024,
    type: "หนัง",
    region: "จีน",
    cat: "ซีรี่ย์จีน",
    genre: "Action",
    vip: true,
    price: 100,
    audio: ["พากย์ไทย", "ซับไทย", "Original"],
    score: 8.7,
    poster: "/posters/wuxia.jpg",
    desc: "ดาบคู่บารมีปลุกตำนานยุทธภพ",
    full: "ยอดกระบี่สุดท้ายแห่งสำนักต้องลุกขึ้นสู้อีกครั้ง เมื่อดาบคู่บารมีถูกขโมยไปปลุกปีศาจในตำนาน",
    eps: [{ no: 1, dur: "1 ชม. 46 นาที" }],
  },
  {
    id: 7,
    title: "Seoul Nights",
    year: 2025,
    type: "ซีรี่ย์",
    region: "เกาหลี",
    cat: "ซีรี่ย์เกาหลี",
    genre: "Drama",
    vip: false,
    price: 0,
    audio: ["ซับไทย", "Original"],
    score: 8.6,
    poster: "/posters/seoul.jpg",
    desc: "ก๊วนเพื่อนคืนเทศกาลกรุงโซล",
    full: "สี่เพื่อนสนิทยุค 20s ใช้ชีวิตยามค่ำในกรุงโซล เผชิญงาน ความรัก และความฝันที่ต่างกันสุดขั้ว",
    eps: eps(10, "48 นาที"),
  },
  {
    id: 8,
    title: "Space Drifter",
    year: 2023,
    type: "หนัง",
    region: "ฝรั่ง",
    cat: "ซีรี่ย์ฝรั่ง",
    genre: "Sci-Fi",
    vip: false,
    price: 0,
    audio: ["พากย์ไทย", "อังกฤษ", "Original"],
    score: 7.5,
    poster: "/posters/space.jpg",
    desc: "นักบินเดี่ยวนอกระบบสุริยะ",
    full: "นักบินสัญญาเช่าเก่าต้องซ่อมยานกลางอวกาศเพียงลำพัง กับเสียงวิทยุลึกลับที่ตอบกลับจากด้านมืดของดาวเคราะห์",
    eps: [{ no: 1, dur: "1 ชม. 58 นาที" }],
  },
  {
    id: 9,
    title: "DoraKid Adventures",
    year: 2024,
    type: "การ์ตูน",
    region: "เกาหลี",
    cat: "การ์ตูน",
    genre: "Kids",
    vip: false,
    price: 0,
    audio: ["พากย์ไทย", "Original"],
    score: 8.2,
    poster: "/posters/dora.jpg",
    desc: "หุ่นยนต์เพื่อนซี้กับกลุ่มเด็ก",
    full: "หุ่นยนต์จากอนาคตมาช่วยเด็กชายในละแวกบ้าน ผจญภัยไปทุกตอนจบด้วยของวิเศษ",
    eps: eps(8, "22 นาที"),
  },
];

export const MENU: { h: string; subs: string[] }[] = [
  { h: "ดูหนังออนไลน์", subs: ["หนัง", "ซีรี่ย์ฝรั่ง"] },
  { h: "หมวดหมู่พิเศษ", subs: ["หนังใหม่", "ขอหนัง", "วิธีแก้ดูไม่ได้"] },
  { h: "การ์ตูน", subs: ["การ์ตูน"] },
  { h: "ซีรี่ย์", subs: ["ซีรี่ย์ฝรั่ง", "ซีรี่ย์ไทย", "ซีรี่ย์เกาหลี", "ซีรี่ย์จีน", "ซีรี่ย์เอเชียอื่น ๆ"] },
  { h: "แนวของภาพยนตร์", subs: ["Action", "Romance", "Comedy", "Thriller", "Sci-Fi", "Drama", "Kids"] },
];

const GENRES = new Set(["Action", "Romance", "Comedy", "Thriller", "Sci-Fi", "Drama", "Kids"]);

export function movieById(list: Movie[], id: number): Movie | undefined {
  return list.find((m) => m.id === id);
}

export function matchesCat(m: Movie, cat: string): boolean {
  if (cat === "ทั้งหมด") return true;
  if (cat === "หนังใหม่") return m.year >= 2024;
  if (GENRES.has(cat)) return m.genre === cat;
  if (cat === "หนัง") return m.type === "หนัง" || m.cat === "หนัง";
  if (cat === "ซีรี่ย์เอเชียอื่น ๆ") {
    return m.type === "ซีรี่ย์" && !["ไทย", "เกาหลี", "จีน", "ฝรั่ง"].includes(m.region);
  }
  return m.cat === cat;
}

export type Filters = { cat: string; genre: string; score: string; year: string };

export const DEFAULT_FILTERS: Filters = {
  cat: "ทั้งหมด",
  genre: "ทั้งหมด",
  score: "0",
  year: "ทั้งหมด",
};

export function filterMovies(
  list: Movie[],
  browse: string | null,
  filters: Filters,
  query: string,
): Movie[] {
  const q = query.trim().toLowerCase();
  return list.filter((m) => {
    if (browse && !matchesCat(m, browse)) return false;
    if (filters.cat !== "ทั้งหมด" && m.cat !== filters.cat) return false;
    if (filters.genre !== "ทั้งหมด" && m.genre !== filters.genre) return false;
    if (m.score < Number(filters.score || 0)) return false;
    if (filters.year !== "ทั้งหมด" && m.year !== Number(filters.year)) return false;
    if (q && !(m.title + m.genre + m.cat + m.desc + m.region).toLowerCase().includes(q)) return false;
    return true;
  });
}

export const LIBRARY_OPTIONS = ["หนัง", "ซีรี่ย์ฝรั่ง", "ซีรี่ย์ไทย", "ซีรี่ย์เกาหลี", "ซีรี่ย์จีน", "ซีรี่ย์เอเชียอื่น ๆ", "การ์ตูน"];
export const PARENT_OPTIONS = ["ดูหนังออนไลน์", "ซีรี่ย์", "การ์ตูน", "หมวดหมู่พิเศษ"];
export const GENRE_OPTIONS = ["Action", "Romance", "Comedy", "Thriller", "Sci-Fi", "Drama", "Kids"];
export const KIND_OPTIONS = ["หนัง", "ซีรี่ย์", "การ์ตูน"];
export const GENRE_LIST = ["ทั้งหมด", ...new Set(CATALOG.map((m) => m.genre))];
export const YEARS = ["ทั้งหมด", ...new Set(CATALOG.map((m) => String(m.year)))].sort((a, b) =>
  a === "ทั้งหมด" ? -1 : b === "ทั้งหมด" ? 1 : Number(b) - Number(a),
);
