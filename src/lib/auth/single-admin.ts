/**
 * Single-admin policy (pure). The designated owner is ADMIN_EMAIL when set,
 * otherwise the first entry of ADMIN_EMAILS. Without either, the existing DB
 * admin row stays untouched.
 */
export function designatedAdminEmail(env: Record<string, string | undefined>): string {
  const explicit = (env.ADMIN_EMAIL ?? "").trim().toLowerCase();
  if (explicit) return explicit;
  const login = (env.ADMIN_LOGIN_ID ?? "").trim().toLowerCase();
  if (login.includes("@")) return login;
  const list = (env.ADMIN_EMAILS ?? "")
    .split(",")
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean);
  return list[0] ?? "";
}

/** True when this e-mail may hold the single admin role. */
export function isDesignatedAdmin(
  email: string,
  env: Record<string, string | undefined>,
): boolean {
  const clean = email.trim().toLowerCase();
  if (!clean) return false;
  const designated = designatedAdminEmail(env);
  if (designated) return clean === designated;
  // No designated env: preserve an existing admin based on ADMIN_EMAILS if set.
  const allow = (env.ADMIN_EMAILS ?? "")
    .split(",")
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean);
  return allow.includes(clean);
}
