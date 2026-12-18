import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { CrossSiteRequestError, assertSameSiteRequestFor } from "./same-site.ts";

function request(
  url: string,
  init: { method?: string; headers?: Record<string, string> } = {},
): Request {
  return new Request(url, { method: init.method ?? "POST", headers: init.headers });
}

function assertBlocked(req: Request): void {
  assert.throws(
    () => assertSameSiteRequestFor(req),
    (error: unknown) => error instanceof CrossSiteRequestError && error.status === 403,
  );
}

describe("assertSameSiteRequestFor (CSRF / Fetch Metadata)", () => {
  it("blocks cross-site and same-site scripted requests", () => {
    assertBlocked(
      request("https://app.example/api/media/upload", {
        headers: { origin: "https://evil.example", "sec-fetch-site": "cross-site" },
      }),
    );
    assertBlocked(
      request("https://app.example/api/media/upload", {
        headers: { origin: "https://sibling.grok.me", "sec-fetch-site": "same-site" },
      }),
    );
  });

  it("allows normal top-level GET navigation", () => {
    assert.doesNotThrow(() =>
      assertSameSiteRequestFor(
        request("https://app.example/t/abc", {
          method: "GET",
          headers: {
            "sec-fetch-site": "cross-site",
            "sec-fetch-mode": "navigate",
            "sec-fetch-dest": "document",
          },
        }),
      ),
    );
  });

  it("blocks cross-site embed/object GET navigations", () => {
    assertBlocked(
      request("https://app.example/api/media/hdd?key=a.mp4", {
        method: "GET",
        headers: {
          "sec-fetch-site": "cross-site",
          "sec-fetch-mode": "navigate",
          "sec-fetch-dest": "embed",
        },
      }),
    );
  });

  it("allows same-origin unsafe requests with matching Origin", () => {
    assert.doesNotThrow(() =>
      assertSameSiteRequestFor(
        request("https://app.example/api/media/upload", {
          headers: { origin: "https://app.example", "sec-fetch-site": "same-origin" },
        }),
      ),
    );
    assert.doesNotThrow(() =>
      assertSameSiteRequestFor(
        request("https://app.example/api/media/upload", {
          headers: { origin: "https://app.example" },
        }),
      ),
    );
  });

  it("accepts proxy-forwarded host and protocol", () => {
    assert.doesNotThrow(() =>
      assertSameSiteRequestFor(
        request("http://internal:3000/api/media/upload", {
          headers: {
            host: "internal:3000",
            "x-forwarded-host": "preview.grok.me",
            "x-forwarded-proto": "https",
            origin: "https://preview.grok.me",
          },
        }),
      ),
    );
  });

  it("blocks unsafe requests whose Origin does not match the host", () => {
    assertBlocked(
      request("https://app.example/api/media/upload", {
        headers: { origin: "https://evil.example" },
      }),
    );
    assertBlocked(
      request("https://app.example/api/media/upload", {
        headers: { origin: "not a url" },
      }),
    );
  });

  it("blocks Sec-Fetch-Site cross-site even without Origin", () => {
    assertBlocked(
      request("https://app.example/api/media/upload", {
        headers: { "sec-fetch-site": "cross-site" },
      }),
    );
  });

  it("allows non-browser requests without Fetch Metadata or Origin", () => {
    assert.doesNotThrow(() =>
      assertSameSiteRequestFor(request("https://app.example/api/media/upload")),
    );
  });

  it("ignores safe methods even with a foreign Origin", () => {
    assert.doesNotThrow(() =>
      assertSameSiteRequestFor(
        request("https://app.example/api/media/hdd?key=a.mp4", {
          method: "GET",
          headers: { origin: "https://evil.example" },
        }),
      ),
    );
  });
});
