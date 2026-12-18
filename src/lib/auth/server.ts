/**
 * Self-hosted Better Auth for THIS app (server-only).
 *
 * Standalone accounts: sign-in uses this app's own Better Auth at `/api/auth/*`
 * with e-mail / username + password, plus TOTP two-factor. Google and X OAuth
 * are intentionally NOT registered, so no OAuth keys are required.
 *
 * Modes:
 *   - Deployed: the deployer injects `BETTER_AUTH_URL` + `DATABASE_URL` (and a
 *     `BETTER_AUTH_SECRET`), so real sessions persist in Postgres.
 *   - Sandbox live preview: no injection -> derives the preview's
 *     `https://*.grok-sandbox.com` origin from the request. Sessions and
 *     identities persist in the embedded PGLite DB and use a bearer token when
 *     cookies are partitioned — see `client.ts`.
 *   - Off (`VITE_AUTH_ENABLED=false`): `requireUserId` resolves a dev user with
 *     no database configured, and throws fail-closed once `DATABASE_URL` is set.
 *
 * NEVER import this from client code. The client uses `@/lib/auth/client`;
 * components read the user via `@/lib/auth/use-current-user`; server functions get
 * a verified id via `@/lib/auth/middleware`.
 */
import { betterAuth } from "better-auth";
import { bearer, twoFactor, username } from "better-auth/plugins";
import { tanstackStartCookies } from "better-auth/tanstack-start";
import { getCookie } from "@tanstack/react-start/server";
import { randomBytes } from "node:crypto";
import { Pool } from "pg";
import { databaseUrl as configuredDatabaseUrl, ensureDbReady, getPglite } from "../db";
import { ensureBootstrapAdminOnce } from "./admin-seed.server";
import { emailAndPasswordEnabled } from "./email-password";
import { GATE_PROVIDER_ID, gateIdentitySessions } from "./gate-session.server";
import { pgliteDialect } from "./pglite-dialect";
import { PREVIEW_ALLOWED_HOSTS } from "./preview";

// Kick (and share) PGLite bootstrap as soon as the auth server module loads.
void ensureDbReady();

/**
 * Preview secret must outlive module reloads: PGLite (and its session rows) is
 * stored on `globalThis`, so an HMR re-eval of this file must NOT mint a new
 * signing secret or every existing session becomes invalid mid-dev. Process
 * restart clears both the secret and PGLite together.
 */
const globalAuthRef = globalThis as typeof globalThis & {
  __grokAuthPreviewSecret__?: string;
};
function previewAuthSecret(): string {
  globalAuthRef.__grokAuthPreviewSecret__ ??= randomBytes(32).toString("hex");
  return globalAuthRef.__grokAuthPreviewSecret__;
}

/** Read an env var, treating empty/whitespace as unset. */
const env = (key: string): string | undefined => {
  const value = process.env[key]?.trim();
  return value ? value : undefined;
};

// Explicit off-switch. The deployer sets `VITE_AUTH_ENABLED=true` when it
// provisions auth; set it to "false" to force auth off everywhere (dev user).
const authDisabled = env("VITE_AUTH_ENABLED") === "false";

// Standalone accounts: sign-in uses this app's own Better Auth only (e-mail /
// username + password, TOTP 2FA). No Google / X OAuth provider is registered,
// so missing OAuth keys can never break or hang sign-in.
/** True when standalone sign-in is active (real auth is enforced). */
export const authConfigured = !authDisabled;

// This app's own Better Auth origin. When deployed the deployer injects the
// public URL. In the sandbox live preview there's no fixed URL (each preview gets
// a dynamic `*.grok-sandbox.com` host), so we hand Better Auth a dynamic baseURL:
// it derives the origin per-request from the (proxied) host, validated against the
// preview allowlist, which makes the OAuth `redirect_uri` the concrete preview URL
// the broker's preview client accepts.
function normalizeOrigins(raw: string): string[] {
  const out: string[] = [];
  for (const part of raw.split(",")) {
    const value = part.trim();
    if (!value) continue;
    try {
      const parsed = new URL(value);
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") continue;
      if (parsed.username || parsed.password) continue;
      const origin = parsed.origin;
      if (!out.includes(origin)) out.push(origin);
    } catch {
      /* ignore malformed origin entries instead of crashing auth startup */
    }
  }
  return out;
}

const explicitBaseRaw = env("BETTER_AUTH_URL");
const explicitBaseURL = explicitBaseRaw ? (normalizeOrigins(explicitBaseRaw)[0] ?? undefined) : undefined;
const envTrustedOrigins: string[] = normalizeOrigins(env("TRUSTED_ORIGINS") ?? "");
// Explicit `string[]` (not a readonly tuple) — Better Auth's DynamicBaseURLConfig
// requires a mutable `allowedHosts: string[]`.
const previewAllowedHosts: string[] = [...PREVIEW_ALLOWED_HOSTS];
// Local `npm run dev` (port 8080 contract). Browsers may send Origin as any of
// these for the same server — trusting only `localhost` rejects `127.0.0.1` and
// breaks email/password with "Invalid origin".
const LOCAL_DEV_ORIGINS: string[] = [
  "http://localhost:8080",
  "http://127.0.0.1:8080",
  "http://[::1]:8080",
  // Extra dev port used when the preview proxy is not on 8080.
  "http://localhost:3000",
  "http://127.0.0.1:3000",
  "http://[::1]:3000",
];

// Host names the server is told it may be reached on (the preview proxy passes
// its own host here). Each host is also a trusted origin, otherwise every
// cookie-bearing auth POST from that host is rejected as "Invalid origin".
const extraHosts: string[] = (env("__VITE_ADDITIONAL_SERVER_ALLOWED_HOSTS") ?? "")
  .split(",")
  .map((host) => host.trim())
  .filter(Boolean);
const extraOrigins: string[] = extraHosts.flatMap((host) => [
  `https://${host}`,
  `http://${host}`,
]);
const baseURL = explicitBaseURL ?? {
  // Include loopback hosts so dynamic baseURL resolves for local email/password
  // (not only the preview wildcard).
  allowedHosts: [
    ...previewAllowedHosts,
    ...extraHosts,
    "localhost",
    "127.0.0.1",
    "[::1]",
  ],
  // `auto` → trust both http:// and https:// expansions of allowedHosts
  // (preview is https; local dev is http).
  protocol: "auto" as const,
  fallback: "http://localhost:8080",
};

// Origins Better Auth accepts on credentialed POSTs (sign-up/sign-in, etc.).
// Missing entries here surface as FORBIDDEN "Invalid origin".
const trustedOrigins: string[] = Array.from(
  new Set(
    explicitBaseURL
      ? [explicitBaseURL, ...LOCAL_DEV_ORIGINS, ...extraOrigins, ...envTrustedOrigins]
      : [
          // Host wildcards (matched against Origin's host)
          ...previewAllowedHosts,
          // Full-origin wildcards (matched against Origin)
          ...previewAllowedHosts.flatMap((host) => [`https://${host}`, `http://${host}`]),
          ...LOCAL_DEV_ORIGINS,
          ...extraOrigins,
          ...envTrustedOrigins,
        ],
  ),
);

const databaseUrl = configuredDatabaseUrl;

// Real Postgres when `DATABASE_URL` is set (deployed apps), else the app's
// embedded PGLite (preview) via a Kysely dialect — so Better Auth persists to the
// SAME DB as app data, including email/password users. Both use the Better Auth
// schema from `migrations/auth/0001_auth.sql`, copied into `migrations/` when
// the app turns sign-in on.
const database = databaseUrl
  ? new Pool({ connectionString: databaseUrl })
  : { dialect: pgliteDialect(() => getPglite()), type: "postgres" as const };

/** Session token cookie name — also read by the live-preview popup completion page. */
export const SESSION_TOKEN_COOKIE = "__Host-grok-auth.session_token";

export const auth = betterAuth({
  baseURL,
  // Shown as the issuer in authenticator apps ("ChemStream: admin").
  appName: "ChemStream",
  // Deployed apps inject BETTER_AUTH_SECRET. Preview: process-stable secret on
  // globalThis so HMR doesn't invalidate PGLite-backed sessions (see above).
  secret: env("BETTER_AUTH_SECRET") ?? previewAuthSecret(),
  database,

  // CSRF / origin check for credentialed auth POSTs (email sign-up/sign-in, …).
  // See `trustedOrigins` construction above — must cover live preview hosts AND
  // local loopback variants, or clients get "Invalid origin".
  trustedOrigins,

  // Only the preview gate identity may link to an existing account. Google/X
  // social sign-in is removed from the server entirely.
  account: {
    accountLinking: {
      enabled: true,
      trustedProviders: [GATE_PROVIDER_ID],
      requireLocalEmailVerified: false,
    },
  },

  // Cache the session in the short-lived signed `session_data` cookie so reads
  // (incl. the client's `/get-session`) skip the DB — this shrinks the "loading"
  // window and reduces auth flicker. See the `auth` skill for the full
  // flicker-prevention guidance (gate on `isPending`; SSR the session).
  session: { cookieCache: { enabled: true, maxAge: 300 } },

  // Standalone email/password accounts. E-mail verification is OFF by design:
  // local/self-hosted installs have no SMTP and sign-up must work immediately.
  ...(emailAndPasswordEnabled
    ? {
        emailAndPassword: {
          enabled: true,
          requireEmailVerification: false,
          autoSignIn: true,
          minPasswordLength: 8,
          maxPasswordLength: 128,
          revokeSessionsOnPasswordReset: true,
        },
      }
    : {}),

  // Brute-force protection on auth endpoints (in-memory fixed window).
  rateLimit: {
    enabled: true,
    window: 60,
    max: 60,
    storage: "memory",
    customRules: {
      "/sign-in/email": { window: 60, max: 8 },
      "/sign-in/username": { window: 60, max: 8 },
      "/sign-up/email": { window: 300, max: 5 },
      "/two-factor/verify-totp": { window: 60, max: 6 },
      "/two-factor/verify-backup-code": { window: 300, max: 10 },
      "/two-factor/enable": { window: 300, max: 5 },
      "/two-factor/disable": { window: 300, max: 5 },
      "/two-factor/generate-backup-codes": { window: 300, max: 5 },
      "/change-password": { window: 300, max: 5 },
      "/set-password": { window: 300, max: 5 },
      "/forget-password": { window: 300, max: 5 },
      "/reset-password": { window: 300, max: 5 },
      "/update-user": { window: 300, max: 10 },
      "/change-email": { window: 300, max: 5 },
      "/delete-user": { window: 300, max: 5 },
      "/revoke-sessions": { window: 300, max: 5 },
      "/revoke-other-sessions": { window: 300, max: 5 },
    },
  },

  // `__Host-` prefixed cookies: the browser REFUSES any same-named cookie that
  // carries a `Domain` attribute, so a sibling `*.grok.me` app cannot "toss" a
  // `Domain=.grok.me` session cookie onto this app. `__Host-` requires Secure +
  // Path=/ + no Domain; Better Auth otherwise uses `__Secure-` (which permits
  // Domain), so we drop its auto prefix (`useSecureCookies: false`) and set
  // Secure + the names ourselves. (Browsers allow Secure cookies on
  // `http://localhost`, so local dev still works.)
  advanced: {
    useSecureCookies: false,
    defaultCookieAttributes: { secure: true, httpOnly: true, sameSite: "lax", path: "/" },
    cookies: {
      session_token: { name: SESSION_TOKEN_COOKIE },
      session_data: { name: "__Host-grok-auth.session_data" },
      account_data: { name: "__Host-grok-auth.account_data" },
      dont_remember: { name: "__Host-grok-auth.dont_remember" },
    },
  },

  plugins: [
    gateIdentitySessions(),

    // MFA for admin accounts: TOTP (6 digits) plus one-time backup codes. A code
    // is required at sign-in only after the owner finishes enrollment.
    twoFactor({ issuer: "ChemStream" }),

    // Lets an admin sign in with a short login id such as `admin` instead of an
    // e-mail address. Uniqueness is case-insensitive (see migrations/0006_mfa.sql).
    username({ minUsernameLength: 3, maxUsernameLength: 32 }),

    // Accept `Authorization: Bearer <session-token>` as an alternative to the
    // cookie. Needed for the LIVE PREVIEW: the app runs in an embedded iframe
    // where cookies are partitioned, so after popup sign-in it authenticates with
    // a bearer token instead (see `client.ts` / the `auth` skill). The hook only
    // fires when an Authorization header is present, so the cookie path
    // (deployed apps) is unaffected.
    bearer(),

    // Bridges Better Auth's Set-Cookie into TanStack Start responses. MUST be
    // last so it runs after every other plugin's hooks.
    tanstackStartCookies(),
  ],
});

// Create the owner's admin account once per process. This module is loaded by
// every path that serves sign-in and server functions, so the account exists in
// the SAME database the sign-in endpoint reads before the first request lands.
// Idempotent: a second start finds the row and does nothing.
void ensureBootstrapAdminOnce()
  .then(({ created }) => {
    if (created) console.log("[auth] bootstrap admin account created");
  })
  .catch((error) => {
    // Never take the site down: the next process start retries.
    console.error("[auth] bootstrap admin failed:", error);
  });

export function readSessionToken(): string | null {
  return getCookie(SESSION_TOKEN_COOKIE) ?? null;
}

