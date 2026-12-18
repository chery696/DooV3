import { createFileRoute } from "@tanstack/react-router";
import { resolveVersionInfo, versionPayload } from "@/lib/version-info";

/**
 * The commit this build came from, so a deploy can be verified with one curl
 * instead of comparing asset hashes by hand. Public on purpose: a commit hash
 * is not a secret, and nothing else — no env values, paths or dependency
 * versions — is included. `no-store` because the answer changes exactly once per deploy.
 */
export const Route = createFileRoute("/version")({
  server: {
    handlers: {
      GET: async () => {
        const info = resolveVersionInfo({
          bakedCommit: import.meta.env.VITE_BUILD_COMMIT,
          bakedAt: import.meta.env.VITE_BUILD_TIME,
          env: process.env,
        });
        return Response.json(versionPayload(info), {
          status: 200,
          headers: { "cache-control": "no-store" },
        });
      },
    },
  },
});
