import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { isValidSlug, slugify } from "./slug.ts";

describe("slugify", () => {
  it("lowercases and joins words with one dash", () => {
    assert.equal(slugify("  Dark   Forest  "), "dark-forest");
  });

  it("strips accents-free punctuation", () => {
    assert.equal(slugify("Crash Landing on You!"), "crash-landing-on-you");
  });

  it("rejects an empty or Thai-only slug", () => {
    assert.throws(() => slugify("หนุมาน"));
    assert.throws(() => slugify("   "));
  });

  it("accepts an already valid slug", () => {
    assert.equal(slugify("wuxia-sword-master-2"), "wuxia-sword-master-2");
    assert.equal(isValidSlug("wuxia-sword-master-2"), true);
    assert.equal(isValidSlug("-bad-"), false);
  });
});
