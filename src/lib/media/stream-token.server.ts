/**
 * HMAC-signed short-lived media URLs (server-only).
 *
 * Token format (v2): query `p=<base64url(json payload)>` + `sig=<hmac hex>`.
 * The payload contains: v (version tag), id (media source id), kind
 * ("video"|"subtitle"), exp (unix seconds), uid (viewer binding, may be "").
 * HMAC-SHA256 is computed over the encoded payload with STREAM_SIGNING_SECRET.
 */
import { createHmac, timingSafeEqual } from "node:crypto";

export type MediaUrlKind = "video" | "subtitle";
export type StreamTokenKind = MediaUrlKind & ("video" | "subtitle");

export const TOKEN_VERSION = 2 as const;
export const CLOCK_SKEW_SECONDS = 120;
export const DEFAULT_SIGN_TTL_SECONDS = 3600;

export type MediaTokenPayload = {
  v: number;
  id: number;
  kind: MediaUrlKind;
  exp: number;
  uid: string;
};

/** TTL for on-demand signed URLs (`SIGN_URL_TTL_SECONDS`, default 60 min). */
export function signUrlTtlSeconds(env: Record<string, string | undefined> = process.env): number {
  const raw = Number(env.SIGN_URL_TTL_SECONDS ?? "");
  if (!Number.isFinite(raw) || raw <= 0) return DEFAULT_SIGN_TTL_SECONDS;
  return Math.min(Math.max(Math.floor(raw), 1), 24 * 60 * 60);
}

/** @deprecated Old name kept for callers that still read the TTL helper. */
export const streamTtlSeconds = signUrlTtlSeconds;

/**
 * Signing secret. No fallback secret is baked in. Production fails fast when
 * the secret is missing or shorter than 32 characters.
 */
export function streamSecret(env: Record<string, string | undefined> = process.env): string {
  const secret = (env.STREAM_SIGNING_SECRET ?? "").trim();
  const production = (env.NODE_ENV ?? "").trim() === "production";
  if (!secret) {
    if (production) throw new Error("STREAM_SIGNING_SECRET is required in production");
    return "";
  }
  if (production && secret.length < 32) {
    throw new Error("STREAM_SIGNING_SECRET must be at least 32 characters in production");
  }
  return secret;
}

function signEncoded(payloadB64: string, env: Record<string, string | undefined>): string {
  const secret = streamSecret(env);
  if (!secret) return "";
  return createHmac("sha256", secret).update(payloadB64).digest("hex");
}

/** Sign a raw payload string (exported for tests). */
export function signStreamValue(
  payload: MediaTokenPayload,
  env: Record<string, string | undefined> = process.env,
): string {
  const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  return signEncoded(encoded, env);
}

export type SignedMediaUrl = { url: string; exp: number; expiresAt: string };

export type BuildSignedMediaOptions = {
  ttlSeconds?: number;
  nowMs?: number;
  env?: Record<string, string | undefined>;
};

/** Build a signed URL for one media source. Returns empty url when unconfigured. */
export function buildSignedMediaUrl(
  kind: MediaUrlKind,
  mediaSourceId: number,
  viewerId: string,
  options?: BuildSignedMediaOptions,
): SignedMediaUrl {
  if (!Number.isInteger(mediaSourceId) || mediaSourceId <= 0) {
    return { url: "", exp: 0, expiresAt: "" };
  }
  const env = options?.env ?? process.env;
  const ttl = options?.ttlSeconds ?? signUrlTtlSeconds(env);
  const exp = Math.floor(((options?.nowMs ?? Date.now()) + ttl * 1000) / 1000);
  const payload: MediaTokenPayload = {
    v: TOKEN_VERSION,
    id: mediaSourceId,
    kind,
    exp,
    uid: String(viewerId ?? "").slice(0, 120),
  };
  const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  let sig = "";
  try {
    sig = signEncoded(encoded, env);
  } catch (error) {
    // In production a missing/short secret fails fast instead of silently
    // returning an unsigned URL.
    if ((env.NODE_ENV ?? "").trim() === "production") throw error;
    sig = "";
  }
  if (!sig) return { url: "", exp: 0, expiresAt: "" };
  const base = kind === "subtitle" ? "/api/media/subtitle" : "/api/media/stream";
  return {
    url: `${base}?p=${encoded}&sig=${sig}`,
    exp,
    expiresAt: new Date(exp * 1000).toISOString(),
  };
}

export type VerifyResult =
  | { ok: true; id: number; exp: number; uid: string; kind: MediaUrlKind; payload: MediaTokenPayload }
  | { ok: false; reason: "invalid" | "expired" };

function normalizeSig(raw: string | null): string {
  const value = String(raw ?? "").trim().toLowerCase();
  return /^[0-9a-f]{64}$/.test(value) ? value : "";
}

function decodePayload(raw: string | null): MediaTokenPayload | null {
  if (!raw || raw.length > 1024) return null;
  if (!/^[A-Za-z0-9_-]+$/.test(raw)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(raw, "base64url").toString("utf8")) as unknown;
    if (!parsed || typeof parsed !== "object") return null;
    const obj = parsed as Record<string, unknown>;
    if (obj.v !== TOKEN_VERSION) return null;
    const id = Number(obj.id);
    const exp = Number(obj.exp);
    const kind = obj.kind;
    if (!Number.isInteger(id) || id <= 0) return null;
    if (!Number.isFinite(exp) || exp <= 0) return null;
    if (kind !== "video" && kind !== "subtitle") return null;
    const uid = typeof obj.uid === "string" ? obj.uid.slice(0, 120) : "";
    return { v: TOKEN_VERSION, id, kind, exp: Math.floor(exp), uid };
  } catch {
    return null;
  }
}

/**
 * Verify a signed media token for the expected kind.
 * - Wrong / missing / tampered signature -> `{ok:false, reason:"invalid"}` (403)
 * - Valid signature but expired (allowing ±120s clock skew) -> `{ok:false, reason:"expired"}` (401)
 */
export function verifySignedMediaRequest(
  expectedKind: MediaUrlKind,
  input: { p: string | null; sig: string | null },
  options?: { nowMs?: number; env?: Record<string, string | undefined> },
): VerifyResult {
  const env = options?.env ?? process.env;
  const sig = normalizeSig(input.sig);
  const encoded = String(input.p ?? "");
  if (!sig || !encoded) return { ok: false, reason: "invalid" };
  let expected = "";
  try {
    expected = signEncoded(encoded, env);
  } catch {
    expected = "";
  }
  if (!expected) return { ok: false, reason: "invalid" };
  try {
    if (!timingSafeEqual(Buffer.from(sig, "hex"), Buffer.from(expected, "hex"))) {
      return { ok: false, reason: "invalid" };
    }
  } catch {
    return { ok: false, reason: "invalid" };
  }
  const payload = decodePayload(encoded);
  if (!payload) return { ok: false, reason: "invalid" };
  if (payload.kind !== expectedKind) return { ok: false, reason: "invalid" };
  const nowSec = Math.floor((options?.nowMs ?? Date.now()) / 1000);
  if (nowSec > payload.exp + CLOCK_SKEW_SECONDS) return { ok: false, reason: "expired" };
  return { ok: true, id: payload.id, exp: payload.exp, uid: payload.uid, kind: payload.kind, payload };
}

/** Extract token query params from a request URL. */
export function mediaTokenParams(url: URL): { p: string | null; sig: string | null } {
  return { p: url.searchParams.get("p"), sig: url.searchParams.get("sig") };
}
