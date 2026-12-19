/** Shared shapes returned by the SEO DB queries and consumed by builders. */
export type SeoEpisode = {
  id: number;
  no: number;
  slug: string;
  title: string;
  dur: string;
  durationMinutes: number | null;
  isPublished: boolean;
  subtitleLangs: string[];
  updatedAt: string | null;
};

export type SeoTitle = {
  id: number;
  slug: string;
  title: string;
  originalTitle: string;
  year: number;
  kind: string;
  region: string;
  cat: string;
  parentCat: string;
  genre: string;
  audio: string[];
  score: number;
  /** Real plays (see `title_views`); missing on older fixtures means zero. */
  viewCount?: number;
  /** Member rating average (1–5); 0 when nobody rated yet. */
  ratingAvg?: number;
  /** Number of visible member ratings — JSON-LD only emits a rating above zero. */
  ratingCount?: number;
  poster: string;
  ogImage: string;
  /** Bumped on every rebuild; appended to the card URL to bust caches. */
  ogImageVersion: number;
  blurb: string;
  synopsis: string;
  runtime: string;
  status: string;
  createdAt: string | null;
  updatedAt: string | null;
  episodes: SeoEpisode[];
};

export type CategorySummary = {
  slug: string;
  name: string;
  count: number;
  latestUpdatedAt: string | null;
};
