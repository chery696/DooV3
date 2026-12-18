import { createFileRoute } from "@tanstack/react-router";
import { SeoCatalogPage } from "@/components/seo/SeoSite";
import { absoluteUrl } from "@/lib/seo/config";
import { buildPageMeta, composeTitle } from "@/lib/seo/meta";
import { categoryPath } from "@/lib/seo/paths";
import { searchInCatalog } from "@/lib/seo/route-logic";
import { getSeoCatalogFn } from "@/lib/seo/seo-fns";

type SearchParams = { q?: string };

function pickQuery(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const clean = value.trim().slice(0, 100);
  return clean || undefined;
}

export const Route = createFileRoute("/search")({
  validateSearch: (search: Record<string, unknown>): SearchParams => ({
    q: pickQuery(search.q),
  }),
  loaderDeps: ({ search }) => ({ q: search.q ?? "" }),
  loader: async ({ deps }) => {
    const seo = await getSeoCatalogFn();
    return {
      q: deps.q,
      results: searchInCatalog(seo, deps.q),
      categories: seo.categories,
      config: seo.config,
    };
  },
  head: ({ loaderData }) => {
    if (!loaderData) return { meta: [] };
    const { q, results, config } = loaderData;
    return buildPageMeta(
      {
        title: composeTitle(q ? `ค้นหา “${q}” หนังและซีรีส์` : "ค้นหาหนังและซีรีส์", config.siteName),
        description: q
          ? `ผลการค้นหา “${q}” พบ ${results.length} เรื่อง ใน ${config.siteName} ดูหนัง ซีรีส์ พากย์ไทย/ซับไทย HD`
          : `ค้นหาหนังและซีรีส์ พากย์ไทย/ซับไทย ที่ ${config.siteName}`,
        canonical: absoluteUrl(config.siteUrl, "/search"),
        image: config.defaultOgImage,
        imageWidth: 1200,
        imageHeight: 630,
        type: "website",
        siteName: config.siteName,
        noindex: true,
        gscToken: config.gscToken,
      },
      { defaultOgImage: config.defaultOgImage },
    );
  },
  component: SearchPage,
});

function SearchPage() {
  const data = Route.useLoaderData();
  return (
    <SeoCatalogPage
      siteName={data.config.siteName}
      categories={data.categories}
      heading={data.q ? `ผลการค้นหา “${data.q}”` : "ค้นหาหนังและซีรีส์"}
      intro={
        <p>
          {data.q
            ? `พบ ${data.results.length} เรื่องที่ตรงกับ “${data.q}” ในคลังหนังและซีรีส์ของเรา`
            : "พิมพ์ชื่อหนัง ซีรีส์ แนว หรือปีที่ฉาย เพื่อค้นหาเรื่องที่ต้องการ"}
        </p>
      }
      noindexNote="หน้านี้ตั้งค่า noindex,follow สำหรับผลการค้นหา เพื่อไม่ให้ข้อความค้นหาซ้ำซ้อนถูกบันทึกในดัชนีของ Google"
      searchQuery={data.q}
      titles={data.results}
      breadcrumb={[
        { name: "หน้าแรก", href: "/" },
        { name: "ค้นหา", href: "/search" },
      ]}
      relatedLinks={data.categories.map((c) => ({ name: c.name, href: categoryPath(c.name) }))}
    />
  );
}
