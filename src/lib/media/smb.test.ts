import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import {
  buildSmbListing,
  isSmbSubtitleFile,
  isSmbVideoFile,
  joinSmbPath,
  mediaBaseKey,
  normalizeSmbPath,
  smbMimeFor,
  subtitlesToVtt,
} from "./smb-policy.ts";
import {
  buildSignedMediaUrl,
  signUrlTtlSeconds,
  verifySignedMediaRequest,
} from "./stream-token.server.ts";
import {
  decryptSmbPassword,
  encryptSmbPassword,
  resolveSmbConfig,
  saveSmbConfig,
} from "./smb-settings.server.ts";
import { resetSmbStateForTests, testSmbConnection } from "./smb.server.ts";
import { MediaError } from "./errors.ts";
import { resolveSubtitleTracks } from "./subtitles.server.ts";
import type { Sql } from "../db";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");

type TestSql = {
  <T = Record<string, unknown>>(s: TemplateStringsArray, ...v: unknown[]): Promise<T[]>;
  query<T = Record<string, unknown>>(text: string, params?: unknown[]): Promise<T[]>;
  transaction<T>(fn: (tx: TestSql) => Promise<T>): Promise<T>;
};

function wrap(pg: PGlite): TestSql {
  const run =
    (q: { query: (text: string, params?: unknown[]) => Promise<{ rows: unknown[] }> }) =>
    async <T>(text: string, params: unknown[] = []) =>
      (await q.query(text, params)).rows as T[];
  const build = (query: <T>(text: string, params?: unknown[]) => Promise<T[]>, transaction: TestSql["transaction"]): TestSql => {
    const sql = (async <T>(strings: TemplateStringsArray, ...values: unknown[]) => {
      let text = strings[0];
      for (let i = 0; i < values.length; i += 1) text += `$${i + 1}${strings[i + 1]}`;
      return query<T>(text, values);
    }) as TestSql;
    sql.query = query;
    sql.transaction = transaction;
    return sql;
  };
  return build(run(pg), async (fn) =>
    pg.transaction((tx) =>
      fn(
        build(run(tx), async () => {
          throw new Error("nested transaction");
        }),
      ),
    ),
  );
}

async function freshDb(): Promise<{ sql: TestSql; pg: PGlite }> {
  const pg = new PGlite();
  await pg.waitReady;
  for (const name of ["0001_auth.sql", "0002_chemstream.sql", "0011_smb_media_stream.sql"]) {
    await pg.exec(readFileSync(join(root, "migrations", name), "utf8"));
  }
  return { sql: wrap(pg), pg };
}

describe("SMB path + picker policy", () => {
  it("rejects traversal, absolute paths, null bytes and hidden names", () => {
    assert.equal(normalizeSmbPath(""), "");
    assert.equal(normalizeSmbPath("Movies/2025/film.mp4"), "Movies/2025/film.mp4");
    assert.equal(normalizeSmbPath("Movies\\2025\\film.mp4"), "Movies/2025/film.mp4");
    assert.equal(normalizeSmbPath("../etc/passwd"), null);
    assert.equal(normalizeSmbPath("Movies/../../secret.mp4"), null);
    assert.equal(normalizeSmbPath("/Movies/film.mp4"), null);
    assert.equal(normalizeSmbPath("C:\\Movies\\film.mp4"), null);
    assert.equal(normalizeSmbPath("\\\\router\\share\\film.mp4"), null);
    assert.equal(normalizeSmbPath("Movies/film\u0000.mp4"), null);
    assert.equal(normalizeSmbPath(".hidden/film.mp4"), null);
    assert.equal(normalizeSmbPath("a/b/c/d/e/f/g/h/i/j/k/l/m/n.mp4"), null);
    assert.equal(normalizeSmbPath("a/" + "x".repeat(255) + ".mp4"), null);
    assert.equal(normalizeSmbPath("a".repeat(600)), null);
    assert.equal(joinSmbPath("Movies", "../x.mp4"), "");
  });

  it("classifies video/subtitle extensions and sets Content-Type", () => {
    for (const ext of ["mp4", "mkv", "webm", "mov", "avi", "m4v", "ts", "flv", "wmv"]) {
      assert.equal(isSmbVideoFile(`film.${ext}`), true, ext);
      assert.notEqual(smbMimeFor(`film.${ext}`), "application/octet-stream");
    }
    for (const ext of ["srt", "ass", "ssa", "vtt"]) assert.equal(isSmbSubtitleFile(`sub.${ext}`), true, ext);
    assert.equal(isSmbVideoFile("notes.txt"), false);
    assert.equal(smbMimeFor("movie.mkv"), "video/x-matroska");
    assert.equal(smbMimeFor("movie.mp4"), "video/mp4");
    assert.equal(smbMimeFor("movie.webm"), "video/webm");
    assert.equal(mediaBaseKey("Movies/Movie.2024.1080p.mkv"), "movie.2024.1080p");
  });

  it("filters, searches, sorts and auto-pairs same-name subtitles", () => {
    const listing = buildSmbListing(
      "Movies",
      [
        { name: "B.mkv", size: 200, isDirectory: false },
        { name: "A.mp4", size: 100, isDirectory: false },
        { name: "A.srt", size: 10, isDirectory: false },
        { name: "A.th.vtt", size: 10, isDirectory: false },
        { name: "readme.txt", size: 1, isDirectory: false },
        { name: "Season 2", isDirectory: true },
        { name: "../evil.mp4", isDirectory: false },
      ],
    );
    assert.deepEqual(listing.entries.map((e) => e.name), ["Season 2", "A.mp4", "A.srt", "A.th.vtt", "B.mkv"]);
    assert.equal(listing.entries.find((e) => e.name === "Season 2")?.path, "Movies/Season 2");
    assert.deepEqual(listing.subtitlesByVideo["Movies/A.mp4"], ["Movies/A.srt"]);
    assert.equal(listing.subtitlesByVideo["Movies/A.th.vtt"], undefined);
    const all = buildSmbListing("Movies", [{ name: "readme.txt" }, { name: "A.mp4" }], { showAll: true });
    assert.equal(all.entries.length, 2);
    const searched = buildSmbListing("Movies", [{ name: "A.mp4" }, { name: "B.mp4" }], { query: "a." });
    assert.deepEqual(searched.entries.map((e) => e.name), ["A.mp4"]);
  });
});

describe("catalog subtitle tracks are unsigned", () => {
  it("returns mediaSourceId with empty url for HDD subtitles and keeps legacy URLs", () => {
    const tracks = resolveSubtitleTracks(
      JSON.stringify([
        { label: "ไทย", lang: "th", mediaSourceId: 77 },
        { label: "English", lang: "en", url: "https://cdn.example/sub.vtt" },
      ]),
    );
    assert.equal(tracks.length, 2);
    assert.equal(tracks[0].mediaSourceId, 77);
    assert.equal(tracks[0].url, "");
    assert.equal(tracks[1].url, "https://cdn.example/sub.vtt");
    assert.equal(tracks[1].mediaSourceId, undefined);
    // No signed token leaks into the catalog payload.
    assert.ok(!JSON.stringify(tracks).includes("sig="));
  });
});

describe("subtitle conversion to WebVTT", () => {
  it("converts SRT with Thai text and comma decimals", () => {
    const srt = "1\n00:00:01,500 --> 00:00:04,000\nสวัสดีครับ\n\n2\n00:00:05,000 --> 00:00:06,250\n<font color=\"red\">บรรทัด 2</font>\nต่อ\n";
    const vtt = subtitlesToVtt(srt);
    assert.ok(vtt.startsWith("WEBVTT\n\n"));
    assert.ok(vtt.includes("00:00:01.500 --> 00:00:04.000\nสวัสดีครับ"));
    assert.ok(vtt.includes("00:00:05.000 --> 00:00:06.250\nบรรทัด 2\nต่อ"));
  });

  it("converts ASS dialogue lines and keeps existing VTT", () => {
    const ass = "[Script Info]\nTitle: x\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\nDialogue: 0,0:00:01.50,0:00:03.00,Default,,0,0,0,,{\\i1}สวัสดี\\Nบรรทัดสอง\n";
    const vtt = subtitlesToVtt(ass);
    assert.ok(vtt.startsWith("WEBVTT"));
    assert.ok(vtt.includes("00:00:01.500 --> 00:00:03.000\nสวัสดี\nบรรทัดสอง"));
    const existing = "WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nok\n";
    assert.equal(subtitlesToVtt(existing), existing);
  });
});

describe("signed media URLs v2", () => {
  const env = { STREAM_SIGNING_SECRET: "test-secret-123456789012345678901234", SIGN_URL_TTL_SECONDS: "3600" };

  it("signs and verifies video + subtitle tokens bound to media id, kind, expiry and viewer", () => {
    const now = Date.parse("2026-01-01T00:00:00Z");
    const signed = buildSignedMediaUrl("video", 42, "user-1", { env, nowMs: now });
    assert.ok(signed.url.startsWith("/api/media/stream?p="));
    assert.equal(signed.expiresAt, new Date((Math.floor(now / 1000) + 3600) * 1000).toISOString());
    const url = new URL(signed.url, "http://x");
    const token = { p: url.searchParams.get("p"), sig: url.searchParams.get("sig") };
    assert.equal(verifySignedMediaRequest("video", token, { env, nowMs: now + 1000 }).ok, true);
    const decoded = JSON.parse(Buffer.from(token.p ?? "", "base64url").toString("utf8")) as Record<string, unknown>;
    assert.equal(decoded.v, 2);
    assert.equal(decoded.id, 42);
    assert.equal(decoded.kind, "video");
    assert.equal(decoded.uid, "user-1");

    // Wrong kind, viewer, payload tamper or signature tamper must fail as invalid.
    assert.deepEqual(verifySignedMediaRequest("subtitle", token, { env, nowMs: now + 1000 }), { ok: false, reason: "invalid" });
    assert.deepEqual(verifySignedMediaRequest("video", token, { env: { ...env, STREAM_SIGNING_SECRET: "other-secret-1234567890123456789012" }, nowMs: now + 1000 }), { ok: false, reason: "invalid" });
    assert.deepEqual(
      verifySignedMediaRequest("video", { p: token.p, sig: (token.sig ?? "").replace(/^./, "0") }, { env, nowMs: now + 1000 }),
      { ok: false, reason: "invalid" },
    );
    const forgedPayload = Buffer.from(JSON.stringify({ ...decoded, id: 43 }), "utf8").toString("base64url");
    assert.deepEqual(verifySignedMediaRequest("video", { p: forgedPayload, sig: token.sig }, { env, nowMs: now + 1000 }), { ok: false, reason: "invalid" });
    assert.equal(verifySignedMediaRequest("video", { p: null, sig: token.sig }, { env, nowMs: now } as never).ok, false);
    assert.equal(verifySignedMediaRequest("video", { p: token.p, sig: null }, { env, nowMs: now }).ok, false);
    assert.equal(verifySignedMediaRequest("video", { p: "not-base64!", sig: "abc" }, { env, nowMs: now }).ok, false);

    const sub = buildSignedMediaUrl("subtitle", 7, "", { env, nowMs: now });
    assert.ok(sub.url.startsWith("/api/media/subtitle?p="));
    const subUrl = new URL(sub.url, "http://x");
    assert.equal(verifySignedMediaRequest("subtitle", { p: subUrl.searchParams.get("p"), sig: subUrl.searchParams.get("sig") }, { env, nowMs: now + 1000 }).ok, true);
  });

  it("allows ±120s clock skew then reports expired separately", () => {
    const now = Date.parse("2026-01-01T00:00:00Z");
    const signed = buildSignedMediaUrl("video", 42, "", { env, nowMs: now, ttlSeconds: 60 });
    const url = new URL(signed.url, "http://x");
    const token = { p: url.searchParams.get("p"), sig: url.searchParams.get("sig") };
    assert.equal(verifySignedMediaRequest("video", token, { env, nowMs: now + 60_000 + 120_000 }).ok, true);
    assert.deepEqual(verifySignedMediaRequest("video", token, { env, nowMs: now + 60_000 + 121_000 }), {
      ok: false,
      reason: "expired",
    });
  });

  it("fails closed without a signing secret, clamps TTL and fails fast in production", () => {
    assert.equal(signUrlTtlSeconds({}), 3600);
    assert.equal(signUrlTtlSeconds({ SIGN_URL_TTL_SECONDS: "10" }), 10);
    assert.equal(signUrlTtlSeconds({ SIGN_URL_TTL_SECONDS: "999999" }), 86400);
    assert.equal(buildSignedMediaUrl("video", 5, "u", { env: {} }).url, "");
    assert.equal(buildSignedMediaUrl("subtitle", 5, "u", { env: {} }).url, "");
    assert.throws(
      () => buildSignedMediaUrl("video", 5, "u", { env: { NODE_ENV: "production" } }),
      /STREAM_SIGNING_SECRET/,
    );
    assert.throws(
      () => buildSignedMediaUrl("video", 5, "u", { env: { NODE_ENV: "production", STREAM_SIGNING_SECRET: "short" } }),
      /at least 32/,
    );
  });
});

describe("SMB settings storage (SQLite-compatible PGlite)", () => {
  const env = { SMB_CONFIG_SECRET: "config-secret-test" };

  it("encrypts the password and never returns it in public settings", async () => {
    const { sql, pg } = await freshDb();
    try {
      assert.notEqual(encryptSmbPassword("secret-pass", env), "secret-pass");
      const enc = encryptSmbPassword("secret-pass", env);
      assert.ok(!enc.includes("secret-pass"));
      assert.equal(decryptSmbPassword(enc, env), "secret-pass");
      assert.equal(decryptSmbPassword(enc, { SMB_CONFIG_SECRET: "wrong" }), "");

      const saved = await saveSmbConfig(
        sql as unknown as Sql,
        { host: "192.168.1.1", share: "sda1", port: 445, username: "chemstream-ro", root: "Movies", password: "secret-pass" },
        env,
      );
      assert.equal(saved.configured, true);
      assert.equal(saved.hasPassword, true);
      assert.equal(saved.passwordSource, "db");
      assert.equal("password" in saved, false);
      assert.ok(!JSON.stringify(saved).includes("secret-pass"));

      const stored = await sql<{ value: string }>`select value from site_settings where key = 'smb_password_enc'`;
      assert.ok(stored[0].value.startsWith("v1."));
      assert.ok(!stored[0].value.includes("secret-pass"));

      const resolved = await resolveSmbConfig(sql as unknown as Sql, env);
      assert.equal(resolved.config?.password, "secret-pass");
      assert.equal(resolved.config?.host, "192.168.1.1");
      assert.equal(resolved.config?.share, "sda1");
      assert.equal(resolved.config?.root, "Movies");

      // Blank password keeps the stored one; clearPassword removes it.
      await saveSmbConfig(sql as unknown as Sql, { host: "192.168.1.1", share: "sda1", password: "" }, env);
      assert.equal((await resolveSmbConfig(sql as unknown as Sql, env)).config?.password, "secret-pass");
      const cleared = await saveSmbConfig(sql as unknown as Sql, { host: "192.168.1.1", share: "sda1", clearPassword: true }, env);
      assert.equal(cleared.hasPassword, false);
      assert.equal((await resolveSmbConfig(sql as unknown as Sql, env)).config?.password, "");
    } finally {
      await pg.close();
    }
  });

  it("reads env fallback, rejects bad input, and fails closed on invalid stored root", async () => {
    const { sql, pg } = await freshDb();
    try {
      const envResolved = await resolveSmbConfig(sql as unknown as Sql, {
        SMB_HOST: "10.0.0.2",
        SMB_SHARE: "media",
        SMB_USERNAME: "ro",
        SMB_PASSWORD: "envpass",
      });
      assert.equal(envResolved.config?.host, "10.0.0.2");
      assert.equal(envResolved.settings.passwordSource, "env");
      assert.equal(envResolved.config?.password, "envpass");

      await assert.rejects(
        () => saveSmbConfig(sql as unknown as Sql, { host: "bad host/../x", share: "sda1" }, env),
        (e: unknown) => e instanceof MediaError && e.status === 400,
      );
      await assert.rejects(
        () => saveSmbConfig(sql as unknown as Sql, { host: "192.168.1.1", share: "sda1", root: "../etc" }, env),
        (e: unknown) => e instanceof MediaError && e.status === 400,
      );
      await sql`insert into site_settings (key, value) values ('smb_root', '../escape') on conflict (key) do update set value = excluded.value`;
      const broken = await resolveSmbConfig(sql as unknown as Sql, { SMB_HOST: "192.168.1.1", SMB_SHARE: "sda1" });
      assert.equal(broken.config, null);
      assert.equal(broken.settings.configured, false);
    } finally {
      await pg.close();
    }
  });

  it("offline router returns a clean 503 quickly and does not throw raw errors", async () => {
    const { sql, pg } = await freshDb();
    const prev = {
      HOST: process.env.SMB_HOST,
      SHARE: process.env.SMB_SHARE,
      USER: process.env.SMB_USERNAME,
      PASS: process.env.SMB_PASSWORD,
      PORT: process.env.SMB_PORT,
      TIMEOUT: process.env.SMB_TIMEOUT_MS,
    };
    process.env.SMB_HOST = "127.0.0.1";
    process.env.SMB_SHARE = "missing-share";
    process.env.SMB_USERNAME = "ro";
    process.env.SMB_PASSWORD = "wrong";
    process.env.SMB_PORT = "1";
    process.env.SMB_TIMEOUT_MS = "1200";
    try {
      const started = Date.now();
      await assert.rejects(
        () => testSmbConnection(sql as unknown as Sql),
        (e: unknown) => e instanceof MediaError && e.status === 503 && /HDD|SMB|HHD/.test(e.message),
      );
      assert.ok(Date.now() - started < 4000, "offline check must not hang");
    } finally {
      for (const [key, value] of [
        ["SMB_HOST", prev.HOST],
        ["SMB_SHARE", prev.SHARE],
        ["SMB_USERNAME", prev.USER],
        ["SMB_PASSWORD", prev.PASS],
        ["SMB_PORT", prev.PORT],
        ["SMB_TIMEOUT_MS", prev.TIMEOUT],
      ] as const) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
      resetSmbStateForTests();
      await pg.close();
    }
  });
});
