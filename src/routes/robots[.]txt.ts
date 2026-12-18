import { createFileRoute } from "@tanstack/react-router";
import { seoTextResponse } from "@/lib/seo/cache.server";
import { getRobots } from "@/lib/seo/sitemap.server";

async function handle(request: Request): Promise<Response> {
  return seoTextResponse(request, await getRobots());
}

export const Route = createFileRoute("/robots.txt")({
  server: { handlers: { GET: ({ request }) => handle(request), HEAD: ({ request }) => handle(request) } },
});
