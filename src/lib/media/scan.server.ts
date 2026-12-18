/**
 * Import the video files already on the router HDD (server-only).
 *
 * A file name becomes a title and an episode:
 *   Show.S01E02.mp4  -> title "Show", episode 2
 *   Movie.mp4        -> title "Movie", episode 1
 *
 * Nothing is uploaded and no existing episode is overwritten: a scanned file
 * only fills the playback source (`source_type = 'hdd'`, `hdd_key`). Existing
 * metadata (poster, synopsis, VIP price) stays as the owner set it.
 */
import { getSql } from "@/lib/db";
import { writeAudit } from "@/lib/audit.server";
import { slugify } from "@/lib/slug";
import { listHddVideos, hddStatus } from "./hdd.server";
import { parseMediaName, sanitizeHddKey } from "./source";

export type ScanResult = {
  files: number;
  createdTitles: number;
  createdEpisodes: number;
  updatedEpisodes: number;
  skipped: number;
};

const SERIES_NAME = /\bs(?:eason)?\s?\d{1,2}\s?e(?:p|pisode)?\s?\d{1,3}\b|\b\d{1,2}x\d{1,3}\b/i;

export async function scanHddIntoCatalog(options?: { limit?: number }): Promise<ScanResult> {
  if (!hddStatus().configured) {
    throw new Error("ยังไม่ได้ตั้งค่าที่เก็บไฟล์ HDD (HDD_LOCAL_DIR หรือ HDD_BASE_URL)");
  }
  const videos = await listHddVideos({ limit: options?.limit ?? 500 });
  const sql = await getSql();
  const result: ScanResult = {
    files: videos.length,
    createdTitles: 0,
    createdEpisodes: 0,
    updatedEpisodes: 0,
    skipped: 0,
  };

  for (const video of videos) {
    const key = sanitizeHddKey(video.key);
    if (!key) {
      result.skipped += 1;
      continue;
    }
    // A file that already plays from an episode must not become a second title
    // (for example an uploaded film that now lives in the HDD upload folder).
    const alreadyLinked = await sql<{ id: number }>`
      select id from episodes where hdd_key = ${key} or storage_key = ${key} limit 1
    `;
    if (alreadyLinked[0]) {
      result.skipped += 1;
      continue;
    }

    const parsed = parseMediaName(key);
    const isSeries = SERIES_NAME.test(key) || parsed.episode > 1;
    const kind = isSeries ? "ซีรี่ย์" : "หนัง";
    const slug = slugify(parsed.title) || "hdd-video";

    const existingTitle = await sql<{ id: number }>`
      select id from titles where slug = ${slug} limit 1
    `;
    let titleId = existingTitle[0]?.id;
    if (!titleId) {
      const inserted = await sql<{ id: number }>`
        insert into titles (
          slug, title, year, kind, region, cat, genre, vip, price, audio, score,
          poster, blurb, synopsis, parent_cat, runtime, status
        ) values (
          ${slug}, ${parsed.title}, ${new Date().getFullYear()}, ${kind}, 'ไม่ระบุ', 'หนัง', 'Drama',
          false, 0, '', 0, '', 'นำเข้าจาก HDD', 'ไฟล์นี้ถูกสแกนจาก HDD ที่เชื่อมต่อกับเราเตอร์',
          'ดูหนังออนไลน์', '', 'published'
        )
        on conflict (slug) do nothing
        returning id
      `;
      titleId = inserted[0]?.id;
      if (titleId) result.createdTitles += 1;
      if (!titleId) {
        const again = await sql<{ id: number }>`select id from titles where slug = ${slug} limit 1`;
        titleId = again[0]?.id;
      }
    }
    if (!titleId) {
      result.skipped += 1;
      continue;
    }

    const episodeNo = parsed.episode;
    const existingEpisode = await sql<{ id: number }>`
      select id from episodes where title_id = ${titleId} and no = ${episodeNo} limit 1
    `;
    if (existingEpisode[0]) {
      await sql`
        update episodes set
          source_type = 'hdd', hdd_key = ${key}, mime = ${video.mime}, updated_at = now()
        where id = ${existingEpisode[0].id}
      `;
      result.updatedEpisodes += 1;
    } else {
      await sql`
        insert into episodes (title_id, no, dur, src, subtitle, sort, source_type, hdd_key, mime)
        values (${titleId}, ${episodeNo}, '', '', '', ${episodeNo}, 'hdd', ${key}, ${video.mime})
        on conflict (title_id, no) do update set
          source_type = 'hdd', hdd_key = excluded.hdd_key, mime = excluded.mime, updated_at = now()
      `;
      result.createdEpisodes += 1;
    }
  }

  await writeAudit(sql, {
    actorId: "system",
    actorLabel: "hdd-scan",
    action: "media.scan",
    target: "hdd",
    detail: JSON.stringify(result),
  });
  return result;
}
