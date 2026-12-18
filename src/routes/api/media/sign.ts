import { createFileRoute } from "@tanstack/react-router";
import { auth } from "@/lib/auth/server";
import { getSql } from "@/lib/db";
import { handleMediaSign } from "@/lib/media/media-http.server";
import { clientIpKey, enforceRateLimit } from "@/lib/security/rate-limit.server";

async function sessionUserId(request: Request): Promise<string | null> {
  try {
    const session = await auth.api.getSession({ headers: request.headers });
    return session?.user?.id ?? null;
  } catch {
    return null;
  }
}

async function handle(request: Request): Promise<Response> {
  const sql = await getSql();
  return handleMediaSign(request, {
    sql,
    getSessionUserId: sessionUserId,
    ipKey: (request) => clientIpKey(request),
    checkLimit: async (options) => {
      const ip = clientIpKey(options.request);
      if (options.userId) {
        await enforceRateLimit(
          sql,
          `media-sign:user:${options.userId}`,
          options.userLimit ?? options.limit,
          options.windowSeconds,
        );
      }
      await enforceRateLimit(sql, `media-sign:ip:${ip}`, options.limit, options.windowSeconds);
    },
  });
}

export const Route = createFileRoute("/api/media/sign")({
  server: {
    handlers: {
      POST: ({ request }) => handle(request),
      OPTIONS: ({ request }) => handle(request),
    },
  },
});
