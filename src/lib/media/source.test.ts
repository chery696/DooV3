import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  buildEpisodeSource,
  formatSubtitleTracks,
  hddPlaybackUrl,
  isHlsUrl,
  parseMediaName,
  parseSubtitleTracks,
  redactMediaError,
  resolveSrc,
  sanitizeHddKey,
  videoMimeFor,
} from "./source.ts";

describe("sanitizeHddKey", () => {
  it("keeps a normal relative path", () => {
    assert.equal(sanitizeHddKey("Movies/Action/film.mp4"), "Movies/Action/film.mp4");
    assert.equal(sanitizeHddKey("  ./Movies//film.mp4  "), "Movies/film.mp4");
    assert.equal(sanitizeHddKey("Movies\\film.mp4"), "Movies/film.mp4");
  });

  it("rejects traversal and absolute paths", () => {
    for (const bad of ["../etc/passwd", "Movies/../../secret.mp4", "/storage/emulated/0/a.mp4", "C:\\media\\a.mp4", "", "  ", "a\u0000b.mp4", "a<b.mp4", ".hidden/a.mp4", "Movies/name.mp4."]) {
      assert.equal(sanitizeHddKey(bad), "", `expected "" for ${JSON.stringify(bad)}`);
    }
  });

  it("rejects an over-long key", () => {
    assert.equal(sanitizeHddKey("a".repeat(513)), "");
  });
});

describe("hddPlaybackUrl", () => {
  it("encodes each path and never exposes a server path", () => {
    assert.equal(hddPlaybackUrl("Movies/Happy Gilmore.mp4"), "/api/media/hdd?key=Movies%2FHappy%20Gilmore.mp4");
    assert.equal(hddPlaybackUrl("../x"), "");
  });
});

describe("resolveSrc", () => {
  it("accepts https, site paths and IPFS CIDs only", () => {
    assert.equal(resolveSrc("https://cdn.example.com/a.m3u8"), "https://cdn.example.com/a.m3u8");
    assert.equal(resolveSrc("/media/a.mp4"), "/media/a.mp4");
    assert.match(resolveSrc("QmYwAPJzv5CZsnAzt8auVZRn4Z7p7p7p7p7p7p7p7p7p7p7p7p7p7p"), /^https:\/\/ipfs\.io\//);
    for (const bad of ["javascript:alert(1)", "//evil.example/x", "ftp://host/a.mp4", ""] ) {
      assert.equal(resolveSrc(bad), "");
    }
  });

  it("rejects data URIs, credentials, backslash tricks and private/loopback hosts", () => {
    const bad = [
      "data:video/mp4;base64,AAAA",
      "https://user:pass@cdn.example.com/a.mp4",
      "/\\\\evil.example/a.mp4",
      "https://127.0.0.1/a.mp4",
      "https://10.0.0.8/a.mp4",
      "https://192.168.1.20/a.mp4",
      "http://169.254.169.254/latest/meta-data",
      "http://localhost:8080/a.mp4",
      "https://[::1]/a.mp4",
      "https://cdn.example.com/a.mp4\nX-Injected: 1",
    ];
    for (const value of bad) {
      assert.equal(resolveSrc(value), "", `expected "" for ${JSON.stringify(value)}`);
    }
  });

  it("detects HLS links", () => {
    assert.equal(isHlsUrl("https://cdn.example.com/master.m3u8"), true);
    assert.equal(isHlsUrl("https://cdn.example.com/a.mp4"), false);
  });
});

describe("buildEpisodeSource", () => {
  it("builds an https source with a fallback and subtitle tracks", () => {
    const source = buildEpisodeSource({
      sourceType: "url",
      url: "https://cdn.example.com/a.m3u8",
      fallbackUrl: "https://cdn.example.com/a.mp4",
      subtitles: JSON.stringify([{ label: "ไทย", lang: "th", url: "https://cdn.example.com/th.vtt" }]),
    });
    assert.equal(source.src, "https://cdn.example.com/a.m3u8");
    assert.equal(source.fallback, "https://cdn.example.com/a.mp4");
    assert.equal(source.subtitles[0]?.url, "https://cdn.example.com/th.vtt");
    assert.equal(source.label, "ลิงก์ภายนอก");
  });

  it("routes HDD and upload keys through the media endpoint", () => {
    const hdd = buildEpisodeSource({ sourceType: "hdd", hddKey: "Movies/a.mp4" });
    assert.equal(hdd.src, "/api/media/hdd?key=Movies%2Fa.mp4");
    const upload = buildEpisodeSource({ sourceType: "upload", storageKey: "uploads/b.mp4" });
    assert.equal(upload.src, "/api/media/hdd?key=uploads%2Fb.mp4");
    assert.equal(upload.label, "อัปโหลดเข้าเซิร์ฟเวอร์");
  });

  it("drops every URL when the viewer may not play", () => {
    const locked = buildEpisodeSource({
      sourceType: "hdd",
      hddKey: "Movies/a.mp4",
      url: "https://cdn.example.com/a.mp4",
      visible: false,
    });
    assert.equal(locked.src, "");
    assert.equal(locked.fallback, "");
    assert.deepEqual(locked.subtitles, []);
    assert.equal(locked.sourceType, "hdd");
  });

  it("does not repeat the fallback when it equals the primary", () => {
    const source = buildEpisodeSource({ sourceType: "url", url: "https://x.example/a.mp4", fallbackUrl: "https://x.example/a.mp4" });
    assert.equal(source.fallback, "");
  });
});

describe("subtitles", () => {
  it("parses JSON and pipe-line formats", () => {
    assert.equal(parseSubtitleTracks('[{"label":"EN","lang":"en","url":"https://x.example/en.vtt"}]')[0]?.lang, "en");
    assert.equal(parseSubtitleTracks("ไทย|th|https://x.example/th.vtt")[0]?.label, "ไทย");
    assert.deepEqual(parseSubtitleTracks("bad line without url"), []);
    assert.deepEqual(parseSubtitleTracks('[{"label":"x","url":"javascript:alert(1)"}]'), []);
  });

  it("round-trips through the admin text format", () => {
    const tracks = parseSubtitleTracks("ไทย|th|/subs/th.vtt\nEN|en|https://x.example/en.vtt");
    const text = formatSubtitleTracks(tracks);
    assert.match(text, /ไทย\|th\|\/subs\/th\.vtt/);
    assert.equal(parseSubtitleTracks(text).length, 2);
  });
});

describe("parseMediaName", () => {
  it("reads S01E02 names", () => {
    assert.deepEqual(parseMediaName("Shows/The.Bear.S01E02.1080p.mkv"), {
      title: "The Bear",
      season: 1,
      episode: 2,
    });
  });

  it("falls back to a single movie episode", () => {
    assert.deepEqual(parseMediaName("Happy Gilmore.mp4"), {
      title: "Happy Gilmore",
      season: 1,
      episode: 1,
    });
  });
});

describe("redactMediaError", () => {
  it("removes server paths, hosts and IP addresses", () => {
    const text = redactMediaError("ENOENT /data/data/com.termux/files/home/a.mp4 at 192.168.1.5");
    assert.ok(!text.includes("/data/"));
    assert.ok(!text.includes("192.168"));
    assert.ok(text.length > 0);
  });
});

describe("videoMimeFor", () => {
  it("maps supported extensions and rejects others", () => {
    assert.equal(videoMimeFor("a.mp4"), "video/mp4");
    assert.equal(videoMimeFor("a.m3u8"), "application/vnd.apple.mpegurl");
    assert.equal(videoMimeFor("a.exe"), "");
  });
});
