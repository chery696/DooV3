import { ChemApp } from "@/chemstream/ChemApp";
import type { TitleRouteData } from "@/lib/seo/title-types";
import { SeoTitleIntro } from "./SeoSite";

/** Full interactive watch app + server-rendered SEO lead (h1, synopsis, links, share). */
export function SeoTitlePage({ data }: { data: TitleRouteData }) {
  return (
    <ChemApp
      initialCatalog={data.catalog}
      boot={{ slug: data.title.slug, ep: data.epNo }}
      seoLead={
        <SeoTitleIntro
          title={data.title}
          episode={data.episode}
          canonical={data.canonical}
          siteName={data.config.siteName}
          related={data.related}
          popular={data.popular}
          categories={data.categories}
        />
      }
    />
  );
}
