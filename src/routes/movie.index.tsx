import { createFileRoute, notFound, redirect } from "@tanstack/react-router";
import { SeoCatalogPage } from "@/components/seo/SeoSite";
import { absoluteUrl } from "@/lib/seo/config";
import { breadcrumbJsonLd } from "@/lib/seo/jsonld";
import { buildPageMeta, composeTitle } from "@/lib/seo/meta";
import { isSeriesKind } from "@/lib/seo/paths";
import { legacyTarget, lookupTitleById } from "@/lib/seo/route-logic";
import { getSeoCatalogFn } from "@/lib/seo/seo-fns";

type LegacySearch = { id?: number; ep?: number };

function positiveInt(value: unknown): number | undefined {
  const n = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
  return Number.isInteger(n) && n > 0 ? n : undefined;
}

export const Route = createFileRoute("/movie/")({
  validateSearch: (search: Record<string, unknown>): LegacySearch => ({
    id: positiveInt(search.id),
    ep: positiveInt(search.ep),
  }),
  loaderDeps: ({ search }) => ({ id: search.id, ep: search.ep }),
  loader: async ({ deps }) => {
    const seo = await getSeoCatalogFn();
    // Legacy /movie?id=xx → 301 to canonical slug URL.
    if (deps.id) {
      const title = lookupTitleById(seo, deps.id);
      if (!title) throw notFound();
      throw redirect({ href: legacyTarget(title, deps.ep), statusCode: 301 });
    }
    const movies = seo.titles.filter((t) => !isSeriesKind(t.kind));
    return {
      movies,
      categories: seo.categories,
      config: seo.config,
    };
  },
  head: ({ loaderData }) => {
    if (!loaderData) return { meta: [] };
    const { movies, config } = loaderData;
    const canonical = absoluteUrl(config.siteUrl, "/movie");
    return buildPageMeta(
      {
        title: composeTitle("ดูหนังทั้งหมด พากย์ไทย/ซับไทย HD", config.siteName),
        description: `รวมหนังไทย หนังฝรั่ง และการ์ตูน ${movies.length} เรื่อง ดูออนไลน์พากย์ไทย/ซับไทย HD ที่ ${config.siteName} พร้อมเรื่องย่อและปีที่ฉาย`,
        canonical,
        image: config.defaultOgImage,
        imageWidth: 1200,
        imageHeight: 630,
        type: "website",
        siteName: config.siteName,
        gscToken: config.gscToken,
        extraRobots: "max-image-preview:large",
        preloadImage: movies[0] ? absoluteUrl(config.siteUrl, movies[0].poster || "/og.jpg") : undefined,
        jsonLd: [
          breadcrumbJsonLd([
            { name: "หน้าแรก", url: `${config.siteUrl}/` },
            { name: "หนัง", url: canonical },
          ]),
        ],
      },
      { defaultOgImage: config.defaultOgImage },
    );
  },
  component: MoviesIndex,
});

function MoviesIndex() {
  const data = Route.useLoaderData();
  return (
    <SeoCatalogPage
      siteName={data.config.siteName}
      categories={data.categories}
      heading="ดูหนังทั้งหมด พากย์ไทย/ซับไทย HD"
      intro={<p>รวมหนังทุกเรื่องในคลัง ทั้งหนังไทย หนังต่างประเทศ และการ์ตูน เลือกดูเรื่องย่อ ปีที่ฉาย และตอนทั้งหมดได้จากหน้ารายละเอียด</p>}
      titles={data.movies}
      breadcrumb={[
        { name: "หน้าแรก", href: "/" },
        { name: "หนัง", href: "/movie" },
      ]}
    />
  );
}
