import { createFileRoute, notFound, redirect } from "@tanstack/react-router";
import { getCatalog } from "@/chemstream/api";
import { SeoTitlePage } from "@/components/seo/SeoTitlePage";
import { buildTitleHead } from "@/lib/seo/title-head";
import { resolveTitleRoute } from "@/lib/seo/route-logic";
import { getSeoCatalogFn } from "@/lib/seo/seo-fns";

/**
 * /series/$slug/ep-N — the splat segment is validated strictly as `ep-N`,
 * so URLs keep the required /series/[slug]/ep-N shape.
 */
export const Route = createFileRoute("/series/$slug/$")({
  loader: async ({ params }) => {
    const splat = String(params._splat ?? "");
    if (!/^ep-\d+$/.test(splat)) throw notFound();
    const seo = await getSeoCatalogFn();
    const result = resolveTitleRoute(seo, params.slug, "series", splat);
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
          ETag: `W/"ep-${loaderData.title.slug}-${loaderData.epNo}-${loaderData.episode.updatedAt ?? loaderData.title.updatedAt ?? "0"}"`,
        }
      : undefined,
  component: EpisodePage,
});

function EpisodePage() {
  const data = Route.useLoaderData();
  return <SeoTitlePage data={data} />;
}
