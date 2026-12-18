import { createFileRoute, notFound } from "@tanstack/react-router";
import { SeoCatalogPage } from "@/components/seo/SeoSite";
import { absoluteUrl } from "@/lib/seo/config";
import { breadcrumbJsonLd } from "@/lib/seo/jsonld";
import { buildPageMeta, composeTitle } from "@/lib/seo/meta";
import { categoryPath } from "@/lib/seo/paths";
import { sortPopularTitles } from "@/lib/seo/catalog-lists";
import { findCategoryInCatalog, resolveCategorySlugParam } from "@/lib/seo/route-logic";
import { getSeoCatalogFn } from "@/lib/seo/seo-fns";

export const Route = createFileRoute("/category/$slug")({
  loader: async ({ params }) => {
    const seo = await getSeoCatalogFn();
    const category = findCategoryInCatalog(seo, resolveCategorySlugParam(params.slug));
    if (!category) throw notFound();
    const canonicalPath = categoryPath(category.name);
    return {
      category,
      categories: seo.categories,
      popular: sortPopularTitles(seo.titles).slice(0, 8),
      canonical: absoluteUrl(seo.config.siteUrl, canonicalPath),
      config: seo.config,
    };
  },
  head: ({ loaderData }) => {
    if (!loaderData) return { meta: [] };
    const { category, canonical, config } = loaderData;
    const names = category.titles.slice(0, 3).map((t) => `${t.title} (${t.year})`).join(", ");
    return buildPageMeta(
      {
        title: composeTitle(`ดู${category.name} พากย์ไทย/ซับไทย HD`, config.siteName),
        description: `รวม${category.name} ${category.titles.length} เรื่อง ดูออนไลน์ พากย์ไทย/ซับไทย ชัด HD ที่ ${config.siteName}${names ? ` เช่น ${names}` : ""}`,
        canonical,
        image: config.defaultOgImage,
        imageWidth: 1200,
        imageHeight: 630,
        type: "website",
        siteName: config.siteName,
        preloadImage: absoluteUrl(config.siteUrl, category.titles[0]?.poster || "/og.jpg"),
        gscToken: config.gscToken,
        extraRobots: "max-image-preview:large",
        jsonLd: [
          breadcrumbJsonLd([
            { name: "หน้าแรก", url: `${config.siteUrl}/` },
            { name: category.name, url: canonical },
          ]),
        ],
      },
      { defaultOgImage: config.defaultOgImage },
    );
  },
  headers: ({ loaderData }) =>
    loaderData
      ? {
          "Cache-Control": "public, max-age=600, stale-while-revalidate=1200",
          ETag: `W/"category-${loaderData.category.titles.map((t) => t.id).join(".")}-${loaderData.category.titles.length}"`,
        }
      : undefined,
  component: CategoryPage,
});

function CategoryPage() {
  const data = Route.useLoaderData();
  const { category } = data;
  return (
    <SeoCatalogPage
      siteName={data.config.siteName}
      categories={data.categories}
      heading={`ดู${category.name} พากย์ไทย/ซับไทย HD`}
      intro={
        <p>
          รวม{category.name}ทั้งหมด {category.titles.length} เรื่อง ที่ {data.config.siteName} ดูออนไลน์ชัดเจน
          พร้อมเรื่องย่อ ปีที่ฉาย แนว และเสียงพากย์/ซับไทย เลือกเรื่องที่ต้องการเพื่อดูรายละเอียดและแชร์ได้ทันที
        </p>
      }
      titles={category.titles}
      breadcrumb={[
        { name: "หน้าแรก", href: "/" },
        { name: category.name, href: categoryPath(category.name) },
      ]}
      relatedLinks={[
        ...data.categories
          .filter((c) => c.slug !== category.slug)
          .map((c) => ({ name: `${c.name} (${c.count})`, href: categoryPath(c.name) })),
        ...data.popular.map((t) => ({
          name: `ยอดนิยม: ${t.title}`,
          href: t.kind === "ซีรี่ย์" ? `/series/${encodeURIComponent(t.slug)}` : `/movie/${encodeURIComponent(t.slug)}`,
        })),
      ]}
    />
  );
}
