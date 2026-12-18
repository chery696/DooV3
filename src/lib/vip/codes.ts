/** VIP redeem-code primitives (pure). Only code hashes are stored. */
import { createHash, randomBytes } from "node:crypto";

// Crockford base32 alphabet (no I, L, O, U).
const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

/** Generate an unambiguous code such as XXXX-XXXX-XXXX-XXXX-XXXX (100 bits). */
export function generateVipCode(groups = 5, groupSize = 4): string {
  const total = Math.max(20, groups * groupSize);
  const bytes = randomBytes(total);
  let out = "";
  for (let i = 0; i < total; i += 1) out += ALPHABET[bytes[i] % ALPHABET.length];
  const chunks: string[] = [];
  for (let i = 0; i < out.length; i += groupSize) chunks.push(out.slice(i, i + groupSize));
  return chunks.join("-");
}

/** Normalize user input: uppercase, strip dashes/spaces, reject odd chars. */
export function normalizeVipCode(raw: string): string {
  return String(raw ?? "")
    .toUpperCase()
    .replace(/[\s-]+/g, "")
    .replace(/[^0-9A-HJKMNP-TV-Z]/g, "");
}

export function hashVipCode(code: string): string {
  return createHash("sha256").update(`vip-code:v1:${normalizeVipCode(code)}`).digest("hex");
}

export function vipCodePrefix(code: string): string {
  const clean = normalizeVipCode(code);
  return clean.slice(-4);
}

export type VipCodeState = {
  revoked_at?: string | null;
  expires_at?: string | null;
  used_count: number;
  max_uses: number;
};

export type VipCodeReject = "invalid" | "revoked" | "expired" | "used_up";

/** Check a code row. Caller must perform the conditional UPDATE atomically. */
export function checkVipCodeState(row: VipCodeState, now = Date.now()): VipCodeReject | null {
  if (row.revoked_at) return "revoked";
  if (row.expires_at && Date.parse(row.expires_at) <= now) return "expired";
  if (Number(row.used_count) >= Number(row.max_uses)) return "used_up";
  return null;
}

/** Customer-facing message stays generic so guessing reveals nothing. */
export const VIP_CODE_INVALID_MESSAGE = "โค้ดนี้ใช้ไม่ได้หรือถูกใช้ไปแล้ว";
