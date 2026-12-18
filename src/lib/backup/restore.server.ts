import type { Sql } from "../db";
import type { BackupPayload } from "../backup";

export type RestoreResult = { titles: number; episodes: number; skipped: string[] };

type Row = Record<string, unknown>;

const text = (row: Row, key: string, fallback = ""): string => {
  const v = row[key];
  return v == null ? fallback : String(v);
};
const int = (row: Row, key: string, fallback = 0): number => {
  const n = Number(row[key]);
  return Number.isFinite(n) ? n : fallback;
};

/**
 * Merge-restore a validated backup.
 *
 * Two protections, both learned from real failures:
 * 1. **Slug conflicts** — a backup title whose slug is now owned by a different
 *    id would hit `titles_slug_key` and abort the whole restore. That row is
 *    skipped with a warning instead; everything else still restores.
 * 2. **Savepoints** — any other per-row error rolls back only that row, never
 *    the whole batch, so one bad record cannot lose a restore.
 *
 * Nothing is deleted: rows are upserted by id, so a restore cannot wipe live
 * data. Runs inside the caller's transaction when one is open.
 */
export async function restoreBackupData(sql: Sql, payload: BackupPayload): Promise<RestoreResult> {
  let titles = 0;
  let episodes = 0;
  const skipped: string[] = [];
  const restored = new Set<number>();

  const run = async (tx: Sql): Promise<void> => {
    for (const row of payload.titles) {
      const id = int(row, "id");
      const slug = text(row, "slug");
      if (!id || !slug) {
        skipped.push(`ข้ามเรื่องที่ไม่มี id หรือ slug`);
        continue;
      }
      const owner = await tx<{ id: number }>`select id from titles where slug = ${slug}`;
      if (owner[0] && Number(owner[0].id) !== id) {
        skipped.push(`ข้ามเรื่อง id ${id} (${slug}) เพราะ slug ถูกใช้โดย id ${owner[0].id}`);
        continue;
      }
      try {
        await tx`savepoint restore_title`;
        await tx`
          insert into titles (
            id, slug, title, year, kind, region, cat, genre, vip, price, audio, score,
            poster, blurb, synopsis, parent_cat, runtime, status, backdrop
          ) values (
            ${id}, ${slug}, ${text(row, "title")}, ${int(row, "year")},
            ${text(row, "kind", "หนัง")}, ${text(row, "region")}, ${text(row, "cat")},
            ${text(row, "genre")}, ${Boolean(row.vip)}, ${int(row, "price")},
            ${text(row, "audio")}, ${int(row, "score")}, ${text(row, "poster")},
            ${text(row, "blurb")}, ${text(row, "synopsis")}, ${text(row, "parent_cat")},
            ${text(row, "runtime")}, ${text(row, "status", "published")}, ${text(row, "backdrop")}
          )
          on conflict (id) do update set
            slug = excluded.slug, title = excluded.title, year = excluded.year, kind = excluded.kind,
            region = excluded.region, cat = excluded.cat, genre = excluded.genre, vip = excluded.vip,
            price = excluded.price, audio = excluded.audio, score = excluded.score, poster = excluded.poster,
            blurb = excluded.blurb, synopsis = excluded.synopsis, parent_cat = excluded.parent_cat,
            runtime = excluded.runtime, status = excluded.status, backdrop = excluded.backdrop,
            updated_at = now()
        `;
        await tx`release savepoint restore_title`;
        restored.add(id);
        titles += 1;
      } catch (err) {
        await tx`rollback to savepoint restore_title`;
        skipped.push(`ข้ามเรื่อง id ${id}: ${err instanceof Error ? err.message : "ข้อผิดพลาด"}`);
      }
    }

    for (const row of payload.episodes) {
      const titleId = int(row, "title_id");
      const no = int(row, "no");
      if (!restored.has(titleId)) continue;
      try {
        await tx`savepoint restore_episode`;
        await tx`
          insert into episodes (title_id, no, dur, src, subtitle, sort)
          values (
            ${titleId}, ${no}, ${text(row, "dur")}, ${text(row, "src")},
            ${text(row, "subtitle")}, ${int(row, "sort") || no || 1}
          )
          on conflict (title_id, no) do update set
            dur = excluded.dur, src = excluded.src, subtitle = excluded.subtitle,
            sort = excluded.sort, updated_at = now()
        `;
        await tx`release savepoint restore_episode`;
        episodes += 1;
      } catch (err) {
        await tx`rollback to savepoint restore_episode`;
        skipped.push(`ข้ามตอน ${titleId}/${no}: ${err instanceof Error ? err.message : "ข้อผิดพลาด"}`);
      }
    }

    for (const row of payload.settings) {
      const key = text(row, "key");
      if (!key || key === "instance_id") continue;
      await tx`
        insert into site_settings (key, value) values (${key}, ${text(row, "value")})
        on conflict (key) do update set value = excluded.value
      `;
    }

    for (const row of payload.redirects) {
      const oldSlug = text(row, "old_slug");
      const titleId = int(row, "title_id");
      if (!oldSlug || !restored.has(titleId)) continue;
      await tx`
        insert into slug_redirects (old_slug, title_id) values (${oldSlug}, ${titleId})
        on conflict (old_slug) do update set title_id = excluded.title_id
      `;
    }
  };

  await sql.transaction(run);
  return { titles, episodes, skipped };
}
