/** Presence/online helpers (pure — usable on client and server). */

export const ONLINE_WINDOW_MS = 5 * 60 * 1000;
export const ANON_COOKIE = "chem_anon";
export const ANON_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Mask the last part of an IP for admin display/privacy. */
export function maskIp(raw: string): string {
  const value = String(raw ?? "").trim().slice(0, 80);
  if (!value) return "";
  // IPv4 (with optional port)
  const v4 = value.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})(?::\d+)?$/);
  if (v4) return `${v4[1]}.${v4[2]}.${v4[3]}.x`;
  // IPv6: keep the first two groups only.
  if (value.includes(":")) {
    const clean = value.replace(/^\[|\](?::\d+)?$/g, "");
    const parts = clean.split(":").filter(Boolean);
    return parts.length >= 2 ? `${parts.slice(0, 2).join(":")}:…` : "…";
  }
  return value.replace(/[^0-9a-zA-Z.:_-]/g, "").slice(0, 20);
}

export function isValidAnonId(value: string): boolean {
  return ANON_ID_RE.test(String(value ?? ""));
}

export function sanitizePresencePath(raw: unknown): string {
  const value = String(raw ?? "").trim();
  if (!value.startsWith("/") || value.startsWith("//") || value.length > 200) return "/";
  return value.replace(/[^\w\-./?=&%#:\u0E00-\u0E7F]/g, "").slice(0, 200) || "/";
}
