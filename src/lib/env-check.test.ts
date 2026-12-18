import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { adminEmails, checkEnv } from "./env-check.ts";

describe("checkEnv", () => {
  it("accepts a fully configured production environment", () => {
    const issues = checkEnv({
      VERCEL: "1",
      DATABASE_URL: "postgres://user:pass@host/db",
      BETTER_AUTH_SECRET: "x".repeat(40),
      BETTER_AUTH_URL: "https://example.com",
      ADMIN_EMAILS: "owner@example.com",
      ADMIN_PASSWORD: "owner-strong-password",
      STORAGE_ENDPOINT: "https://s3.example.com",
      STORAGE_BUCKET: "media",
      STORAGE_ACCESS_KEY: "key",
      STORAGE_SECRET_KEY: "secret",
      STREAM_SIGNING_SECRET: "s".repeat(40),
    });
    assert.deepEqual(issues, []);
  });

  it("fails production without a database", () => {
    const issues = checkEnv({ VERCEL: "1" });
    assert.ok(issues.some((i) => i.level === "error" && i.key === "DATABASE_URL"));
  });

  it("does not require a database for local development", () => {
    const issues = checkEnv({ NODE_ENV: "development" });
    assert.ok(!issues.some((i) => i.level === "error"));
  });

  it("flags a half-configured object storage", () => {
    const issues = checkEnv({ STORAGE_ENDPOINT: "https://s3.example.com" });
    assert.ok(issues.some((i) => i.level === "error" && i.key === "STORAGE_*"));
  });

  it("refuses the starter admin password on a deployment", () => {
    const issues = checkEnv({ VERCEL: "1", ADMIN_PASSWORD: "123456.Pi" });
    assert.ok(issues.some((i) => i.level === "error" && i.key === "ADMIN_PASSWORD"));
  });

  it("requires UPLOAD_TARGET=hdd to have a HDD source", () => {
    const issues = checkEnv({ UPLOAD_TARGET: "hdd" });
    assert.ok(issues.some((i) => i.level === "error" && i.key === "UPLOAD_TARGET"));
  });

  it("rejects a non-http HDD_BASE_URL", () => {
    const issues = checkEnv({ HDD_BASE_URL: "file:///mnt/hdd" });
    assert.ok(issues.some((i) => i.level === "error" && i.key === "HDD_BASE_URL"));
  });

  it("warns about a short auth secret", () => {
    const issues = checkEnv({ BETTER_AUTH_SECRET: "short" });
    assert.ok(issues.some((i) => i.key === "BETTER_AUTH_SECRET" && i.level === "warn"));
  });
});

describe("adminEmails", () => {
  it("splits, trims and lowercases the allowlist", () => {
    assert.deepEqual(adminEmails({ ADMIN_EMAILS: " A@x.com , b@y.com,," }), ["a@x.com", "b@y.com"]);
  });

  it("returns an empty list when unset", () => {
    assert.deepEqual(adminEmails({}), []);
  });
});
