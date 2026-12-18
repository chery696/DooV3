import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { ogImageHref } from "./og-core.ts";
import {
  ogServeBase,
  ogServeBaseFromEnv,
  ogStorageConfigFromEnv,
  s3ObjectUrl,
} from "./og-s3.ts";
import { signS3Request } from "./og-s3-sign.ts";
import { ogStoreFromEnv, s3OgStore } from "./og-storage.server.ts";

const FULL_ENV = {
  OG_S3_ENDPOINT: "http://127.0.0.1:3900/",
  OG_S3_BUCKET: "chemstream",
  OG_S3_ACCESS_KEY_ID: "garage-key",
  OG_S3_SECRET_ACCESS_KEY: "garage-secret",
};

describe("OG storage config", () => {
  it("stays local until every connection variable is set", () => {
    assert.deepEqual(ogStorageConfigFromEnv({}), { kind: "local" });
    assert.deepEqual(ogStorageConfigFromEnv({ OG_S3_ENDPOINT: "http://box:3900", OG_S3_BUCKET: "b" }), {
      kind: "local",
    });
    const partial = { ...FULL_ENV, OG_S3_SECRET_ACCESS_KEY: "  " };
    assert.equal(ogStorageConfigFromEnv(partial).kind, "local", "blank secrets do not count");
  });

  it("reads a self-hosted S3-compatible bucket", () => {
    const config = ogStorageConfigFromEnv(FULL_ENV);
    assert.equal(config.kind, "s3");
    if (config.kind !== "s3") return;
    assert.equal(config.endpoint, "http://127.0.0.1:3900");
    assert.equal(config.bucket, "chemstream");
    assert.equal(config.region, "us-east-1", "Garage/MinIO do not care about the region");
    assert.equal(config.publicBaseUrl, "http://127.0.0.1:3900/chemstream");
  });

  it("prefers an explicit public base url and trims slashes", () => {
    const config = ogStorageConfigFromEnv({ ...FULL_ENV, OG_S3_PUBLIC_BASE_URL: "https://cdn.example/og/" });
    assert.equal(ogServeBase(config), "https://cdn.example/og");
    assert.equal(ogServeBaseFromEnv(FULL_ENV), "http://127.0.0.1:3900/chemstream");
    assert.equal(ogServeBaseFromEnv({}), "", "local cards keep the /og route");
  });

  it("builds path-style object urls", () => {
    const config = ogStorageConfigFromEnv(FULL_ENV);
    assert.equal(config.kind, "s3");
    if (config.kind !== "s3") return;
    assert.equal(s3ObjectUrl(config, "og/movie-7.jpg"), "http://127.0.0.1:3900/chemstream/og/movie-7.jpg");
  });
});

describe("SigV4 signing", () => {
  const base = {
    method: "PUT",
    url: "http://127.0.0.1:3900/chemstream/og/movie-7.jpg",
    payload: Buffer.from("jpeg-bytes"),
    contentType: "image/jpeg",
    accessKeyId: "garage-key",
    secretAccessKey: "garage-secret",
    region: "us-east-1",
    now: new Date("2026-12-18T10:41:00.000Z"),
  };

  it("signs the payload and every header it sends", () => {
    const headers = signS3Request(base);
    assert.equal(headers["x-amz-date"], "20261218T104100Z");
    assert.match(headers.authorization, /^AWS4-HMAC-SHA256 Credential=garage-key\/20261218\/us-east-1\/s3\/aws4_request, /);
    assert.match(headers.authorization, /SignedHeaders=content-type;host;x-amz-content-sha256;x-amz-date/);
    assert.equal(headers.host, "127.0.0.1:3900");
    assert.equal(headers["x-amz-content-sha256"].length, 64);
  });

  it("is deterministic and changes with the payload or the secret", () => {
    const first = signS3Request(base).authorization;
    assert.equal(signS3Request(base).authorization, first);
    assert.notEqual(signS3Request({ ...base, payload: Buffer.from("other") }).authorization, first);
    assert.notEqual(signS3Request({ ...base, secretAccessKey: "wrong" }).authorization, first);
  });

  it("signs a bodyless delete", () => {
    const headers = signS3Request({ ...base, method: "DELETE", payload: Buffer.alloc(0), contentType: undefined });
    assert.match(headers.authorization, /SignedHeaders=host;x-amz-content-sha256;x-amz-date/);
    assert.equal(headers["content-type"], undefined);
  });
});

describe("OG object store", () => {
  const config = ogStorageConfigFromEnv(FULL_ENV);
  if (config.kind !== "s3") throw new Error("fixture must be complete");

  it("uploads a card to the bucket", async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const store = s3OgStore(config, async (url, init) => {
      calls.push({ url, init });
      return { ok: true, status: 200 };
    });
    await store.put("og/movie-7.jpg", Buffer.from("jpeg"));
    assert.equal(calls.length, 1);
    assert.equal(calls[0]?.url, "http://127.0.0.1:3900/chemstream/og/movie-7.jpg");
    assert.equal(calls[0]?.init.method, "PUT");
    assert.equal((calls[0]?.init.headers as Record<string, string>)["content-type"], "image/jpeg");
  });

  it("reports a rejected upload instead of pretending it worked", async () => {
    const store = s3OgStore(config, async () => ({ ok: false, status: 403 }));
    await assert.rejects(() => store.put("og/movie-7.jpg", Buffer.from("jpeg")), /403/);
  });

  it("treats a missing object on delete as done", async () => {
    const store = s3OgStore(config, async () => ({ ok: false, status: 404 }));
    await store.remove("og/movie-7.jpg");
    const broken = s3OgStore(config, async () => ({ ok: false, status: 500 }));
    await assert.rejects(() => broken.remove("og/movie-7.jpg"), /500/);
  });

  it("falls back to the local store when the bucket is not configured", async () => {
    const local = ogStoreFromEnv({});
    assert.equal(typeof local.put, "function");
    assert.equal(typeof local.remove, "function");
  });
});

describe("og:image href with a bucket", () => {
  it("keeps the site url when cards are local", () => {
    assert.equal(
      ogImageHref({ siteUrl: "https://chemstream.example", ogImage: "og/movie-7.jpg", version: 2 }),
      "https://chemstream.example/og/movie-7.jpg?v=2",
    );
  });

  it("points at the bucket when one serves the cards", () => {
    assert.equal(
      ogImageHref({
        siteUrl: "https://chemstream.example",
        ogImage: "og/movie-7.jpg",
        version: 2,
        serveBase: "https://cdn.example/og",
      }),
      "https://cdn.example/og/og/movie-7.jpg?v=2",
    );
  });

  it("leaves posters and absolute urls alone", () => {
    const base = "https://cdn.example/og";
    assert.equal(
      ogImageHref({ siteUrl: "https://chemstream.example", ogImage: "/posters/a.jpg", serveBase: base }),
      "https://chemstream.example/posters/a.jpg",
    );
    assert.equal(
      ogImageHref({ siteUrl: "https://chemstream.example", ogImage: "https://cdn.example/x.jpg", serveBase: base }),
      "https://cdn.example/x.jpg",
    );
  });
});
