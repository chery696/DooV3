import { createFileRoute, notFound, redirect } from "@tanstack/react-router";
import { SeoCatalogPage, SeoPagination } from "@/components/seo/SeoSite";
import { absoluteUrl } from "@/lib/seo/config";
import { HOME_PAGE_SIZE } from "@/lib/seo/feeds";
import { breadcrumbJsonLd } from "@/lib/seo/jsonld";
import { buildPageMeta, composeTitle } from "@/lib/seo/meta";
import { paginateTitles, sortNewestTitles } from "@/lib/seo/catalog-lists";
import { categoryPath } from "@/lib/seo/paths";
import { getSeoCatalogFn } from "@/lib/seo/seo-fns";

export const Route = createFileRoute("/page/$page")({
  loader: async ({ params }) => {
    if (!/^\d+$/.test(params.page)) throw notFound();
    const page = Number(params.page);
    if (page === 1) throw redirect({ href: "/", statusCode: 301 });
    if (!Number.isInteger(page) || page < 2) throw notFound();
    const seo = await getSeoCatalogFn();
    const sorted = sortNewestTitles(seo.titles);
    const { items, totalPages } = paginateTitles(sorted, page, HOME_PAGE_SIZE);
    if (page > totalPages) throw notFound();
    const canonicalPath = `/page/${page}`;
    const prevPath = page === 2 ? "/" : `/page/${page - 1}`;
    const nextPath = page < totalPages ? `/page/${page + 1}` : null;
    return {
      page,
      totalPages,
      titles: items,
      newest: sorted.slice(0, 8),
      categories: seo.categories,
      canonical: absoluteUrl(seo.config.siteUrl, canonicalPath),
      prev: absoluteUrl(seo.config.siteUrl, prevPath),
      next: nextPath ? absoluteUrl(seo.config.siteUrl, nextPath) : null,
      config: seo.config,
    };
  },
  head: ({ loaderData }) => {
    if (!loaderData) return { meta: [] };
    const { page, totalPages, titles, canonical, prev, next, config } = loaderData;
    const first = titles[0];
    return buildPageMeta(
      {
        title: composeTitle(`หน้า ${page} ดูหนัง ซีรีส์ พากย์ไทย HD`, config.siteName),
        description: `รายการหนังและซีรีส์หน้า ${page} จากทั้งหมด ${totalPages} หน้า ที่ ${config.siteName} พากย์ไทย/ซับไทย ดูออนไลน์ HD${first ? ` เช่น ${first.title} (${first.year})` : ""}`,
        canonical,
        image: config.defaultOgImage,
        imageWidth: 1200,
        imageHeight: 630,
        type: "website",
        siteName: config.siteName,
        prev,
        next: next ?? undefined,
        preloadImage: first ? absoluteUrl(config.siteUrl, first.poster || "/og.jpg") : undefined,
        gscToken: config.gscToken,
        extraRobots: "max-image-preview:large",
        jsonLd: [
          breadcrumbJsonLd([
            { name: "หน้าแรก", url: `${config.siteUrl}/` },
            { name: `หน้า ${page}`, url: canonical },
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
          ETag: `W/"page-${loaderData.page}-${loaderData.titles.map((t) => t.id).join(".")}"`,
        }
      : undefined,
  component: PageN,
});

function PageN() {
  const data = Route.useLoaderData();
  return (
    <SeoCatalogPage
      siteName={data.config.siteName}
      categories={data.categories}
      heading={`หน้า ${data.page} — หนังและซีรีส์มาใหม่`}
      intro={
        <p>
          รวมรายการหนังและซีรีส์พากย์ไทย/ซับไทยหน้า {data.page} จากทั้งหมด {data.totalPages} หน้า
          เลือกเรื่องที่สนใจเพื่อดูรายละเอียด เรื่องย่อ ตอนทั้งหมด และปุ่มแชร์ได้ในหน้าเรื่อง
        </p>
      }
      titles={data.titles}
      breadcrumb={[
        { name: "หน้าแรก", href: "/" },
        { name: `หน้า ${data.page}`, href: `/page/${data.page}` },
      ]}
      pagination={
        <SeoPagination
          page={data.page}
          totalPages={data.totalPages}
          baseHref={(n) => (n <= 1 ? "/" : `/page/${n}`)}
        />
      }
      relatedLinks={[
        ...data.categories.map((c) => ({ name: c.name, href: categoryPath(c.name) })),
        ...data.newest.slice(0, 6).map((t) => ({
          name: `ใหม่: ${t.title}`,
          href: t.kind === "ซีรี่ย์" ? `/series/${encodeURIComponent(t.slug)}` : `/movie/${encodeURIComponent(t.slug)}`,
        })),
      ]}
    />
  );
}
