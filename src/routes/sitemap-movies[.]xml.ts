import { createFileRoute } from "@tanstack/react-router";
import { seoTextResponse } from "@/lib/seo/cache.server";
import { getMovieSitemap } from "@/lib/seo/sitemap.server";

async function handle(request: Request): Promise<Response> {
  const part = Number(new URL(request.url).searchParams.get("part") ?? "1") || 1;
  const entry = await getMovieSitemap(part);
  if (!entry) return new Response("Not Found", { status: 404, headers: { "content-type": "text/plain; charset=utf-8" } });
  return seoTextResponse(request, entry);
}

export const Route = createFileRoute("/sitemap-movies.xml")({
  server: { handlers: { GET: ({ request }) => handle(request), HEAD: ({ request }) => handle(request) } },
});
