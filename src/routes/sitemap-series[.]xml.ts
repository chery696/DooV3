import { createFileRoute } from "@tanstack/react-router";
import { seoTextResponse } from "@/lib/seo/cache.server";
import { getSeriesSitemap } from "@/lib/seo/sitemap.server";

async function handle(request: Request): Promise<Response> {
  const part = Number(new URL(request.url).searchParams.get("part") ?? "1") || 1;
  const entry = await getSeriesSitemap(part);
  if (!entry) return new Response("Not Found", { status: 404, headers: { "content-type": "text/plain; charset=utf-8" } });
  return seoTextResponse(request, entry);
}

export const Route = createFileRoute("/sitemap-series.xml")({
  server: { handlers: { GET: ({ request }) => handle(request), HEAD: ({ request }) => handle(request) } },
});
