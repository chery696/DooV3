import { after, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import { PGlite } from "@electric-sql/pglite";
import sharp from "sharp";
import type { Sql } from "../db";
import { createOgQueue } from "./og-queue-core.ts";
import { OgSkipError, readPosterSource, renderOgImage } from "./og-render.server.ts";
import { readCardStatus } from "./og-store.server.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const MIGRATIONS = [
  "0002_chemstream.sql",
  "0003_admin_desk.sql",
  "0004_production.sql",
  "0007_media.sql",
  "0008_episode_management.sql",
  "0012_seo.sql",
  "0013_featured_items.sql",
  "0014_og_images.sql",
  "0015_og_backfill_runs.sql",
];

function wrap(pg: PGlite): Sql {
  const run =
    (q: { query: (text: string, params?: unknown[]) => Promise<{ rows: unknown[] }> }) =>
    async <T>(text: string, params: unknown[] = []) =>
      (await q.query(text, params)).rows as T[];

  const query = run(pg);
  const sql = (async <T>(strings: TemplateStringsArray, ...values: unknown[]) => {
    let text = strings[0];
    for (let i = 0; i < values.length; i += 1) text += `$${i + 1}${strings[i + 1]}`;
    return query<T>(text, values);
  }) as Sql;
  sql.query = query;
  sql.transaction = async (fn) => {
    throw new Error("nested transaction");
  };
  return sql;
}

async function freshDb(): Promise<{ sql: Sql; pg: PGlite }> {
  const pg = new PGlite();
  await pg.waitReady;
  for (const name of MIGRATIONS) {
    await pg.exec(readFileSync(join(root, "migrations", name), "utf8"));
  }
  return { sql: wrap(pg), pg };
}

async function seed(sql: Sql, slug: string, poster: string, kind = "ซีรี่ย์"): Promise<number> {
  const rows = await sql<{ id: number }>`
    insert into titles (slug, title, year, kind, region, cat, genre, vip, audio, score, poster, blurb, status)
    values (${slug}, ${`เรื่อง ${slug}`}, 2024, ${kind}, 'เกาหลี', 'ซีรี่ย์เกาหลี', 'Romance', false, 'พากย์ไทย', 8.1,
            ${poster}, 'โปรย', 'published')
    returning id
  `;
  return Number(rows[0].id);
}

describe("OG job pipeline", () => {
  let sql: Sql;
  let pg: PGlite;
  let cardDir: string;
  let errors: string[];

  beforeEach(async () => {
    ({ sql, pg } = await freshDb());
    cardDir = await mkdtemp(join(tmpdir(), "og-cards-"));
    errors = [];
  });

  after(async () => {
    await rm(cardDir, { recursive: true, force: true });
  });

  const makeQueue = (over: { render?: typeof renderOgImage; timeoutMs?: number } = {}) =>
    createOgQueue({
      getSql: async () => sql,
      cardDir: async () => cardDir,
      readPoster: readPosterSource,
      render: over.render ?? ((input) => renderOgImage(input)),
      siteName: () => "ChemStream+",
      onError: (message) => errors.push(message),
      timeoutMs: over.timeoutMs,
    });

  it("renders a card, stores it and marks the title ready", async () => {
    const id = await seed(sql, "seoul", "/posters/seoul.jpg");
    const queue = makeQueue();
    await queue.enqueue(id);
    await queue.idle();

    const status = await readCardStatus(sql, id);
    assert.equal(status?.status, "ready");
    assert.equal(status?.ogImage, `og/series-${id}.jpg`);
    assert.equal(status?.version, 1);

    const file = join(cardDir, `series-${id}.jpg`);
    assert.ok(existsSync(file), "the card lands in the media root");
    const meta = await sharp(file).metadata();
    assert.equal(meta.width, 1200);
    assert.equal(meta.height, 630);
  });

  it("bumps the version and keeps a single file per title on rebuild", async () => {
    const id = await seed(sql, "seoul", "/posters/seoul.jpg");
    const queue = makeQueue();
    await queue.enqueue(id);
    await queue.idle();
    await queue.enqueue(id);
    await queue.idle();

    const status = await readCardStatus(sql, id);
    assert.equal(status?.version, 2);
    assert.deepEqual(readdirSync(cardDir), [`series-${id}.jpg`], "no leftover temp or duplicate files");
  });

  it("skips a missing poster and records why, without crashing", async () => {
    const id = await seed(sql, "ghost", "/posters/does-not-exist.jpg");
    const queue = makeQueue();
    await queue.enqueue(id);
    await queue.idle();

    const status = await readCardStatus(sql, id);
    assert.equal(status?.status, "skipped");
    assert.ok((status?.error ?? "").length > 0, "the admin sees a reason");
    assert.equal(status?.ogImage, "");
    assert.deepEqual(readdirSync(cardDir), []);
  });

  it("keeps the old card when a rebuild fails", async () => {
    const id = await seed(sql, "seoul", "/posters/seoul.jpg");
    const good = makeQueue();
    await good.enqueue(id);
    await good.idle();

    const broken = makeQueue({
      render: async () => {
        throw new Error("โปสเตอร์เสีย");
      },
    });
    await broken.enqueue(id);
    await broken.idle();

    const status = await readCardStatus(sql, id);
    assert.equal(status?.status, "error");
    assert.equal(status?.error, "โปสเตอร์เสีย");
    assert.equal(status?.ogImage, `og/series-${id}.jpg`);
    assert.equal(status?.version, 1, "a failed rebuild never bumps the version");
    assert.ok(errors.length > 0, "the failure is logged");
  });

  it("times out a stuck job instead of hanging the queue", async () => {
    const id = await seed(sql, "seoul", "/posters/seoul.jpg");
    const queue = makeQueue({
      render: () => new Promise<Buffer>(() => undefined),
      timeoutMs: 30,
    });
    await queue.enqueue(id);
    await queue.idle();
    const status = await readCardStatus(sql, id);
    assert.equal(status?.status, "error");
    assert.match(status?.error ?? "", /30 วินาที/);
  });

  it("reports a job abandoned by a restart instead of polling forever", async () => {
    const id = await seed(sql, "seoul", "/posters/seoul.jpg");
    const queue = makeQueue({ timeoutMs: 20 });
    await sql`
      update titles set og_status = 'running', og_updated_at = now() - interval '10 minutes'
      where id = ${id}
    `;
    const status = await queue.status(id);
    assert.equal(status?.status, "error");
    assert.match(status?.error ?? "", /รีสตาร์ท/);
    assert.equal((await readCardStatus(sql, id))?.status, "error");
  });

  it("leaves a job that is still in flight alone", async () => {
    const id = await seed(sql, "seoul", "/posters/seoul.jpg");
    let release: (buffer: Buffer) => void = () => {};
    const queue = makeQueue({
      render: () => new Promise<Buffer>((resolve) => { release = resolve; }),
      timeoutMs: 5_000,
    });
    await queue.enqueue(id);
    const status = await queue.status(id);
    assert.ok(status?.status === "queued" || status?.status === "running", `unexpected ${status?.status}`);
    release(await renderOgImage({
      poster: await readPosterSource("/posters/seoul.jpg"),
      title: "x",
      originalTitle: "",
      year: 2024,
      siteName: "ChemStream+",
    }));
    await queue.idle();
  });

  it("builds only the titles that are still missing a card", async () => {
    const done = await seed(sql, "done", "/posters/seoul.jpg");
    const missing = await seed(sql, "missing", "/posters/wuxia.jpg");
    const queue = makeQueue();
    await queue.enqueue(done);
    await queue.idle();

    const state = await queue.startBackfill({ id: "admin", label: "admin@test" });
    await queue.idle();
    const final = queue.backfillStatus();

    assert.ok(state.total >= 1);
    assert.equal((await readCardStatus(sql, missing))?.status, "ready");
    assert.equal((await readCardStatus(sql, done))?.version, 1, "an existing card is not rebuilt");
    assert.ok(final.done >= 1);
    assert.equal(final.running, false);
  });

  it("stops a backfill when the admin cancels", async () => {
    for (const slug of ["a", "b", "c"]) await seed(sql, slug, "/posters/seoul.jpg");
    const queue = makeQueue();
    await queue.startBackfill({ id: "admin", label: "admin@test" });
    const cancelled = queue.cancelBackfill();
    await queue.idle();
    assert.equal(cancelled.running, true);
    assert.equal(queue.backfillStatus().running, false);
  });

  it("writes cards to a self-hosted bucket when one is configured", async () => {
    const id = await seed(sql, "seoul", "/posters/seoul.jpg");
    const puts: string[] = [];
    const removed: string[] = [];
    const queue = createOgQueue({
      getSql: async () => sql,
      cardDir: async () => cardDir,
      store: {
        put: async (key) => {
          puts.push(key);
        },
        remove: async (key) => {
          removed.push(key);
        },
      },
      readPoster: readPosterSource,
      render: (input) => renderOgImage(input),
      siteName: () => "ChemStream+",
      onError: (message) => errors.push(message),
    });
    await queue.enqueue(id);
    await queue.idle();

    assert.deepEqual(puts, [`og/series-${id}.jpg`]);
    assert.equal((await readCardStatus(sql, id))?.status, "ready");
    assert.equal(existsSync(join(cardDir, `series-${id}.jpg`)), false, "nothing lands on local disk");

    await queue.enqueue(id);
    await queue.idle();
    assert.deepEqual(removed, [], "the same key is overwritten, not deleted");
  });

  it("keeps the backfill counts after a restart", async () => {
    await seed(sql, "a", "/posters/seoul.jpg");
    await seed(sql, "b", "/posters/wuxia.jpg");
    const queue = makeQueue();
    const started = await queue.startBackfill({ id: "admin", label: "admin@test" });
    assert.ok(started.runId > 0, "the run is recorded");
    await queue.idle();

    const finished = await queue.lastBackfill();
    assert.equal(finished?.status, "finished");
    assert.equal(finished?.actorLabel, "admin@test");
    assert.ok((finished?.total ?? 0) >= 2);
    assert.equal(finished?.done, finished?.total, "every queued title was processed");

    const restarted = makeQueue();
    const remembered = await restarted.lastBackfill();
    assert.equal(remembered?.status, "finished");
    assert.equal(remembered?.done, finished?.done);
    assert.equal(restarted.backfillStatus().running, false);
  });

  it("marks a backfill left running by a restart as aborted", async () => {
    await sql`
      insert into og_backfill_runs (actor_id, actor_label, status, total, done)
      values ('admin', 'admin@test', 'running', 40, 12)
    `;
    const restarted = makeQueue();
    const row = await restarted.lastBackfill();
    assert.equal(row?.status, "aborted");
    assert.equal(row?.done, 12, "the counts that were written survive");
    assert.ok(row?.finishedAt);
    const again = await restarted.lastBackfill();
    assert.equal(again?.status, "aborted", "the row is rewritten, not recomputed");
  });

  it("treats a skip error class from the renderer as 'skipped'", async () => {
    const id = await seed(sql, "small", "/posters/seoul.jpg");
    const queue = makeQueue({
      render: async () => {
        throw new OgSkipError("โปสเตอร์เล็กเกินไป");
      },
    });
    await queue.enqueue(id);
    await queue.idle();
    assert.equal((await readCardStatus(sql, id))?.status, "skipped");
  });
});
