import type { Sql } from "../db";

/**
 * Delete a member's personal data.
 *
 * The profile row stays as an anonymised shell, and the points ledger keeps its
 * rows, so accounting history and audit trails stay valid. Everything that
 * points at the person — likes, watch history, progress, comments, notices,
 * requests and reports — is deleted or detached. The Better Auth `user` row is
 * removed last; its sessions and accounts go with it (ON DELETE CASCADE).
 *
 * Caller must have verified that `userId` is the signed-in member.
 */
export const ANON_NAME = "สมาชิกที่ลบบัญชีแล้ว";

export type AccountPurgeResult = {
  likes: number;
  watchLater: number;
  unlocks: number;
  progress: number;
  comments: number;
  notices: number;
  requests: number;
  reports: number;
  checkins: number;
  removedIdentity: boolean;
};

export async function purgeAccountData(sql: Sql, userId: string): Promise<AccountPurgeResult> {
  return sql.transaction(async (tx) => {
    const likes = await tx<{ title_id: number }>`
      delete from likes where user_id = ${userId} returning title_id
    `;
    const watchLater = await tx<{ title_id: number }>`
      delete from watch_later where user_id = ${userId} returning title_id
    `;
    const unlocks = await tx<{ title_id: number }>`
      delete from unlocks where user_id = ${userId} returning title_id
    `;
    const progress = await tx<{ episode_id: number }>`
      delete from progress where user_id = ${userId} returning episode_id
    `;
    const comments = await tx<{ id: number }>`
      delete from comments where user_id = ${userId} returning id
    `;
    const notices = await tx<{ id: number }>`
      delete from notices where user_id = ${userId} returning id
    `;
    // Requests and reports stay for the admin queue, but lose the author name.
    const requests = await tx<{ id: number }>`
      update film_requests set author = ${ANON_NAME} where user_id = ${userId} returning id
    `;
    const reports = await tx<{ id: number }>`
      update reports set author = ${ANON_NAME} where user_id = ${userId} returning id
    `;
    const checkins = await tx<{ id: number }>`
      delete from daily_checkins where user_id = ${userId} returning id
    `;
    await tx`
      update profiles set display_name = ${ANON_NAME}, email = '', coins = 0,
        vip_until = null, banned = true, role = 'member', updated_at = now()
      where user_id = ${userId}
    `;
    const removed = await tx<{ id: string }>`
      delete from "user" where id = ${userId} returning id
    `;
    return {
      likes: likes.length,
      watchLater: watchLater.length,
      unlocks: unlocks.length,
      progress: progress.length,
      comments: comments.length,
      notices: notices.length,
      requests: requests.length,
      reports: reports.length,
      checkins: checkins.length,
      removedIdentity: removed.length > 0,
    };
  });
}
