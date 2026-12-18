import { createFileRoute } from "@tanstack/react-router";
import { readFile, stat } from "node:fs/promises";
import { mediaLocalRoots, resolveInsideRoot } from "@/lib/media/hdd.server";
import { ogCardName } from "@/lib/og/og-core";
import { ogServeBaseFromEnv } from "@/lib/og/og-s3";

/** Generated share cards: immutable for a year because the URL carries ?v=N. */
const CARD_HEADERS = {
  "content-type": "image/jpeg",
  "cache-control": "public, max-age=31536000, immutable",
  "x-content-type-options": "nosniff",
} as const;

async function findCard(name: string): Promise<{ body: Buffer; size: number } | null> {
  for (const root of mediaLocalRoots()) {
    const file = resolveInsideRoot(root, `og/${name}`);
    if (!file) continue;
    try {
      const info = await stat(file);
      if (!info.isFile()) continue;
      return { body: await readFile(file), size: info.size };
    } catch {
      continue;
    }
  }
  return null;
}

async function handle(request: Request, name: string, head: boolean): Promise<Response> {
  const safe = ogCardName(name);
  if (!safe) return new Response("Not found", { status: 404 });
  // Cards live in the self-hosted bucket when one is configured; send crawlers
  // straight there instead of proxying every byte through this server.
  const base = ogServeBaseFromEnv();
  if (base) {
    const version = new URL(request.url).searchParams.get("v");
    const query = version ? `?v=${encodeURIComponent(version)}` : "";
    return new Response(null, {
      status: 302,
      headers: { location: `${base}/og/${encodeURIComponent(safe)}${query}`, "cache-control": "public, max-age=300" },
    });
  }
  const card = await findCard(safe);
  if (!card) return new Response("Not found", { status: 404, headers: { "cache-control": "public, max-age=60" } });
  return new Response(head ? null : new Uint8Array(card.body), {
    status: 200,
    headers: { ...CARD_HEADERS, "content-length": String(card.size) },
  });
}

export const Route = createFileRoute("/og/$file")({
  server: {
    handlers: {
      GET: ({ request, params }) => handle(request, params.file, false),
      HEAD: ({ request, params }) => handle(request, params.file, true),
    },
  },
});
