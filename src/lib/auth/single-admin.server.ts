import type { Sql } from "@/lib/db";
import { designatedAdminEmail } from "./single-admin.ts";

/**
 * Make sure the DB holds at most one admin profile and that, when a designated
 * ADMIN_EMAIL / ADMIN_EMAILS owner exists, that account is the admin.
 * Runs in one transaction so the partial unique index never sees two admins.
 */
export async function reconcileSingleAdmin(
  sql: Sql,
  env: Record<string, string | undefined> = process.env,
): Promise<{ adminId: string | null; demoted: string[] }> {
  const designated = designatedAdminEmail(env);
  return sql.transaction(async (tx) => {
    let targetId: string | null = null;
    if (designated) {
      const target = await tx<{ user_id: string; role: string }>`
        select user_id, role from profiles where lower(email) = ${designated} limit 1
      `;
      if (target[0]) targetId = target[0].user_id;
    }
    const admins = await tx<{ user_id: string }>`
      select user_id from profiles where role = 'admin' order by created_at asc, user_id asc
    `;
    if (!targetId) targetId = admins[0]?.user_id ?? null;
    if (!targetId) return { adminId: null, demoted: [] };

    const demote = admins.map((row) => row.user_id).filter((id) => id !== targetId);
    for (const id of demote) {
      await tx`update profiles set role = 'member', updated_at = now() where user_id = ${id}`;
    }
    await tx`
      update profiles set role = 'admin', updated_at = now()
      where user_id = ${targetId} and role <> 'admin'
    `;
    return { adminId: targetId, demoted: demote };
  });
}
