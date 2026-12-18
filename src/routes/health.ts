import { createFileRoute } from "@tanstack/react-router";

/**
 * Health check for uptime monitors and load balancers.
 * Returns only status — no environment, paths, versions or credentials.
 */
export const Route = createFileRoute("/health")({
  server: {
    handlers: {
      GET: async () => {
        const started = Date.now();
        try {
          const { getSql } = await import("@/lib/db");
          const sql = await getSql();
          const rows = await sql<{ ok: number }>`select 1 as ok`;
          return Response.json(
            {
              ok: rows[0]?.ok === 1,
              db: "up",
              latencyMs: Date.now() - started,
              at: new Date().toISOString(),
            },
            { status: 200, headers: { "cache-control": "no-store" } },
          );
        } catch {
          return Response.json(
            { ok: false, db: "down", latencyMs: Date.now() - started },
            { status: 503, headers: { "cache-control": "no-store" } },
          );
        }
      },
    },
  },
});
