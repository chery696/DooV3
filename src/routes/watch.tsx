import { createFileRoute, notFound, redirect } from "@tanstack/react-router";
import { legacyTarget, lookupTitleById } from "@/lib/seo/route-logic";
import { getSeoCatalogFn } from "@/lib/seo/seo-fns";

type WatchSearch = { id?: number; ep?: number };

function positiveInt(value: unknown): number | undefined {
  const n = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
  return Number.isInteger(n) && n > 0 ? n : undefined;
}

/** Legacy /watch?id=xx → 301 to the canonical slug URL. */
export const Route = createFileRoute("/watch")({
  validateSearch: (search: Record<string, unknown>): WatchSearch => ({
    id: positiveInt(search.id),
    ep: positiveInt(search.ep),
  }),
  loaderDeps: ({ search }) => ({ id: search.id, ep: search.ep }),
  loader: async ({ deps }) => {
    if (!deps.id) throw redirect({ href: "/", statusCode: 301 });
    const seo = await getSeoCatalogFn();
    const title = lookupTitleById(seo, deps.id);
    if (!title) throw notFound();
    throw redirect({ href: legacyTarget(title, deps.ep), statusCode: 301 });
  },
  component: () => null,
});
