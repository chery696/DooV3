import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { handleMediaSign, handleMediaStream, handleMediaSubtitle, type MediaHttpDeps } from "./media-http.server.ts";
import { createLocalSmbMockClient, type MockSmbClient } from "./smb-mock.server.ts";
import { resetSmbStateForTests, setSmbClientFactoryForTests } from "./smb.server.ts";
import type { Sql } from "../db";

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
  const build = (
    query: <T>(text: string, params?: unknown[]) => Promise<T[]>,
    transaction: TestSql["transaction"],
  ): TestSql => {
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

const ROOT = path.join(process.cwd());
const SECRET = "integration-secret-0123456789abcdef";
const VIDEO_BYTES = Buffer.alloc(300_000);
for (let i = 0; i < VIDEO_BYTES.length; i += 1) VIDEO_BYTES[i] = (i * 31 + 7) % 251;
const THAI_SRT = "1\n00:00:01,250 --> 00:00:03,500\nสวัสดีจาก HDD\n\n2\n00:00:04,000 --> 00:00:05,000\nบรรทัดที่สอง\n";

let workDir = "";
let pg: PGlite;
let sql: TestSql;
let mock: MockSmbClient;
let videoId = 0;
let subtitleId = 0;
let vipVideoId = 0;
let otherVideoId = 0;
let otherEpisodeId = 0;
let otherTitleId = 0;
const clock = { now: Date.parse("2026-03-01T00:00:00Z") };

const baseEnv: Record<string, string> = {
  NODE_ENV: "test",
  STREAM_SIGNING_SECRET: SECRET,
  SIGN_URL_TTL_SECONDS: "60",
  SMB_HOST: "127.0.0.1",
  SMB_SHARE: "media",
  SMB_USERNAME: "ro",
  SMB_PASSWORD: "test-only",
  SMB_PORT: "445",
  SMB_TIMEOUT_MS: "1000",
  SMB_MAX_CONCURRENT_READS: "8",
  MEDIA_RATE_LIMIT_PER_MIN: "1200",
  MEDIA_MAX_CONCURRENT_PER_USER: "3",
  MEDIA_MAX_CONCURRENT_PER_IP: "24",
};

function deps(
  userId: string | null = null,
  options: { env?: Record<string, string | undefined>; ip?: string } = {},
): MediaHttpDeps {
  return {
    sql: sql as unknown as Sql,
    getSessionUserId: async () => userId,
    env: { ...baseEnv, ...options.env },
    ipKey: () => options.ip ?? "test-ip-default",
    nowMs: () => clock.now,
  };
}

async function signRequest(
  video: number,
  subtitles: number[] = [],
  userId: string | null = null,
  options: { env?: Record<string, string | undefined>; ip?: string } = {},
): Promise<Response> {
  return handleMediaSign(
    new Request("http://localhost/api/media/sign", {
      method: "POST",
      headers: { "content-type": "application/json", "x-forwarded-for": options.ip ?? "10.0.0.5" },
      body: JSON.stringify({ videoId: video, subtitleIds: subtitles }),
    }),
    deps(userId, options),
  );
}

async function signedUrls(video: number, subtitles: number[] = [], userId: string | null = null) {
  const res = await signRequest(video, subtitles, userId);
  assert.equal(res.status, 200);
  return (await res.json()) as {
    ok: boolean;
    ttlSeconds: number;
    url: string;
    expiresAt: string;
    subtitles: { mediaSourceId: number; url: string; expiresAt: string }[];
  };
}

function get(pathAndQuery: string, headers: Record<string, string> = {}, userId: string | null = null) {
  return handleMediaStream(
    new Request(`http://localhost${pathAndQuery}`, {
      method: "GET",
      headers: { "x-forwarded-for": "10.0.0.5", ...headers },
    }),
    deps(userId),
  );
}

const savedEnv: Record<string, string | undefined> = {};

before(async () => {
  for (const key of [
    "SMB_HOST",
    "SMB_SHARE",
    "SMB_USERNAME",
    "SMB_PASSWORD",
    "SMB_PORT",
    "SMB_TIMEOUT_MS",
    "SMB_MAX_CONCURRENT_READS",
    "NODE_ENV",
  ]) {
    savedEnv[key] = process.env[key];
  }
  for (const [key, value] of Object.entries(baseEnv)) {
    if (key.startsWith("SMB_") || key === "NODE_ENV") process.env[key] = value;
  }
  workDir = mkdtempSync(path.join(tmpdir(), "chem-smb-test-"));
  mkdirSync(path.join(workDir, "Movies"), { recursive: true });
  writeFileSync(path.join(workDir, "Movies", "sample.mp4"), VIDEO_BYTES);
  writeFileSync(path.join(workDir, "Movies", "sample.srt"), THAI_SRT, "utf8");

  pg = new PGlite();
  await pg.waitReady;
  for (const name of [
    "0001_auth.sql",
    "0002_chemstream.sql",
    "0003_admin_desk.sql",
    "0004_production.sql",
    "0005_privacy.sql",
    "0006_mfa.sql",
    "0007_media.sql",
    "0008_episode_management.sql",
    "0009_daily_checkin.sql",
    "0010_resilience_features.sql",
    "0011_smb_media_stream.sql",
  ]) {
    await pg.exec(readFileSync(path.join(ROOT, "migrations", name), "utf8"));
  }
  sql = wrap(pg);

  const title = await sql<{ id: number }>`
    insert into titles (slug, title, year, kind, region, cat, genre, vip, price)
    values ('smb-sample', 'SMB Sample', 2026, 'หนัง', 'TH', 'test', 'Drama', false, 0)
    returning id
  `;
  const titleId = title[0].id;
  const ep = await sql<{ id: number }>`
    insert into episodes (title_id, no, title, dur, sort, source_type, hdd_key, is_published, is_vip)
    values (${titleId}, 1, 'ตอนที่ 1', '', 1, 'hdd', 'Movies/sample.mp4', true, false)
    returning id
  `;
  const episodeId = ep[0].id;
  const video = await sql<{ id: number }>`
    insert into media_sources (movie_id, episode_id, source_type, smb_path, file_name, file_size, mime, created_by)
    values (${titleId}, ${episodeId}, 'hdd_smb', 'Movies/sample.mp4', 'sample.mp4', ${VIDEO_BYTES.length}, 'video/mp4', 'test')
    returning id
  `;
  videoId = video[0].id;
  const sub = await sql<{ id: number }>`
    insert into media_sources (movie_id, episode_id, source_type, smb_path, file_name, file_size, mime, created_by)
    values (${titleId}, ${episodeId}, 'hdd_smb_sub', 'Movies/sample.srt', 'sample.srt', ${Buffer.byteLength(THAI_SRT)}, 'text/plain', 'test')
    returning id
  `;
  subtitleId = sub[0].id;
  await sql`
    update episodes set media_source_id = ${videoId}, subtitles = ${JSON.stringify([
      { label: "ไทย", lang: "th", mediaSourceId: subtitleId },
    ])}
    where id = ${episodeId}
  `;

  // VIP title + profile for forbidden tests.
  const vipTitle = await sql<{ id: number }>`
    insert into titles (slug, title, year, kind, region, cat, genre, vip, price)
    values ('smb-vip', 'SMB VIP', 2026, 'หนัง', 'TH', 'test', 'Drama', true, 100)
    returning id
  `;
  const vipEp = await sql<{ id: number }>`
    insert into episodes (title_id, no, title, dur, sort, source_type, hdd_key, is_published, is_vip)
    values (${vipTitle[0].id}, 1, 'ตอนที่ 1', '', 1, 'hdd', 'Movies/sample.mp4', true, true)
    returning id
  `;
  const vipVideo = await sql<{ id: number }>`
    insert into media_sources (movie_id, episode_id, source_type, smb_path, file_name, file_size, mime, created_by)
    values (${vipTitle[0].id}, ${vipEp[0].id}, 'hdd_smb', 'Movies/sample.mp4', 'sample.mp4', ${VIDEO_BYTES.length}, 'video/mp4', 'test')
    returning id
  `;
  vipVideoId = vipVideo[0].id;
  await sql`insert into profiles (user_id, display_name, email, role, banned) values ('member-1', 'Member', 'member@example.com', 'member', false)`;

  // Second episode for cross-episode subtitle rejection.
  const otherTitle = await sql<{ id: number }>`
    insert into titles (slug, title, year, kind, region, cat, genre, vip, price)
    values ('smb-other', 'SMB Other', 2026, 'หนัง', 'TH', 'test', 'Drama', false, 0)
    returning id
  `;
  otherTitleId = otherTitle[0].id;
  const otherEp = await sql<{ id: number }>`
    insert into episodes (title_id, no, title, dur, sort, source_type, hdd_key, is_published, is_vip)
    values (${otherTitleId}, 1, 'ตอนที่ 1', '', 1, 'hdd', 'Movies/sample.mp4', true, false)
    returning id
  `;
  otherEpisodeId = otherEp[0].id;
  const otherVideo = await sql<{ id: number }>`
    insert into media_sources (movie_id, episode_id, source_type, smb_path, file_name, file_size, mime, created_by)
    values (${otherTitleId}, ${otherEpisodeId}, 'hdd_smb', 'Movies/sample.mp4', 'sample.mp4', ${VIDEO_BYTES.length}, 'video/mp4', 'test')
    returning id
  `;
  otherVideoId = otherVideo[0].id;

  mock = createLocalSmbMockClient(workDir);
  resetSmbStateForTests();
  setSmbClientFactoryForTests(() => mock);
});

after(async () => {
  resetSmbStateForTests();
  for (const [key, value] of Object.entries(savedEnv)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  await pg.close();
  rmSync(workDir, { recursive: true, force: true });
});

describe("on-demand signed URL + permission checks", () => {
  it("POST /api/media/sign returns url, expiresAt and ttlSeconds, and batch signs subtitles", async () => {
    clock.now = Date.parse("2026-03-01T00:00:00Z");
    const res = await signRequest(videoId, [subtitleId], "member-1");
    assert.equal(res.status, 200);
    const body = (await res.json()) as {
      url: string;
      expiresAt: string;
      ttlSeconds: number;
      subtitles: { mediaSourceId: number; url: string; expiresAt: string }[];
    };
    assert.equal(body.ttlSeconds, 60);
    assert.ok(body.url.startsWith("/api/media/stream?p="));
    assert.equal(body.expiresAt, new Date((Math.floor(clock.now / 1000) + 60) * 1000).toISOString());
    assert.equal(body.subtitles.length, 1);
    assert.equal(body.subtitles[0].mediaSourceId, subtitleId);
    assert.ok(body.subtitles[0].url.startsWith("/api/media/subtitle?p="));
    // Catalog/list no longer signs: tokens only come from this endpoint.
    const payload = JSON.parse(
      Buffer.from(new URL(body.url, "http://x").searchParams.get("p") ?? "", "base64url").toString("utf8"),
    ) as Record<string, unknown>;
    assert.equal(payload.v, 2);
    assert.equal(payload.kind, "video");
    assert.equal(payload.id, videoId);
    assert.equal(payload.uid, "member-1");
  });

  it("rejects missing/tampered payload or signature and wrong kind with 403 forbidden", async () => {
    const signed = await signedUrls(videoId, [subtitleId], null);
    const url = new URL(signed.url, "http://x");
    const p = url.searchParams.get("p") ?? "";
    const sig = url.searchParams.get("sig") ?? "";
    assert.equal((await get("/api/media/stream")).status, 403);
    const missingSig = await get(`/api/media/stream?p=${encodeURIComponent(p)}`);
    assert.equal(missingSig.status, 403);
    assert.equal(((await missingSig.json()) as { error: string }).error, "forbidden");

    const badSig = await get(`/api/media/stream?p=${encodeURIComponent(p)}&sig=${"0".repeat(64)}`);
    assert.equal(badSig.status, 403);
    assert.equal(((await badSig.json()) as { error: string }).error, "forbidden");

    const decoded = JSON.parse(Buffer.from(p, "base64url").toString("utf8")) as Record<string, unknown>;
    const forgedP = Buffer.from(JSON.stringify({ ...decoded, id: vipVideoId }), "utf8").toString("base64url");
    const forged = await get(`/api/media/stream?p=${forgedP}&sig=${sig}`);
    assert.equal(forged.status, 403);
    assert.equal(((await forged.json()) as { error: string }).error, "forbidden");

    // Subtitle token used on the video endpoint is the wrong kind.
    const subUrl = new URL(signed.subtitles[0].url, "http://x");
    const wrongKind = await get(
      `/api/media/stream?p=${encodeURIComponent(subUrl.searchParams.get("p") ?? "")}&sig=${subUrl.searchParams.get("sig") ?? ""}`,
    );
    assert.equal(wrongKind.status, 403);
  });

  it("rejects viewer mismatch, VIP without entitlement, cross-episode subtitles and missing rows", async () => {
    const memberToken = await signedUrls(videoId, [], "member-1");
    const otherViewer = await get(memberToken.url, {}, "member-2");
    assert.equal(otherViewer.status, 403);
    assert.equal(((await otherViewer.json()) as { error: string }).error, "forbidden");

    const vipGuest = await signRequest(vipVideoId, [], null);
    assert.equal(vipGuest.status, 403);
    assert.equal(((await vipGuest.json()) as { error: string }).error, "forbidden");
    const vipMember = await signRequest(vipVideoId, [], "member-1");
    assert.equal(vipMember.status, 403);
    assert.equal(((await vipMember.json()) as { error: string }).error, "forbidden");

    const crossSub = await signRequest(videoId, [subtitleId], "member-1");
    assert.equal(crossSub.status, 200);
    // Create a subtitle tied to the other episode and verify it cannot be requested with this video.
    const foreignSub = await sql<{ id: number }>`
      insert into media_sources (movie_id, episode_id, source_type, smb_path, file_name, file_size, mime, created_by)
      values (${otherTitleId}, ${otherEpisodeId}, 'hdd_smb_sub', 'Movies/sample.srt', 'sample.srt', ${Buffer.byteLength(THAI_SRT)}, 'text/plain', 'test')
      returning id
    `;
    const mixed = await signRequest(videoId, [foreignSub[0].id], "member-1");
    assert.equal(mixed.status, 403);
    assert.equal(((await mixed.json()) as { error: string }).error, "forbidden");

    const missing = await signRequest(999_999, [], "member-1");
    assert.equal(missing.status, 404);
    assert.ok(otherVideoId > 0);
  });

  it("TTL expiry returns 401 {error:'expired'} and a fresh sign resumes playback", async () => {
    clock.now = Date.parse("2026-03-01T01:00:00Z");
    const first = await signedUrls(videoId, [], null);
    // Within 60s TTL + 120s clock skew: still valid.
    clock.now += 100_000;
    const stillValid = await get(first.url, { Range: "bytes=0-9" });
    assert.equal(stillValid.status, 206);
    // Past TTL + skew: 401 with the exact expired error marker.
    clock.now += 30_000 + 121_000;
    const expired = await get(first.url);
    assert.equal(expired.status, 401);
    const expiredBody = (await expired.json()) as { error: string };
    assert.equal(expiredBody.error, "expired");

    // Player re-signs and continues with the same media (position restore is tested in player-resign.test.ts).
    const fresh = await signedUrls(videoId, [], null);
    assert.notEqual(fresh.url, first.url);
    const resumed = await get(fresh.url, { Range: "bytes=1000-1099" });
    assert.equal(resumed.status, 206);
    const resumedBytes = Buffer.from(await resumed.arrayBuffer());
    assert.deepEqual(resumedBytes, VIDEO_BYTES.subarray(1000, 1100));
  });
});

describe("Range streaming + abort safety through mock SMB client", () => {
  it("serves HEAD and exact 206 byte ranges from the local mock file", async () => {
    clock.now = Date.parse("2026-03-01T02:00:00Z");
    const signed = await signedUrls(videoId, [], null);

    const head = await handleMediaStream(
      new Request(`http://localhost${signed.url}`, { method: "HEAD" }),
      deps(null),
    );
    assert.equal(head.status, 200);
    assert.equal(head.headers.get("accept-ranges"), "bytes");
    assert.equal(head.headers.get("content-length"), String(VIDEO_BYTES.length));
    assert.equal(head.headers.get("content-type"), "video/mp4");
    assert.equal(head.body, null);

    const full = await get(signed.url);
    assert.equal(full.status, 200);
    assert.equal(full.headers.get("accept-ranges"), "bytes");
    assert.equal(full.headers.get("content-length"), String(VIDEO_BYTES.length));
    const fullBytes = Buffer.from(await full.arrayBuffer());
    assert.equal(fullBytes.length, VIDEO_BYTES.length);
    assert.deepEqual(fullBytes.subarray(0, 4096), VIDEO_BYTES.subarray(0, 4096));
    assert.deepEqual(fullBytes.subarray(-4096), VIDEO_BYTES.subarray(-4096));

    const part = await get(signed.url, { Range: "bytes=1000-1999" });
    assert.equal(part.status, 206);
    assert.equal(part.headers.get("content-range"), `bytes 1000-1999/${VIDEO_BYTES.length}`);
    assert.equal(part.headers.get("accept-ranges"), "bytes");
    assert.equal(part.headers.get("content-length"), "1000");
    assert.equal(part.headers.get("content-type"), "video/mp4");
    const partBytes = Buffer.from(await part.arrayBuffer());
    assert.equal(partBytes.length, 1000);
    assert.deepEqual(partBytes, VIDEO_BYTES.subarray(1000, 2000));

    const open = await get(signed.url, { Range: "bytes=299000-" });
    assert.equal(open.status, 206);
    assert.equal(open.headers.get("content-range"), `bytes 299000-299999/${VIDEO_BYTES.length}`);
    assert.deepEqual(Buffer.from(await open.arrayBuffer()), VIDEO_BYTES.subarray(299000));

    const headRange = await handleMediaStream(
      new Request(`http://localhost${signed.url}`, { method: "HEAD", headers: { Range: "bytes=0-99" } }),
      deps(null),
    );
    assert.equal(headRange.status, 206);
    assert.equal(headRange.headers.get("content-length"), "100");
    assert.equal(headRange.headers.get("content-range"), `bytes 0-99/${VIDEO_BYTES.length}`);

    const beyond = await get(signed.url, { Range: "bytes=99999999-" });
    assert.equal(beyond.status, 416);
    assert.equal(beyond.headers.get("content-range"), `bytes */${VIDEO_BYTES.length}`);
  });

  it("destroys the SMB read stream on abort and serves later requests normally without unhandled rejections", async () => {
    clock.now = Date.parse("2026-03-01T03:00:00Z");
    const signed = await signedUrls(videoId, [], null);
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => unhandled.push(reason);
    process.on("unhandledRejection", onUnhandled);
    try {
      const before = { opened: mock.stats.opened, destroyed: mock.stats.destroyed };
      const res = await get(signed.url);
      assert.equal(res.status, 200);
      assert.ok(res.body);
      const reader = res.body.getReader();
      const first = await reader.read();
      assert.equal(first.done, false);
      assert.ok(first.value && first.value.length > 0);
      await reader.cancel("client-abort-test");
      await new Promise((resolve) => setTimeout(resolve, 80));
      assert.ok(mock.stats.opened > before.opened, "mock SMB stream was opened");
      assert.ok(mock.stats.destroyed > before.destroyed, "mock SMB stream was destroyed on abort");

      // A later request must still work (connection cached, slot released).
      const next = await get(signed.url, { Range: "bytes=0-255" });
      assert.equal(next.status, 206);
      assert.deepEqual(Buffer.from(await next.arrayBuffer()), VIDEO_BYTES.subarray(0, 256));
      await new Promise((resolve) => setTimeout(resolve, 30));
      assert.equal(unhandled.length, 0);
    } finally {
      process.off("unhandledRejection", onUnhandled);
    }
  });

  it("409/416-style bad Range and method handling are clean", async () => {
    const signed = await signedUrls(videoId, [], null);
    const post = await handleMediaStream(
      new Request(`http://localhost${signed.url}`, { method: "POST" }),
      deps(null),
    );
    assert.equal(post.status, 405);
    const tooLong = await get(signed.url, { Range: `bytes=${"0-1,".repeat(30)}0-1` });
    assert.equal(tooLong.status, 416);
    const options = await handleMediaStream(
      new Request(`http://localhost${signed.url}`, { method: "OPTIONS" }),
      deps(null),
    );
    assert.equal(options.status, 204);
    assert.match(options.headers.get("access-control-allow-methods") ?? "", /GET, HEAD, OPTIONS/);
  });
});

describe("subtitles WebVTT via signed URL", () => {
  it("returns text/vtt utf-8 converted from SRT (GET + HEAD)", async () => {
    clock.now = Date.parse("2026-03-01T04:00:00Z");
    const signed = await signedUrls(videoId, [subtitleId], null);
    const subUrl = signed.subtitles[0].url;
    const res = await handleMediaSubtitle(new Request(`http://localhost${subUrl}`, { method: "GET" }), deps(null));
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("content-type"), "text/vtt; charset=utf-8");
    const body = await res.text();
    assert.ok(body.startsWith("WEBVTT"));
    assert.ok(body.includes("00:00:01.250 --> 00:00:03.500"));
    assert.ok(body.includes("สวัสดีจาก HDD"));
    assert.ok(body.includes("บรรทัดที่สอง"));
    assert.ok(!body.includes("00:00:01,250"));

    const head = await handleMediaSubtitle(new Request(`http://localhost${subUrl}`, { method: "HEAD" }), deps(null));
    assert.equal(head.status, 200);
    assert.equal(head.headers.get("content-type"), "text/vtt; charset=utf-8");
    assert.equal(head.headers.get("content-length"), String(Buffer.byteLength(body, "utf8")));
    assert.equal(head.body, null);

    // Tampered signature -> 403 (not 401, even after expiry).
    const tamperedUrl = new URL(subUrl, "http://x");
    tamperedUrl.searchParams.set("sig", "f".repeat(64));
    const bad = await handleMediaSubtitle(
      new Request(`http://localhost${tamperedUrl.pathname}${tamperedUrl.search}`, { method: "GET" }),
      deps(null),
    );
    assert.equal(bad.status, 403);
    assert.equal(((await bad.json()) as { error: string }).error, "forbidden");

    // Expired subtitle token -> 401 expired.
    clock.now += 181_000;
    const expired = await handleMediaSubtitle(new Request(`http://localhost${subUrl}`, { method: "GET" }), deps(null));
    assert.equal(expired.status, 401);
    assert.equal(((await expired.json()) as { error: string }).error, "expired");
  });
});

describe("sign endpoint rate limit", () => {
  it("returns 429 + Retry-After when per-user sign limit is exceeded", async () => {
    clock.now = Date.parse("2026-03-01T05:00:00Z");
    const opts = {
      env: {
        SIGN_RATE_LIMIT_PER_USER: "2",
        SIGN_RATE_LIMIT_PER_IP: "100",
        SIGN_RATE_LIMIT_WINDOW_SECONDS: "300",
      },
      ip: "rl-ip-user-test",
    };
    assert.equal((await signRequest(videoId, [], "rl-user-1", opts)).status, 200);
    assert.equal((await signRequest(videoId, [], "rl-user-1", opts)).status, 200);
    const blocked = await signRequest(videoId, [], "rl-user-1", opts);
    assert.equal(blocked.status, 429);
    const retryAfter = blocked.headers.get("retry-after");
    assert.ok(retryAfter && Number(retryAfter) >= 1);
    const body = (await blocked.json()) as { error: string };
    assert.equal(body.error, "rate_limited");
  });

  it("also applies a secondary per-IP ceiling for guests", async () => {
    clock.now = Date.parse("2026-03-01T06:00:00Z");
    const opts = {
      env: {
        SIGN_RATE_LIMIT_PER_USER: "30",
        SIGN_RATE_LIMIT_PER_IP: "1",
        SIGN_RATE_LIMIT_WINDOW_SECONDS: "300",
      },
      ip: "rl-ip-guest-test",
    };
    assert.equal((await signRequest(videoId, [], null, opts)).status, 200);
    const blocked = await signRequest(videoId, [], null, opts);
    assert.equal(blocked.status, 429);
    assert.ok(blocked.headers.get("retry-after"));
  });
});
