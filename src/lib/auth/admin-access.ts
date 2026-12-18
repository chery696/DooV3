/**
 * Who may open the admin surface. Kept pure and shared so the server guard and
 * its tests can never drift apart: the desk needs an admin role, an active
 * account and finished TOTP enrollment — a stolen password alone is not enough.
 */
export type AdminAccessDecision =
  | { ok: true }
  | { ok: false; reason: "role" | "banned" | "mfa" };

export function decideAdminAccess(input: {
  role: string;
  banned: boolean;
  twoFactorEnabled: boolean;
}): AdminAccessDecision {
  if (input.role !== "admin") return { ok: false, reason: "role" };
  if (input.banned) return { ok: false, reason: "banned" };
  if (!input.twoFactorEnabled) return { ok: false, reason: "mfa" };
  return { ok: true };
}
