import { createFileRoute, notFound, redirect } from "@tanstack/react-router";
import { episodePath, isSeriesKind, titlePath } from "@/lib/seo/paths";
import { lookupTitleBySlug } from "@/lib/seo/route-logic";
import { getSeoCatalogFn } from "@/lib/seo/seo-fns";

/**
 * Legacy /t/$slug URL → 301 to the canonical /movie/$slug, /series/$slug or
 * /series/$slug/ep-N URL (keeps old shared links and their SEO value).
 */
export const Route = createFileRoute("/t/$slug")({
  validateSearch: (search: Record<string, unknown>): { ep?: number } => ({
    ep: search.ep === undefined ? undefined : Math.max(1, Math.floor(Number(search.ep) || 1)),
  }),
  loaderDeps: ({ search }) => ({ ep: search.ep ?? 1 }),
  loader: async ({ params, deps }) => {
    const seo = await getSeoCatalogFn();
    const lookup = lookupTitleBySlug(seo, params.slug);
    if (lookup.kind === "gone") throw notFound();
    const slug = lookup.kind === "redirect" ? lookup.slug : lookup.title.slug;
    const kind = lookup.kind === "redirect" ? lookup.titleKind : lookup.title.kind;
    const target =
      isSeriesKind(kind) && deps.ep > 1
        ? episodePath(kind, slug, deps.ep)
        : titlePath(kind, slug);
    throw redirect({ href: target, statusCode: 301 });
  },
  component: () => null,
});
