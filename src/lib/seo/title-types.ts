import type { Movie } from "@/chemstream/catalog";
import type { CategorySummary, SeoEpisode, SeoTitle } from "./model.ts";

export type TitleRouteData = {
  title: SeoTitle;
  episode: SeoEpisode;
  epNo: number;
  canonical: string;
  canonicalPath: string;
  catalog: Movie[];
  related: SeoTitle[];
  popular: SeoTitle[];
  categories: CategorySummary[];
  config: {
    siteUrl: string;
    siteName: string;
    defaultOgImage: string;
    gscToken: string;
    logoUrl: string;
  };
};
