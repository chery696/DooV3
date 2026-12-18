/** Shared media-source authorization for sign / stream / subtitle. */
import type { Sql } from "../db";
import { MediaError } from "./errors.ts";

export type MediaAccessKind = "video" | "subtitle";

export type MediaStreamAccess = {
  mediaId: number;
  kind: MediaAccessKind;
  smbPath: string;
  mime: string;
  fileName: string;
  titleId: number;
  episodeId: number | null;
};

type MediaSourceRow = {
  id: number;
  source_type: string;
  smb_path: string;
  mime: string;
  file_name: string;
  episode_id: number | null;
  movie_id: number | null;
  title_id: number | null;
  title_vip: boolean | null;
  title_status: string | null;
  ep_vip: boolean | null;
  ep_published: boolean | null;
};

function forbidden(message: string, code = "forbidden"): MediaError {
  return new MediaError(403, code, message);
}

/**
 * Authorize one media source id for the verified session user (or guest when
 * userId is null). Checks source type, published state, viewer binding rules
 * done by the caller, and the VIP/unlock entitlement on the server.
 */
export async function authorizeMediaSource(
  sql: Sql,
  mediaId: number,
  kind: MediaAccessKind,
  sessionUserId: string | null,
): Promise<MediaStreamAccess> {
  if (!Number.isInteger(mediaId) || mediaId <= 0) {
    throw new MediaError(404, "media-not-found", "ไม่พบไฟล์สื่อนี้");
  }
  const rows = await sql<MediaSourceRow>`
    select ms.id, ms.source_type, ms.smb_path, ms.mime, ms.file_name, ms.episode_id, ms.movie_id,
           e.title_id, t.vip as title_vip, t.status as title_status,
           e.is_vip as ep_vip, e.is_published as ep_published
    from media_sources ms
    left join episodes e on e.id = ms.episode_id
    left join titles t on t.id = coalesce(e.title_id, ms.movie_id)
    where ms.id = ${mediaId} limit 1
  `;
  const row = rows[0];
  if (!row) throw new MediaError(404, "media-not-found", "ไม่พบไฟล์สื่อนี้");
  const allowedType = kind === "video" ? row.source_type === "hdd_smb" : row.source_type === "hdd_smb_sub";
  if (!allowedType) throw new MediaError(404, "media-not-found", "ไม่พบไฟล์สื่อนี้");
  if (!row.smb_path) throw new MediaError(404, "media-not-found", "ไฟล์นี้ไม่มีพาธบน HDD");
  const titleId = row.title_id ?? row.movie_id;
  if (!titleId || !row.title_status || row.title_status === "draft") {
    throw new MediaError(404, "media-not-found", "ไม่พบเรื่องนี้");
  }
  if (row.ep_published === false) {
    throw new MediaError(404, "media-not-found", "ตอนนี้ยังไม่เผยแพร่");
  }
  const requiresVip = Boolean(row.title_vip) || Boolean(row.ep_vip);
  if (requiresVip) {
    if (!sessionUserId) {
      throw forbidden("เนื้อหานี้สำหรับสมาชิก VIP กรุณาเข้าสู่ระบบก่อน", "vip-required");
    }
    const profile = await sql<{ role: string; banned: boolean; vip: boolean; unlocked: boolean }>`
      select p.role, p.banned,
             (p.vip_until is not null and p.vip_until > now()) as vip,
             exists(select 1 from unlocks u where u.user_id = p.user_id and u.title_id = ${titleId}) as unlocked
      from profiles p where p.user_id = ${sessionUserId} limit 1
    `;
    const p = profile[0];
    if (!p || p.banned) throw forbidden("บัญชีนี้ไม่มีสิทธิ์ดูเนื้อหา VIP", "vip-required");
    if (p.role !== "admin" && !p.vip && !p.unlocked) {
      throw forbidden("เนื้อหานี้สำหรับสมาชิก VIP เท่านั้น", "vip-required");
    }
  }
  return {
    mediaId: Number(row.id),
    kind,
    smbPath: row.smb_path,
    mime: row.mime,
    fileName: row.file_name,
    titleId,
    episodeId: row.episode_id,
  };
}
