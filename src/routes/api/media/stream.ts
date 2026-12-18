import { createFileRoute } from "@tanstack/react-router";
import { auth } from "@/lib/auth/server";
import { getSql } from "@/lib/db";
import { handleMediaStream } from "@/lib/media/media-http.server";
import {
  acquireConcurrencySlot,
  clientIpKey,
  enforceRequestMemoryRateLimit,
} from "@/lib/security/rate-limit.server";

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
  return handleMediaStream(request, {
    sql,
    getSessionUserId: sessionUserId,
    checkLimit: (options) => {
      enforceRequestMemoryRateLimit(options.scope, options.limit, options.windowSeconds, {
        request: options.request,
        userId: options.userId,
        userLimit: options.userLimit,
      });
    },
    acquireSlot: acquireConcurrencySlot,
    ipKey: (request) => clientIpKey(request),
  });
}

export const Route = createFileRoute("/api/media/stream")({
  server: {
    handlers: {
      GET: ({ request }) => handle(request),
      HEAD: ({ request }) => handle(request),
      OPTIONS: ({ request }) => handle(request),
    },
  },
});
