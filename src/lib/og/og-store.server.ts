import type { Sql } from "../db";

/**
 * Database side of the share-card pipeline. Every function takes the Sql handle
 * so it can be exercised against an in-memory Postgres in tests.
 */

export type CardRow = {
  id: number;
  kind: string;
  title: string;
  year: number;
  poster: string;
  originalTitle: string;
  ogImage: string;
  version: number;
};

export async function loadCardRow(sql: Sql, id: number): Promise<CardRow | null> {
  const rows = await sql<{
    id: number;
    kind: string;
    title: string;
    year: number;
    poster: string | null;
    original_title: string | null;
    og_image: string | null;
    og_image_version: number | null;
  }>`
    select id, kind, title, year, poster, original_title, og_image, og_image_version
    from titles where id = ${id} limit 1
  `;
  const row = rows[0];
  if (!row) return null;
  return {
    id: Number(row.id),
    kind: row.kind ?? "",
    title: row.title ?? "",
    year: Number(row.year ?? 0),
    poster: row.poster ?? "",
    originalTitle: row.original_title ?? "",
    ogImage: row.og_image ?? "",
    version: Number(row.og_image_version ?? 0),
  };
}

export async function markCardStatus(sql: Sql, id: number, status: string, error = ""): Promise<void> {
  await sql`
    update titles
    set og_status = ${status}, og_error = ${error.slice(0, 500)}, og_updated_at = now()
    where id = ${id}
  `;
}

/** Store a finished card and bump the version so every cache picks it up. */
export async function saveCard(
  sql: Sql,
  input: { id: number; storageKey: string; previousVersion: number },
): Promise<number> {
  const nextVersion = Math.max(0, Number(input.previousVersion) || 0) + 1;
  await sql`
    update titles
    set og_image = ${input.storageKey}, og_image_version = ${nextVersion},
        og_status = 'ready', og_error = '', og_updated_at = now()
    where id = ${input.id}
  `;
  return nextVersion;
}

export type CardStatusRow = {
  id: number;
  status: string;
  error: string;
  ogImage: string;
  version: number;
  updatedAt: string | null;
};

export async function readCardStatus(sql: Sql, id: number): Promise<CardStatusRow | null> {
  const rows = await sql<{
    id: number;
    og_status: string;
    og_error: string;
    og_image: string | null;
    og_image_version: number | null;
    og_updated_at: Date | string | null;
  }>`
    select id, og_status, og_error, og_image, og_image_version, og_updated_at
    from titles where id = ${id} limit 1
  `;
  const row = rows[0];
  if (!row) return null;
  return {
    id: Number(row.id),
    status: row.og_status || "idle",
    error: row.og_error || "",
    ogImage: row.og_image || "",
    version: Number(row.og_image_version ?? 0),
    updatedAt: row.og_updated_at ? new Date(row.og_updated_at).toISOString() : null,
  };
}

/** Titles still missing a card, oldest first — the backfill queue. */
export async function titlesMissingCard(sql: Sql, limit = 5_000): Promise<number[]> {
  const rows = await sql<{ id: number }>`
    select id from titles
    where status = 'published' and coalesce(og_image, '') = ''
    order by id
    limit ${limit}
  `;
  return rows.map((row) => Number(row.id));
}

export type BackfillRunRow = {
  id: number;
  status: string;
  total: number;
  done: number;
  failed: number;
  skipped: number;
  actorLabel: string;
  startedAt: string | null;
  finishedAt: string | null;
};

type RawBackfillRun = {
  id: number;
  status: string;
  total: number;
  done: number;
  failed: number;
  skipped: number;
  actor_label: string | null;
  started_at: Date | string | null;
  finished_at: Date | string | null;
};

function toBackfillRun(row: RawBackfillRun): BackfillRunRow {
  const iso = (value: Date | string | null) => (value ? new Date(value).toISOString() : null);
  return {
    id: Number(row.id),
    status: row.status || "running",
    total: Number(row.total ?? 0),
    done: Number(row.done ?? 0),
    failed: Number(row.failed ?? 0),
    skipped: Number(row.skipped ?? 0),
    actorLabel: row.actor_label ?? "",
    startedAt: iso(row.started_at),
    finishedAt: iso(row.finished_at),
  };
}

export async function startBackfillRun(
  sql: Sql,
  input: { actorId: string; actorLabel: string; total: number },
): Promise<number> {
  const rows = await sql<{ id: number }>`
    insert into og_backfill_runs (actor_id, actor_label, status, total)
    values (${input.actorId}, ${input.actorLabel}, 'running', ${input.total})
    returning id
  `;
  return Number(rows[0]?.id ?? 0);
}

export async function updateBackfillRun(
  sql: Sql,
  id: number,
  input: { done: number; failed: number; skipped: number },
): Promise<void> {
  await sql`
    update og_backfill_runs
    set done = ${input.done}, failed = ${input.failed}, skipped = ${input.skipped}
    where id = ${id}
  `;
}

export async function finishBackfillRun(
  sql: Sql,
  id: number,
  input: { status: string; done: number; failed: number; skipped: number },
): Promise<void> {
  await sql`
    update og_backfill_runs
    set status = ${input.status}, done = ${input.done}, failed = ${input.failed},
        skipped = ${input.skipped}, finished_at = now()
    where id = ${id}
  `;
}

export async function readLatestBackfillRun(sql: Sql): Promise<BackfillRunRow | null> {
  const rows = await sql<RawBackfillRun>`
    select id, status, total, done, failed, skipped, actor_label, started_at, finished_at
    from og_backfill_runs order by id desc limit 1
  `;
  return rows[0] ? toBackfillRun(rows[0]) : null;
}

/** A run that is still "running" after a restart will never finish on its own. */
export async function abortBackfillRun(sql: Sql, id: number): Promise<void> {
  await sql`
    update og_backfill_runs
    set status = 'aborted', finished_at = coalesce(finished_at, now())
    where id = ${id} and status = 'running'
  `;
}
