import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { applySecurityHeaders, isStaticAssetPath } from "./headers.ts";

const base = () => new Headers({ "content-type": "text/html", "x-powered-by": "nitro" });

describe("applySecurityHeaders", () => {
  it("adds the hardening headers and removes the framework banner", () => {
    const out = applySecurityHeaders(base(), { pathname: "/", proto: "https" });
    assert.equal(out.get("x-content-type-options"), "nosniff");
    assert.equal(out.get("referrer-policy"), "strict-origin-when-cross-origin");
    assert.equal(out.get("permissions-policy"), "camera=(), microphone=(), geolocation=()");
    assert.equal(out.get("x-powered-by"), null);
    assert.equal(out.get("x-permitted-cross-domain-policies"), "none");
    const csp = out.get("content-security-policy") ?? "";
    assert.match(csp, /default-src 'self'/);
    assert.match(csp, /frame-ancestors [^;]*'self'/);
    assert.match(csp, /object-src 'none'/);
    assert.match(csp, /media-src [^;]*blob:/);
    assert.match(csp, /worker-src 'self' blob:/);
  });

  it("never lets a shared cache store member HTML or API replies", () => {
    for (const pathname of ["/", "/profile", "/api/auth/session", "/health"]) {
      const out = applySecurityHeaders(base(), { pathname, proto: "https" });
      assert.equal(out.get("cache-control"), "private, no-store", pathname);
    }
  });

  it("marks hashed static assets as long-lived immutable", () => {
    assert.equal(isStaticAssetPath("/assets/index-DQLn9v4u.js"), true);
    assert.equal(isStaticAssetPath("/posters/crash.jpg"), true);
    assert.equal(isStaticAssetPath("/profile"), false);
    const out = applySecurityHeaders(new Headers(), { pathname: "/assets/app.css", proto: "https" });
    assert.equal(out.get("cache-control"), "public, max-age=31536000, immutable");
  });

  it("keeps a cache rule that a handler already set", () => {
    const out = applySecurityHeaders(new Headers({ "cache-control": "public, max-age=60" }), {
      pathname: "/",
      proto: "https",
    });
    assert.equal(out.get("cache-control"), "public, max-age=60");
  });

  it("sets HSTS only when the request arrived over HTTPS", () => {
    const https = applySecurityHeaders(new Headers(), { pathname: "/", proto: "https" });
    const http = applySecurityHeaders(new Headers(), { pathname: "/", proto: "http" });
    assert.equal(https.get("strict-transport-security"), "max-age=31536000; includeSubDomains");
    assert.equal(http.get("strict-transport-security"), null);
  });
});
