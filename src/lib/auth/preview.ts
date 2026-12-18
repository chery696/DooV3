/**
 * Host patterns for the sandbox live preview (server-only).
 *
 * Deployed apps use an explicit BETTER_AUTH_URL. In the sandbox preview there is
 * no fixed URL, so Better Auth derives the origin per request and validates the
 * host against this allowlist. Standalone accounts do not use OAuth, so no
 * broker client id/secret lives here.
 */
export const PREVIEW_ALLOWED_HOSTS = ["*.grok-sandbox.com"] as const;
