import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { sameTitlePath, stripEpisode } from "./watch-url.ts";

describe("watch URL helpers", () => {
  it("drops an episode suffix", () => {
    assert.equal(stripEpisode("/series/abc/ep-12"), "/series/abc");
    assert.equal(stripEpisode("/movie/abc"), "/movie/abc");
  });

  it("treats episode switches inside one title as the same page", () => {
    assert.equal(sameTitlePath("/series/abc/ep-2", "/series/abc/ep-3"), true);
    assert.equal(sameTitlePath("/series/abc/ep-2", "/series/abc"), true);
  });

  it("treats different titles as different pages", () => {
    assert.equal(sameTitlePath("/series/abc/ep-2", "/movie/abc"), false);
    assert.equal(sameTitlePath("/", "/movie/abc"), false);
  });
});
