import { createFileRoute } from "@tanstack/react-router";
import { seoTextResponse } from "@/lib/seo/cache.server";
import { getSitemapIndex } from "@/lib/seo/sitemap.server";

async function handle(request: Request): Promise<Response> {
  return seoTextResponse(request, await getSitemapIndex());
}

export const Route = createFileRoute("/sitemap.xml")({
  server: { handlers: { GET: ({ request }) => handle(request), HEAD: ({ request }) => handle(request) } },
});
