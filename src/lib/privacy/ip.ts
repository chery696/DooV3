/**
 * IP handling for logs — never store a full address unless it is truly needed.
 *
 * - `maskIp` keeps the network prefix only (IPv4 /24, IPv6 /64), which is
 *   enough to see abusive subnets but not to single out a household.
 * - `hashIp` gives a stable pseudonym for correlating abuse without keeping the
 *   address itself.
 */
import { createHash } from "node:crypto";

export function maskIp(raw: string): string {
  const ip = raw.trim();
  if (!ip) return "";
  if (ip.includes(".")) {
    const parts = ip.split(".");
    if (parts.length === 4) return `${parts[0]}.${parts[1]}.${parts[2]}.0`;
    return "";
  }
  if (ip.includes(":")) {
    const parts = ip.split(":").filter(Boolean);
    return `${parts.slice(0, 4).join(":")}::`;
  }
  return "";
}

export function hashIp(raw: string, salt = "chemstream"): string {
  const ip = raw.trim();
  if (!ip) return "";
  return createHash("sha256").update(`${salt}:${ip}`).digest("hex").slice(0, 32);
}
