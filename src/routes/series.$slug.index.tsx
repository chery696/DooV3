import { createFileRoute, notFound, redirect } from "@tanstack/react-router";
import { getCatalog } from "@/chemstream/api";
import { SeoTitlePage } from "@/components/seo/SeoTitlePage";
import { buildTitleHead } from "@/lib/seo/title-head";
import { resolveTitleRoute } from "@/lib/seo/route-logic";
import { getSeoCatalogFn } from "@/lib/seo/seo-fns";

export const Route = createFileRoute("/series/$slug/")({
  loader: async ({ params }) => {
    const seo = await getSeoCatalogFn();
    const result = resolveTitleRoute(seo, params.slug, "series");
    if (result.action === "notFound") throw notFound();
    if (result.action === "redirect") throw redirect({ href: result.href, statusCode: 301 });
    const catalog = await getCatalog();
    return { ...result.data, catalog };
  },
  head: ({ loaderData }) => (loaderData ? buildTitleHead(loaderData) : { meta: [] }),
  headers: ({ loaderData }) =>
    loaderData
      ? {
          "Cache-Control": "public, max-age=300, stale-while-revalidate=600",
          ETag: `W/"series-${loaderData.title.slug}-${loaderData.title.updatedAt ?? "0"}"`,
        }
      : undefined,
  component: SeriesPage,
});

function SeriesPage() {
  const data = Route.useLoaderData();
  return <SeoTitlePage data={data} />;
}
