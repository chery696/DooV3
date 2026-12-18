import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { uploadLocalRoot } from "../media/hdd.server.ts";
import { ogStorageConfigFromEnv, s3ObjectUrl, type OgStorageConfig } from "./og-s3.ts";
import { signS3Request } from "./og-s3-sign.ts";

/**
 * Where finished cards land. Local disk is the default; a self-hosted
 * S3-compatible bucket (Garage/MinIO on your own VPS) takes over once every
 * `OG_S3_*` variable is set. Both write the same relative key, so switching
 * back and forth never rewrites the database.
 */
export type OgStore = {
  put(key: string, data: Buffer): Promise<void>;
  remove(key: string): Promise<void>;
};

export type OgFetch = (input: string, init: RequestInit) => Promise<{ ok: boolean; status: number }>;

export function localOgStore(env: Record<string, string | undefined> = process.env): OgStore {
  return {
    async put(key, data) {
      const target = path.join(uploadLocalRoot(env), key);
      await mkdir(path.dirname(target), { recursive: true });
      await writeFile(target, data);
    },
    async remove(key) {
      await rm(path.join(uploadLocalRoot(env), key), { force: true });
    },
  };
}

export function s3OgStore(
  config: Extract<OgStorageConfig, { kind: "s3" }>,
  fetchImpl: OgFetch = globalThis.fetch as unknown as OgFetch,
): OgStore {
  const request = async (method: string, key: string, body: Buffer, contentType?: string) => {
    const url = s3ObjectUrl(config, key);
    const headers = signS3Request({
      method,
      url,
      payload: body,
      contentType,
      accessKeyId: config.accessKeyId,
      secretAccessKey: config.secretAccessKey,
      region: config.region,
    });
    const response = await fetchImpl(url, {
      method,
      headers,
      body: method === "PUT" ? new Uint8Array(body) : undefined,
    });
    return response;
  };

  return {
    async put(key, data) {
      const response = await request("PUT", key, data, "image/jpeg");
      if (!response.ok) throw new Error(`OG bucket rejected the upload (${response.status})`);
    },
    async remove(key) {
      const response = await request("DELETE", key, Buffer.alloc(0));
      if (!response.ok && response.status !== 404) {
        throw new Error(`OG bucket rejected the delete (${response.status})`);
      }
    },
  };
}

/** The store for this process: bucket when configured, local disk otherwise. */
export function ogStoreFromEnv(
  env: Record<string, string | undefined> = process.env,
  fetchImpl?: OgFetch,
): OgStore {
  const config = ogStorageConfigFromEnv(env);
  return config.kind === "s3" ? s3OgStore(config, fetchImpl) : localOgStore(env);
}
