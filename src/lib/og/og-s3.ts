/**
 * S3-compatible object storage for share cards (Garage, MinIO, Ceph — anything
 * that speaks the S3 API on your own VPS). Kept free of node:fs and sharp so the
 * signing and URL rules can be unit tested.
 *
 * Deliberately no cloud SDK: a hand-rolled SigV4 PUT/DELETE is ~60 lines and
 * keeps the dependency tree small.
 */

export type OgStorageConfig =
  | { kind: "local" }
  | {
      kind: "s3";
      endpoint: string;
      bucket: string;
      region: string;
      accessKeyId: string;
      secretAccessKey: string;
      publicBaseUrl: string;
    };

const REQUIRED_S3_KEYS = [
  "OG_S3_ENDPOINT",
  "OG_S3_BUCKET",
  "OG_S3_ACCESS_KEY_ID",
  "OG_S3_SECRET_ACCESS_KEY",
] as const;

function value(env: Record<string, string | undefined>, key: string): string {
  return String(env[key] ?? "").trim();
}

/**
 * Local disk unless every connection variable is present. A half-configured
 * bucket must not silently swallow cards, so an incomplete set stays local.
 */
export function ogStorageConfigFromEnv(env: Record<string, string | undefined>): OgStorageConfig {
  const complete = REQUIRED_S3_KEYS.every((key) => value(env, key).length > 0);
  if (!complete) return { kind: "local" };
  const endpoint = value(env, "OG_S3_ENDPOINT").replace(/\/+$/, "");
  const publicBaseUrl = (value(env, "OG_S3_PUBLIC_BASE_URL") || `${endpoint}/${value(env, "OG_S3_BUCKET")}`)
    .replace(/\/+$/, "");
  return {
    kind: "s3",
    endpoint,
    bucket: value(env, "OG_S3_BUCKET"),
    region: value(env, "OG_S3_REGION") || "us-east-1",
    accessKeyId: value(env, "OG_S3_ACCESS_KEY_ID"),
    secretAccessKey: value(env, "OG_S3_SECRET_ACCESS_KEY"),
    publicBaseUrl,
  };
}

/** Path-style URL: Garage/MinIO serve buckets under the endpoint path. */
export function s3ObjectUrl(config: Extract<OgStorageConfig, { kind: "s3" }>, key: string): string {
  const safeKey = key
    .split("/")
    .filter(Boolean)
    .map((segment) => encodeURIComponent(segment))
    .join("/");
  return `${config.endpoint}/${encodeURIComponent(config.bucket)}/${safeKey}`;
}

/** Serve base for meta tags, "" when the local route serves the cards. */
export function ogServeBaseFromEnv(env: Record<string, string | undefined> = process.env): string {
  return ogServeBase(ogStorageConfigFromEnv(env));
}

/** Public URL of a card, or "" when cards are served from the local route. */
export function ogServeBase(config: OgStorageConfig): string {
  return config.kind === "s3" ? config.publicBaseUrl : "";
}
