import { createFileRoute, notFound, redirect } from "@tanstack/react-router";
import { ChemApp } from "@/chemstream/ChemApp";
import { getCatalog, getFeaturedItems } from "@/chemstream/api";
import { SeoDiscoveryBlock } from "@/components/seo/SeoSite";
import { absoluteUrl } from "@/lib/seo/config";
import { HOME_PAGE_SIZE } from "@/lib/seo/feeds";
import { organizationJsonLd, websiteJsonLd } from "@/lib/seo/jsonld";
import { buildPageMeta, composeTitle } from "@/lib/seo/meta";
import { paginateTitles, sortNewestTitles, sortPopularTitles } from "@/lib/seo/catalog-lists";
import { legacyTarget, lookupTitleById } from "@/lib/seo/route-logic";
import { getSeoCatalogFn } from "@/lib/seo/seo-fns";

type HomeSearch = {
  id?: number;
  ep?: number;
  q?: string;
  sort?: string;
  filter?: string;
  cat?: string;
  genre?: string;
  year?: string;
};

function pick(value: unknown, max = 120): string | undefined {
  if (typeof value !== "string") return undefined;
  const clean = value.trim();
  return clean ? clean.slice(0, max) : undefined;
}

function positive(value: unknown): number | undefined {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : undefined;
}

export const Route = createFileRoute("/")({
  validateSearch: (search: Record<string, unknown>): HomeSearch => ({
    id: positive(search.id),
    ep: positive(search.ep),
    q: pick(search.q, 100),
    sort: pick(search.sort, 40),
    filter: pick(search.filter, 40),
    cat: pick(search.cat, 60),
    genre: pick(search.genre, 60),
    year: pick(search.year, 10),
  }),
  loaderDeps: ({ search }) => ({
    id: search.id,
    ep: search.ep,
    q: search.q ?? "",
    sort: search.sort ?? "",
    filter: search.filter ?? "",
    cat: search.cat ?? "",
    genre: search.genre ?? "",
    year: search.year ?? "",
  }),
  loader: async ({ deps }) => {
    const [catalog, seoCatalog, featured] = await Promise.all([
      getCatalog(),
      getSeoCatalogFn(),
      getFeaturedItems(),
    ]);
    // Legacy /?id=xx → 301 to canonical slug URL.
    if (deps.id) {
      const found = lookupTitleById(seoCatalog, deps.id);
      if (!found) throw notFound();
      throw redirect({ href: legacyTarget(found, deps.ep), statusCode: 301 });
    }
    const newestAll = sortNewestTitles(seoCatalog.titles);
    const { items, totalPages } = paginateTitles(newestAll, 1, HOME_PAGE_SIZE);
    const hasFilter = Boolean(deps.q || deps.sort || deps.filter || deps.cat || deps.genre || deps.year);
    return {
      catalog,
      featured: featured.items,
      seo: {
        ...seoCatalog.config,
        // LCP preload must point at the image the first carousel card renders.
        // Kept same-origin (relative) so a dev SITE_URL can never preload a dead host.
        heroPoster: featured.items[0]?.poster || catalog[0]?.poster || newestAll[0]?.poster || "/og.jpg",
        categories: seoCatalog.categories,
        totalTitles: seoCatalog.titles.length,
        pageTitles: items,
        newest: newestAll.slice(0, 8),
        popular: sortPopularTitles(seoCatalog.titles).slice(0, 8),
        totalPages,
      },
      noindex: hasFilter,
      query: deps.q,
    };
  },
  head: ({ loaderData }) => {
    if (!loaderData) return { meta: [] };
    const { seo, noindex, query } = loaderData;
    const ctx = { siteUrl: seo.siteUrl, siteName: seo.siteName, logoUrl: seo.logoUrl };
    const main = query
      ? `ผลการค้นหา “${query}” หนังและซีรีส์`
      : noindex
        ? "ตัวกรองหนังและซีรีส์"
        : "ดูหนัง ซีรีส์ พากย์ไทย/ซับไทย HD";
    const description = query
      ? `ผลการค้นหา “${query}” ใน ${seo.siteName} พบหนังและซีรีส์พากย์ไทย/ซับไทย ดูออนไลน์ชัด HD`
      : `ดูหนังและซีรีส์ พากย์ไทย/ซับไทย ฟรี HD ที่ ${seo.siteName} รวม ${seo.totalTitles} เรื่อง ทั้งหนังไทย ซีรีส์เกาหลี ซีรีส์จีน ซีรีย์ฝรั่ง และการ์ตูน พร้อมเรื่องย่อและตอนครบ`;
    return buildPageMeta(
      {
        title: composeTitle(main, seo.siteName),
        description,
        canonical: absoluteUrl(seo.siteUrl, "/"),
        image: seo.defaultOgImage,
        imageWidth: 1200,
        imageHeight: 630,
        type: "website",
        siteName: seo.siteName,
        noindex,
        rssUrl: absoluteUrl(seo.siteUrl, "/rss.xml"),
        preloadImage: seo.heroPoster,
        gscToken: seo.gscToken,
        extraRobots: "max-image-preview:large",
        jsonLd: [websiteJsonLd(ctx), organizationJsonLd(ctx)],
      },
      { defaultOgImage: seo.defaultOgImage },
    );
  },
  component: Home,
});

function Home() {
  const { catalog, seo, featured } = Route.useLoaderData();
  return (
    <>
      <ChemApp initialCatalog={catalog} initialFeatured={featured} />
      <SeoDiscoveryBlock
        titles={seo.pageTitles}
        categories={seo.categories}
        page={1}
        totalPages={seo.totalPages}
        newest={seo.newest}
        popular={seo.popular}
      />
    </>
  );
}
