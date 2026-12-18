import { createFileRoute } from "@tanstack/react-router";
import { seoTextResponse } from "@/lib/seo/cache.server";
import { getRss } from "@/lib/seo/sitemap.server";

async function handle(request: Request): Promise<Response> {
  return seoTextResponse(request, await getRss());
}

export const Route = createFileRoute("/rss.xml")({
  server: { handlers: { GET: ({ request }) => handle(request), HEAD: ({ request }) => handle(request) } },
});
