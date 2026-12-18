/**
 * Bootstrap admin policy (pure — no database, no hashing).
 *
 * Security rule: a deployed app never creates an admin account with the
 * built-in starter password. The owner must set ADMIN_PASSWORD in the host
 * environment. In local preview/development the starter account still exists so
 * the site can be tried without configuration.
 */

export const DEFAULT_ADMIN_EMAIL = "chery_6969@hotmail.com";
export const DEFAULT_ADMIN_PASSWORD = "123456.Pi";
export const MIN_PRODUCTION_PASSWORD = 10;

export type AdminSeedPlan = {
  seed: boolean;
  reason: "ok" | "auth-off" | "password-disabled" | "password-missing" | "password-default" | "password-short";
  loginId: string;
  email: string;
  username: string;
  password: string;
  /** True when the plan may seed the built-in starter password. */
  starterPassword: boolean;
};

export function isDeployedEnv(env: Record<string, string | undefined>): boolean {
  return (
    env.VERCEL === "1" ||
    env.NODE_ENV === "production" ||
    (env.CHEM_REQUIRE_DB ?? "").trim() === "1"
  );
}

function read(env: Record<string, string | undefined>, key: string): string | undefined {
  const value = env[key]?.trim();
  return value ? value : undefined;
}

/** A Better Auth username: lower-case letters, digits, `_`, `.` and `-`. */
export function adminUsername(loginId: string): string {
  const cleaned = loginId
    .split("@")[0]
    .toLowerCase()
    .replace(/[^a-z0-9_.-]/g, "")
    .slice(0, 32);
  return cleaned.length >= 3 ? cleaned : "admin";
}

export function planAdminSeed(env: Record<string, string | undefined>): AdminSeedPlan {
  const loginId = (read(env, "ADMIN_LOGIN_ID") ?? DEFAULT_ADMIN_EMAIL).toLowerCase();
  const email = (
    read(env, "ADMIN_EMAIL") ??
    (loginId.includes("@") ? loginId : `${loginId}@chemstream.local`)
  ).toLowerCase();
  const username = adminUsername(loginId);
  const base: AdminSeedPlan = {
    seed: false,
    reason: "ok",
    loginId,
    email,
    username,
    password: "",
    starterPassword: false,
  };

  if ((env.VITE_AUTH_ENABLED ?? "").trim() === "false") {
    return { ...base, reason: "auth-off" };
  }

  // An explicit empty value means "do not create the account".
  const rawPassword = env.ADMIN_PASSWORD;
  if (rawPassword !== undefined && rawPassword.trim() === "") {
    return { ...base, reason: "password-disabled" };
  }
  const password = rawPassword?.trim() ?? "";
  const deployed = isDeployedEnv(env);

  if (deployed) {
    if (!password) return { ...base, reason: "password-missing" };
    if (password === DEFAULT_ADMIN_PASSWORD) return { ...base, reason: "password-default" };
    if (password.length < MIN_PRODUCTION_PASSWORD) return { ...base, reason: "password-short" };
    return { ...base, seed: true, password, starterPassword: false };
  }

  return {
    ...base,
    seed: true,
    password: password || DEFAULT_ADMIN_PASSWORD,
    starterPassword: !password || password === DEFAULT_ADMIN_PASSWORD,
  };
}

/** Human-readable line for the server log. Never contains the password. */
export function adminSeedLogLine(plan: AdminSeedPlan): string {
  switch (plan.reason) {
    case "password-missing":
      return "[auth] ADMIN_PASSWORD is not set — the bootstrap admin was NOT created on this deployment.";
    case "password-default":
      return "[auth] ADMIN_PASSWORD equals the built-in starter password — refused on this deployment.";
    case "password-short":
      return `[auth] ADMIN_PASSWORD is shorter than ${MIN_PRODUCTION_PASSWORD} characters — bootstrap admin refused.`;
    case "password-disabled":
      return "[auth] ADMIN_PASSWORD is empty — bootstrap admin disabled.";
    case "auth-off":
      return "[auth] auth is disabled — bootstrap admin skipped.";
    default:
      return "[auth] bootstrap admin account is ready.";
  }
}
