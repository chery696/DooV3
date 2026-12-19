import { createMiddleware, createServerFn } from "@tanstack/react-start";
import { notFound } from "@tanstack/react-router";
import { z } from "zod";
import { randomUUID } from "node:crypto";
import { hashPassword } from "better-auth/crypto";
import { getSql, type Sql } from "@/lib/db";
import { authMiddleware } from "@/lib/auth/middleware";
import { checkEnv } from "@/lib/env-check";
import { type AuditRow, listAudit, writeAudit } from "@/lib/audit.server";
import { applyPointDelta, pointsHistory, vipHistory } from "@/lib/points/ledger.server";
import {
  checkinDateString,
  checkinPointsFor,
  shiftDateString,
} from "@/lib/points/checkin-policy";
import { applyDailyCheckin, readCheckinConfig } from "@/lib/points/checkin.server";
import { isDesignatedAdmin } from "@/lib/auth/single-admin";
import { requireAdminStepUp } from "@/lib/auth/step-up.server";
import {
  VIP_CODE_INVALID_MESSAGE,
  generateVipCode,
  hashVipCode,
  normalizeVipCode,
  vipCodePrefix,
} from "@/lib/vip/codes";
import { redeemVipCodeTx } from "@/lib/vip/redeem.server";
import { normalizeChatDraft } from "@/lib/chat/policy";
import { composeOgTitle, ogImageHref, sanitizeOriginalTitle } from "@/lib/og/og-core";
import { ogServeBaseFromEnv } from "@/lib/og/og-s3";
import { getSiteConfig } from "@/lib/seo/config";
import {
  backfillStatus,
  cancelBackfill,
  enqueueOgImage,
  lastBackfill,
  ogStatusFor,
  startBackfill,
  type BackfillRunRow,
} from "@/lib/og/og-queue.server";
import { ANON_COOKIE, isValidAnonId, maskIp, ONLINE_WINDOW_MS } from "@/lib/presence/presence";
import {
  clearWatchHistoryRows,
  listWatchHistory,
  recordTitleView,
  type WatchHistoryRow,
} from "@/lib/discovery/watch-history.server";
import {
  deleteRatingById,
  listRecentRatings,
  loadTitleRatings,
  removeRating,
  saveRating,
  setRatingHidden,
  REVIEW_PAGE_SIZE,
} from "@/lib/ratings/rating.server";
import { normalizeReview, validStars } from "@/lib/ratings/rating";
import {
  enforceMemoryRateLimit,
  enforceRateLimit,
  enforceRequestMemoryRateLimit,
} from "@/lib/security/rate-limit.server";
import { sanitizeServerFnError } from "@/lib/resilience.server";
import { validateBackupPayload } from "@/lib/backup";
import { restoreBackupData } from "@/lib/backup/restore.server";
import { listSecurityLogs, logSecurityEvent } from "@/lib/privacy/security.server";
import { prunePrivacyData } from "@/lib/privacy/retention.server";
import { purgeAccountData } from "@/lib/privacy/account.server";
import { slugify } from "@/lib/slug";
import { buildEpisodeSource, normalizeSourceType, sanitizeHddKey } from "@/lib/media/source";
import { resolveSubtitleTracks } from "@/lib/media/subtitles.server";
import {
  listSmbDirectory,
  requireSmbConfig,
  smbStatus,
  statSmbFile,
  testSmbConnection,
} from "@/lib/media/smb.server";
import { saveSmbConfig } from "@/lib/media/smb-settings.server";
import {
  isSmbSubtitleFile,
  isSmbVideoFile,
  mediaBaseKey,
  normalizeSmbPath,
  smbFileExtension,
  smbMimeFor,
} from "@/lib/media/smb-policy";
import { hddStatus } from "@/lib/media/hdd.server";
import { scanHddIntoCatalog } from "@/lib/media/scan.server";
import { uploadLimits } from "@/lib/media/upload.server";
import { resolveSrc, type Movie } from "./catalog";
import { invalidateSeoCache } from "@/lib/seo/cache.server";
import { decideAdminAccess } from "@/lib/auth/admin-access";
import {
  FEATURED_DESCRIPTION_MAX,
  FEATURED_TITLE_MAX,
  overrideOrNull,
  type FeaturedCard,
} from "@/lib/featured/featured-core";
import {
  FeaturedError,
  addFeaturedItem,
  getPublicFeatured,
  invalidateFeaturedCache,
  listAdminFeatured,
  moveFeaturedItem,
  removeFeaturedItem,
  searchTitlesForFeatured,
  toggleFeaturedItem,
  updateFeaturedItem,
  type AdminFeaturedPayload,
  type FeaturedSearchResult,
} from "@/lib/featured/featured.server";
import { sortNewestTitles } from "@/lib/seo/catalog-lists";
import { listPublishedTitles } from "@/lib/seo/queries.server";
import type { SeoTitle } from "@/lib/seo/model";
import {
  GenreError,
  genreCreateSchema,
  genreDeleteSchema,
  genreMergeSchema,
  genreMoveSchema,
  genrePageParamSchema,
  genreToggleSchema,
  genreUpdateSchema,
  paginate,
  titleGenresSchema,
  type GenreSummary,
} from "@/lib/genres/genre-core";
import {
  createGenre,
  deleteGenre,
  genreIdsForTitle,
  getGenreBySlug,
  getPublicGenres,
  invalidateGenreCache,
  listGenreSummaries,
  mergeGenres,
  moveGenre,
  setTitleGenres,
  toggleGenre,
  updateGenre,
} from "@/lib/genres/genre-store.server";

export type { AdminFeaturedPayload, FeaturedSearchResult };
export type { GenreSummary };

export type Mine = {
  name: string;
  email: string;
  coins: number;
  role: "admin" | "member";
  banned: boolean;
  vip: boolean;
  vipUntil: string | null;
  likes: number[];
  later: number[];
  unlocks: number[];
  doneCodes: number[];
  unread: number;
  progress: Record<string, number>;
  /** True after the owner finishes TOTP enrollment. Admins need it for the desk. */
  mfaEnabled: boolean;
};

export type CommentRow = { id: number; user: string; text: string; time: string };

type ProfileRow = {
  user_id: string;
  display_name: string;
  email: string;
  coins: number;
  vip_until: string | null;
  banned: boolean;
  role: string;
};

const optionalAuth = createMiddleware({ type: "function" })
  .client(async ({ next }) => {
    const { getBearerToken } = await import("@/lib/auth/client");
    return next({ sendContext: { bearerToken: getBearerToken() ?? undefined } });
  })
  .server(async ({ next, context }) => {
    const { assertSameSiteRequest } = await import("@/lib/auth/isolation.server");
    const { getSessionUser } = await import("@/lib/auth/verify.server");
    assertSameSiteRequest();
    // Public reads/search share a generous per-IP ceiling so scraping or a flood
    // cannot exhaust the database, while normal browsing is unaffected.
    enforceRequestMemoryRateLimit("api-public", 900, 60);
    const bearer = (context as { bearerToken?: string }).bearerToken;
    const user = await getSessionUser(bearer);
    try {
      return await next({ context: { userId: user?.id ?? null } });
    } catch (err) {
      throw sanitizeServerFnError(err);
    }
  });

async function identity(sql: Sql, userId: string): Promise<{ name: string; email: string }> {
  const rows = await sql<{ name: string; email: string }>`
    select name, email from "user" where id = ${userId}
  `;
  return { name: rows[0]?.name ?? "", email: rows[0]?.email ?? "" };
}

async function ensureProfile(sql: Sql, userId: string): Promise<ProfileRow> {
  const who = await identity(sql, userId);
  await sql`
    insert into profiles (user_id, display_name, email, coins, role)
    values (${userId}, ${who.name}, ${who.email}, 50, 'member')
    on conflict (user_id) do update set
      email = case when excluded.email <> '' then excluded.email else profiles.email end,
      display_name = case when profiles.display_name = '' and excluded.display_name <> '' then excluded.display_name else profiles.display_name end
  `;
  // Single admin comes ONLY from the server-side ADMIN_EMAIL / ADMIN_EMAILS
  // designation. Promotion demotes any previous admin in the same transaction
  // so the partial unique index never allows two admin rows.
  const designated = isDesignatedAdmin(who.email, process.env);
  if (who.email && designated) {
    const promoted = await sql.transaction(async (tx) => {
      await tx`update profiles set role = 'member', updated_at = now() where role = 'admin' and user_id <> ${userId}`;
      return tx<{ user_id: string }>`
        update profiles set role = 'admin', updated_at = now()
        where user_id = ${userId} and role <> 'admin'
        returning user_id
      `;
    });
    if (promoted.length) {
      await writeAudit(sql, {
        actorId: userId,
        actorLabel: who.email,
        action: "admin.bootstrap",
        target: userId,
        detail: "promoted as the single designated admin",
      });
    }
  }
  const rows = await sql<ProfileRow>`
    select user_id, display_name, email, coins, vip_until::text as vip_until, banned, role
    from profiles where user_id = ${userId}
  `;
  const row = rows[0];
  if (!row) throw new Error("สร้างโปรไฟล์ไม่สำเร็จ");
  return row;
}

function isVip(row: ProfileRow): boolean {
  if (!row.vip_until) return false;
  return new Date(row.vip_until).getTime() > Date.now();
}

// ── Daily check-in (Asia/Bangkok, UTC+7) ────────────────────────────────────
export { checkinDateString, shiftDateString };

function positiveInt(value: unknown, label: string): number {
  const n = Number(value);
  if (!Number.isInteger(n) || n <= 0 || n > 2_000_000_000) throw new Error(label);
  return n;
}

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  const n = Math.floor(Number(value));
  if (!Number.isFinite(n)) return fallback;
  return Math.min(Math.max(n, min), max);
}

function clampText(value: unknown, max: number): string {
  return String(value ?? "").trim().slice(0, max);
}

export type CheckinStatus = {
  today: string;
  checkedInToday: boolean;
  streak: number;
  nextStreak: number;
  nextPoints: number;
  lastDate: string | null;
  basePoints: number;
  streakBonus: number;
  bonusCap: number;
  coins: number;
};

async function checkinStatus(sql: Sql, userId: string, coins: number): Promise<CheckinStatus> {
  const today = checkinDateString();
  const yesterday = shiftDateString(today, -1);
  const config = await readCheckinConfig(sql);
  const rows = await sql<{ d: string; streak: number }>`
    select checkin_date::text as d, streak from daily_checkins
    where user_id = ${userId} order by checkin_date desc limit 1
  `;
  const last = rows[0];
  const checkedInToday = last?.d === today;
  const streak = checkedInToday
    ? Number(last?.streak ?? 1)
    : last?.d === yesterday
      ? Number(last.streak)
      : 0;
  const nextStreak = checkedInToday ? streak : last?.d === yesterday ? streak + 1 : 1;
  return {
    today,
    checkedInToday,
    streak,
    nextStreak,
    nextPoints: checkinPointsFor(nextStreak, config),
    lastDate: last?.d ?? null,
    basePoints: config.basePoints,
    streakBonus: config.streakBonus,
    bonusCap: config.bonusCap,
    coins,
  };
}

async function loadMine(sql: Sql, userId: string): Promise<Mine> {
  const profile = await ensureProfile(sql, userId);
  const likes = await sql<{ title_id: number }>`select title_id from likes where user_id = ${userId}`;
  const later = await sql<{ title_id: number }>`select title_id from watch_later where user_id = ${userId}`;
  const unlocks = await sql<{ title_id: number }>`select title_id from unlocks where user_id = ${userId}`;
  const done = await sql<{ code: number }>`
    select (e.title_id * 100 + e.no) as code
    from progress p
    join episodes e on e.id = p.episode_id
    where p.user_id = ${userId} and p.done = true
  `;
  const unread = await sql<{ n: number }>`
    select count(*)::int as n from notices where user_id = ${userId} and read = false
  `;
  const ticks = await sql<{ title_id: number; no: number; seconds: number }>`
    select e.title_id, e.no, p.seconds
    from progress p
    join episodes e on e.id = p.episode_id
    where p.user_id = ${userId}
  `;
  const progress: Record<string, number> = {};
  for (const tick of ticks) progress[`${tick.title_id}:${tick.no}`] = tick.seconds;
  const mfa = await sql<{ twoFactorEnabled: boolean }>`
    select coalesce("twoFactorEnabled", false) as "twoFactorEnabled" from "user" where id = ${userId}
  `;
  return {
    name: profile.display_name || profile.email || "สมาชิก",
    email: profile.email,
    coins: profile.coins,
    role: profile.role === "admin" ? "admin" : "member",
    banned: profile.banned,
    vip: isVip(profile),
    vipUntil: profile.vip_until,
    likes: likes.map((r) => r.title_id),
    later: later.map((r) => r.title_id),
    unlocks: unlocks.map((r) => r.title_id),
    doneCodes: done.map((r) => r.code),
    unread: unread[0]?.n ?? 0,
    progress,
    mfaEnabled: Boolean(mfa[0]?.twoFactorEnabled),
  };
}

async function requireActive(sql: Sql, userId: string): Promise<ProfileRow> {
  const profile = await ensureProfile(sql, userId);
  if (profile.banned) throw new Error("บัญชีถูกระงับ");
  return profile;
}

async function requireAdmin(sql: Sql, userId: string): Promise<ProfileRow> {
  const profile = await ensureProfile(sql, userId);
  const mfa = await sql<{ twoFactorEnabled: boolean }>`
    select coalesce("twoFactorEnabled", false) as "twoFactorEnabled" from "user" where id = ${userId}
  `;
  const access = decideAdminAccess({
    role: profile.role,
    banned: Boolean(profile.banned),
    twoFactorEnabled: Boolean(mfa[0]?.twoFactorEnabled),
  });
  if (!access.ok) {
    if (access.reason === "banned") throw new Error("บัญชีถูกระงับ");
    await logSecurityEvent(sql, {
      kind: "admin_denied",
      actorId: userId,
      detail: access.reason === "role" ? "role=member" : "mfa_required",
    });
    if (access.reason === "role") {
      // Hide the whole admin surface: non-admins get the same 404 as a missing page.
      try {
        const { setResponseStatus } = await import("@tanstack/react-start/server");
        setResponseStatus(404);
      } catch {
        /* outside a request context (tests/build) */
      }
      throw notFound();
    }
    throw new Error("ต้องเปิดใช้การยืนยันตัวตน 2 ขั้น (2FA) ที่หน้าโปรไฟล์ก่อนใช้หน้าแอดมิน");
  }
  // Broad ceiling for every admin server function; heavy operations add their
  // own tighter limits below.
  await enforceRateLimit(sql, `admin:${userId}`, 180, 60);
  return profile;
}

type Flat = {
  id: number;
  slug: string;
  title: string;
  year: number;
  kind: string;
  region: string;
  cat: string;
  genre: string;
  vip: boolean;
  price: number;
  audio: string;
  score: number;
  poster: string;
  original_title: string | null;
  blurb: string;
  synopsis: string;
  parent_cat: string;
  runtime: string;
  status: string;
  ep_id: number | null;
  ep_no: number | null;
  dur: string | null;
  src: string | null;
  subtitle: string | null;
  source_type: string;
  fallback_url: string;
  hdd_key: string;
  storage_key: string;
  subtitles: string;
  media_source_id: number | null;
  ep_title: string | null;
  duration_minutes: number | null;
  is_vip: boolean | null;
  is_published: boolean | null;
  view_count: number;
  rating_avg: number;
  rating_count: number;
};

function groupTitles(rows: Flat[], reveal: (titleId: number, vip: boolean) => boolean): Movie[] {
  const map = new Map<number, Movie>();
  for (const row of rows) {
    let movie = map.get(row.id);
    if (!movie) {
      movie = {
        id: row.id,
        slug: row.slug,
        title: row.title,
        year: row.year,
        type: row.kind as Movie["type"],
        region: row.region,
        cat: row.cat,
        genre: row.genre,
        vip: row.vip,
        price: row.price,
        audio: row.audio ? row.audio.split(",").filter(Boolean) : [],
        score: Number(row.score),
        viewCount: Number(row.view_count ?? 0),
        ratingAvg: Number(row.rating_avg ?? 0),
        ratingCount: Number(row.rating_count ?? 0),
        poster: row.poster,
        originalTitle: row.original_title || "",
        desc: row.blurb,
        full: row.synopsis,
        parentCat: row.parent_cat,
        runtime: row.runtime,
        status: row.status,
        eps: [],
      };
      map.set(row.id, movie);
    }
    if (row.ep_id != null && row.ep_no != null) {
      const show = reveal(row.id, row.vip);
      const source = buildEpisodeSource({
        sourceType: row.source_type,
        url: row.src,
        fallbackUrl: row.fallback_url,
        hddKey: row.hdd_key,
        storageKey: row.storage_key,
        subtitles: row.subtitles,
        visible: show,
      });
      const mediaSourceId = show && Number(row.media_source_id) > 0 ? Number(row.media_source_id) : null;
      movie.eps.push({
        id: row.ep_id,
        no: row.ep_no,
        title: row.ep_title ?? "",
        dur: row.dur ?? "",
        durationMinutes: row.duration_minutes ?? null,
        isVip: Boolean(row.is_vip),
        isPublished: row.is_published !== false,
        // SMB files are never signed in catalog payloads: the player requests
        // a fresh short-lived signed URL from POST /api/media/sign on open.
        src: show ? (mediaSourceId ? "" : source.src) : "",
        mediaSourceId,
        subtitle: show ? (mediaSourceId ? "" : (row.subtitle ?? "")) : "",
        sourceType: source.sourceType,
        fallback: source.fallback,
        subtitles: show ? resolveSubtitleTracks(row.subtitles) : [],
      });
    }
  }
  for (const movie of map.values()) {
    if (movie.eps.length === 0) {
      // A title with no episode rows still plays as episode 1.
      movie.eps.push({
        no: 1,
        title: "ตอนที่ 1",
        dur: movie.runtime || "",
        sourceType: "url",
        src: "",
        subtitle: "",
        fallback: "",
        subtitles: [],
      });
    }
    movie.eps.sort((a, b) => a.no - b.no);
  }
  return [...map.values()];
}

const TITLE_SQL = `
  select t.id, t.slug, t.title, t.year, t.kind, t.region, t.cat, t.genre, t.vip, t.price,
         t.audio, t.score, coalesce(t.view_count, 0) as view_count,
         coalesce((select round(avg(r.stars)::numeric, 1) from title_ratings r
                    where r.title_id = t.id and r.hidden = false), 0)::float8 as rating_avg,
         coalesce((select count(*) from title_ratings r
                    where r.title_id = t.id and r.hidden = false), 0)::int as rating_count,
         t.poster, coalesce(t.original_title, '') as original_title,
         t.blurb, t.synopsis, t.parent_cat, t.runtime, t.status,
         e.id as ep_id, e.no as ep_no, e.dur, e.src, e.subtitle,
         coalesce(e.source_type, 'url') as source_type, coalesce(e.fallback_url, '') as fallback_url,
         coalesce(e.hdd_key, '') as hdd_key, coalesce(e.storage_key, '') as storage_key,
         coalesce(e.subtitles, '[]') as subtitles, coalesce(e.media_source_id, 0) as media_source_id,
         coalesce(e.title, '') as ep_title, e.duration_minutes, e.is_vip, e.is_published
  from titles t
  left join episodes e on e.title_id = t.id
  order by t.id, e.sort, e.no
`;

/**
 * Public reads must survive a database that is missing or down. Without this a
 * fresh clone (no `DATABASE_URL`, no working embedded PGlite) answered every
 * page with "Something went wrong" instead of an empty site. Writes and the
 * admin desk still fail loudly — they must never pretend to have saved.
 */
async function readOrFallback<T>(label: string, fallback: T, read: () => Promise<T>): Promise<T> {
  try {
    return await read();
  } catch (err) {
    console.error(`[db] ${label} failed — serving the fallback:`, err);
    return fallback;
  }
}

export const getCatalog = createServerFn({ method: "GET" })
  .middleware([optionalAuth])
  .handler(async ({ context }) =>
    readOrFallback<Movie[]>("getCatalog", [], async () => {
      const sql = await getSql();
      const userId = (context as { userId: string | null }).userId;
      let role = "member";
      let vip = false;
      let banned = false;
      const unlocked = new Set<number>();
      if (userId) {
        const profile = await ensureProfile(sql, userId);
        role = profile.role;
        banned = profile.banned;
        vip = !banned && (isVip(profile) || profile.role === "admin");
        if (!banned) {
          const rows = await sql<{ title_id: number }>`select title_id from unlocks where user_id = ${userId}`;
          for (const r of rows) unlocked.add(r.title_id);
        }
      }
      const all = await sql.query<Flat>(TITLE_SQL);
      // Drafts and unpublished episodes are invisible to everyone except admins.
      const rows =
        role === "admin"
          ? all
          : all.filter((r) => r.status !== "draft" && (r.ep_id == null || r.is_published !== false));
      return groupTitles(
        rows,
        (id, isVipTitle) => !banned && (!isVipTitle || vip || role === "admin" || unlocked.has(id)),
      );
    }),
  );

export const getSettings = createServerFn({ method: "GET" }).handler(async () => {
  enforceRequestMemoryRateLimit("api-settings", 300, 60);
  return readOrFallback(
    "getSettings",
    {
      ads: "",
      faq: [] as { q: string; a: string }[],
      chatEnabled: true,
      chatWelcome: "",
    },
    async () => {
    const sql = await getSql();
    const rows = await sql<{ key: string; value: string }>`select key, value from site_settings`;
    const map = Object.fromEntries(rows.map((r) => [r.key, r.value]));
    let faq: { q: string; a: string }[] = [];
    try {
      const parsed = JSON.parse(map.faq ?? "[]") as { q?: string; a?: string }[];
      faq = parsed.filter((x) => x.q && x.a).map((x) => ({ q: String(x.q), a: String(x.a) }));
    } catch {
      faq = [];
    }
    return {
      ads: map.ads ?? "",
      faq,
      chatEnabled: (map.chat_enabled ?? "1") !== "0",
      chatWelcome: (map.chat_welcome ?? "").slice(0, 500),
    };
    },
  );
});

export const getComments = createServerFn({ method: "POST" })
  .validator((id: number) => {
    const n = Number(id);
    if (!Number.isInteger(n)) throw new Error("รหัสเรื่องไม่ถูกต้อง");
    return n;
  })
  .handler(async ({ data: titleId }) =>
    readOrFallback<CommentRow[]>("getComments", [], async () => {
      const sql = await getSql();
      return sql<CommentRow>`
        select id, author as user, body as text, to_char(created_at, 'DD/MM/YYYY HH24:MI') as time
        from comments where title_id = ${titleId} and hidden = false order by id
      `;
    }),
  );

export const resolveSlug = createServerFn({ method: "POST" })
  .validator((slug: string) => slug.trim().toLowerCase())
  .handler(async ({ data: slug }) =>
    readOrFallback("resolveSlug", { kind: "gone" as const }, async () => {
      const sql = await getSql();
      const direct = await sql<{ slug: string }>`select slug from titles where slug = ${slug}`;
      if (direct[0]) return { kind: "title" as const, slug: direct[0].slug };
      const old = await sql<{ slug: string }>`
        select t.slug from slug_redirects r
        join titles t on t.id = r.title_id
        where r.old_slug = ${slug}
      `;
      if (old[0]) return { kind: "redirect" as const, slug: old[0].slug };
      return { kind: "gone" as const };
    }),
  );

export const getMine = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    enforceMemoryRateLimit(`mine:${context.userId}`, 120, 60);
    const sql = await getSql();
    return loadMine(sql, context.userId);
  });

export const toggleFlag = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: { bucket: "likes" | "later"; titleId: number }) => {
    if (input.bucket !== "likes" && input.bucket !== "later") throw new Error("รายการไม่ถูกต้อง");
    return { bucket: input.bucket, titleId: positiveInt(input.titleId, "รหัสเรื่องไม่ถูกต้อง") };
  })
  .handler(async ({ context, data }) => {
    const sql = await getSql();
    await requireActive(sql, context.userId);
    await enforceRateLimit(sql, `flag:${context.userId}`, 120, 60);
    const table = data.bucket === "likes" ? "likes" : "watch_later";
    const existing = await sql.query<{ title_id: number }>(
      `select title_id from ${table} where user_id = $1 and title_id = $2`,
      [context.userId, data.titleId],
    );
    if (existing.length) {
      await sql.query(`delete from ${table} where user_id = $1 and title_id = $2`, [context.userId, data.titleId]);
    } else {
      await sql.query(`insert into ${table} (user_id, title_id) values ($1, $2) on conflict do nothing`, [
        context.userId,
        data.titleId,
      ]);
    }
    return loadMine(sql, context.userId);
  });

export const addComment = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: { titleId: number; text: string }) => {
    const text = input.text.trim();
    if (!text) throw new Error("เขียนคอมเม้นก่อน");
    if (text.length > 1000) throw new Error("คอมเม้นยาวเกิน");
    return { titleId: Number(input.titleId), text };
  })
  .handler(async ({ context, data }) => {
    const sql = await getSql();
    const profile = await requireActive(sql, context.userId);
    const author = profile.display_name || profile.email || "สมาชิก";
    enforceMemoryRateLimit(`comment-burst:${context.userId}`, 5, 60);
    await enforceRateLimit(sql, `comment:${context.userId}`, 10, 3600);
    // Comment + points are one atomic unit, and points are paid only for the
    // first comment on a title (idempotency key) so nobody farms points.
    await sql.transaction(async (tx) => {
      await tx`
        insert into comments (title_id, user_id, author, body)
        values (${data.titleId}, ${context.userId}, ${author}, ${data.text})
      `;
      await applyPointDelta(tx, {
        userId: context.userId,
        delta: 5,
        kind: "comment",
        ref: String(data.titleId),
        detail: "คอมเมนท์ครั้งแรกของเรื่องนี้",
        idempotencyKey: `comment:${context.userId}:${data.titleId}`,
      });
    });
    return loadMine(sql, context.userId);
  });

export const getTitleRatings = createServerFn({ method: "POST" })
  .middleware([optionalAuth])
  .validator((input: { titleId: number; page?: number }) => ({
    titleId: positiveInt(input.titleId, "รหัสเรื่องไม่ถูกต้อง"),
    page: Math.max(0, Math.floor(Number(input.page ?? 0)) || 0),
  }))
  .handler(async ({ context, data }) =>
    readOrFallback(
      "getTitleRatings",
      { avg: 0, count: 0, mine: null, reviews: [], total: 0 },
      async () => {
        const sql = await getSql();
        return loadTitleRatings(sql, data.titleId, {
          userId: context.userId,
          limit: REVIEW_PAGE_SIZE,
          offset: data.page * REVIEW_PAGE_SIZE,
        });
      },
    ),
  );

export const rateTitle = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: { titleId: number; stars: number; review?: string; spoiler?: boolean }) => {
    const stars = validStars(input.stars);
    if (!stars) throw new Error("ให้คะแนน 1–5 ดาว");
    return {
      titleId: positiveInt(input.titleId, "รหัสเรื่องไม่ถูกต้อง"),
      stars,
      review: normalizeReview(input.review),
      spoiler: Boolean(input.spoiler),
    };
  })
  .handler(async ({ context, data }) => {
    const sql = await getSql();
    await requireActive(sql, context.userId);
    enforceMemoryRateLimit(`rating-burst:${context.userId}`, 10, 60);
    await enforceRateLimit(sql, `rating:${context.userId}`, 60, 3600);
    await saveRating(sql, { userId: context.userId, ...data });
    return loadTitleRatings(sql, data.titleId, { userId: context.userId });
  });

export const deleteMyRating = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((titleId: number) => positiveInt(titleId, "รหัสเรื่องไม่ถูกต้อง"))
  .handler(async ({ context, data: titleId }) => {
    const sql = await getSql();
    await requireActive(sql, context.userId);
    await enforceRateLimit(sql, `rating-delete:${context.userId}`, 60, 3600);
    await removeRating(sql, context.userId, titleId);
    return loadTitleRatings(sql, titleId, { userId: context.userId });
  });

export const markDone = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: { titleId: number; ep: number }) => ({
    titleId: positiveInt(input.titleId, "รหัสเรื่องไม่ถูกต้อง"),
    ep: positiveInt(input.ep, "เลขตอนไม่ถูกต้อง"),
  }))
  .handler(async ({ context, data }) => {
    const sql = await getSql();
    await requireActive(sql, context.userId);
    await enforceRateLimit(sql, `done:${context.userId}`, 60, 60);
    const eps = await sql<{ id: number }>`
      select id from episodes where title_id = ${data.titleId} and no = ${data.ep}
    `;
    const episodeId = eps[0]?.id;
    if (!episodeId) throw new Error("ไม่พบตอนนี้");
    await sql.transaction(async (tx) => {
      await tx`
        insert into progress (user_id, episode_id, done) values (${context.userId}, ${episodeId}, true)
        on conflict (user_id, episode_id) do update set done = true
      `;
      await applyPointDelta(tx, {
        userId: context.userId,
        delta: 2,
        kind: "watch",
        ref: String(episodeId),
        detail: "ดูจบตอนแรกของตอนนี้",
        idempotencyKey: `watch:${context.userId}:${episodeId}`,
      });
    });
    return loadMine(sql, context.userId);
  });

export const saveProgress = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: { titleId: number; ep: number; seconds: number }) => ({
    titleId: positiveInt(input.titleId, "รหัสเรื่องไม่ถูกต้อง"),
    ep: positiveInt(input.ep, "เลขตอนไม่ถูกต้อง"),
    seconds: Math.min(604800, Math.max(0, Math.floor(Number(input.seconds) || 0))),
  }))
  .handler(async ({ context, data }) => {
    const sql = await getSql();
    await requireActive(sql, context.userId);
    await enforceRateLimit(sql, `progress:${context.userId}`, 180, 60);
    const eps = await sql<{ id: number }>`
      select id from episodes where title_id = ${data.titleId} and no = ${data.ep}
    `;
    const episodeId = eps[0]?.id;
    if (!episodeId) return { ok: false };
    await sql`
      insert into progress (user_id, episode_id, seconds) values (${context.userId}, ${episodeId}, ${data.seconds})
      on conflict (user_id, episode_id) do update set seconds = excluded.seconds, updated_at = now()
    `;
    return { ok: true };
  });

export type { WatchHistoryRow };

export const getWatchHistory = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    enforceMemoryRateLimit(`history:${context.userId}`, 120, 60);
    const sql = await getSql();
    return listWatchHistory(sql, context.userId);
  });

/**
 * Stable key for one viewer per day: the session user when signed in, else the
 * anonymous presence cookie. Without either there is nothing to dedupe on, so
 * the view is skipped rather than counted on every refresh.
 */
async function viewerKey(userId: string | null): Promise<string | null> {
  if (userId) return `u:${userId}`;
  const { getRequest } = await import("@tanstack/react-start/server");
  const header = getRequest()?.headers.get("cookie") ?? "";
  for (const part of header.split(";")) {
    const [name, ...rest] = part.trim().split("=");
    if (name !== ANON_COOKIE) continue;
    const value = decodeURIComponent(rest.join("=") || "");
    return isValidAnonId(value) ? `a:${value}` : null;
  }
  return null;
}

/**
 * Count a play for the trending row. `title_views` has a per-day unique key, so
 * only the insert that actually created a row moves `titles.view_count`.
 * Best-effort: a failure must never break the watch page.
 */
export const recordView = createServerFn({ method: "POST" })
  .middleware([optionalAuth])
  .validator((input: { titleId: number }) => ({
    titleId: positiveInt(input.titleId, "รหัสเรื่องไม่ถูกต้อง"),
  }))
  .handler(async ({ context, data }) => {
    const viewer = await viewerKey(context.userId);
    if (!viewer) return { counted: false };
    try {
      const sql = await getSql();
      return { counted: await recordTitleView(sql, data.titleId, viewer) };
    } catch (err) {
      console.error("[views] recordView failed:", err);
      return { counted: false };
    }
  });

/** Remove one title from the history, or the whole history when no id is sent. */
export const clearWatchHistory = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: { titleId?: number }) => {
    const raw = input?.titleId;
    if (raw == null) return {};
    return { titleId: positiveInt(raw, "รหัสเรื่องไม่ถูกต้อง") };
  })
  .handler(async ({ context, data }) => {
    const sql = await getSql();
    await requireActive(sql, context.userId);
    await enforceRateLimit(sql, `history-clear:${context.userId}`, 30, 60);
    await clearWatchHistoryRows(sql, context.userId, data.titleId);
    return { ok: true };
  });

export const moveEpisode = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: { id: number; dir: number }) => ({
    id: positiveInt(input.id, "ไม่พบตอน"),
    dir: input.dir < 0 ? -1 : 1,
  }))
  .handler(async ({ context, data }) => {
    const sql = await getSql();
    await requireAdmin(sql, context.userId);
    const cur = await sql<{ id: number; title_id: number; no: number; sort: number }>`
      select id, title_id, no, sort from episodes where id = ${data.id}
    `;
    const row = cur[0];
    if (!row) throw new Error("ไม่พบตอน");
    const neighbor =
      data.dir < 0
        ? await sql<{ id: number; no: number; sort: number }>`
            select id, no, sort from episodes
            where title_id = ${row.title_id} and (sort < ${row.sort} or (sort = ${row.sort} and id < ${row.id}))
            order by sort desc, id desc limit 1
          `
        : await sql<{ id: number; no: number; sort: number }>`
            select id, no, sort from episodes
            where title_id = ${row.title_id} and (sort > ${row.sort} or (sort = ${row.sort} and id > ${row.id}))
            order by sort asc, id asc limit 1
          `;
    const other = neighbor[0];
    if (!other) return { ok: true };
    await sql`update episodes set no = ${-row.id}, sort = ${-row.id} where id = ${row.id}`;
    await sql`update episodes set no = ${-other.id}, sort = ${-other.id} where id = ${other.id}`;
    await sql`update episodes set no = ${other.no}, sort = ${other.sort}, updated_at = now() where id = ${row.id}`;
    await sql`update episodes set no = ${row.no}, sort = ${row.sort}, updated_at = now() where id = ${other.id}`;
    return { ok: true };
  });

export const unlockTitle = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((titleId: number) => positiveInt(titleId, "รหัสเรื่องไม่ถูกต้อง"))
  .handler(async ({ context, data: titleId }) => {
    const sql = await getSql();
    const profile = await requireActive(sql, context.userId);
    await enforceRateLimit(sql, `unlock:${context.userId}`, 20, 300);
    const titles = await sql<{ vip: boolean; price: number }>`select vip, price from titles where id = ${titleId}`;
    const title = titles[0];
    if (!title) throw new Error("ไม่พบเรื่องนี้");
    if (!title.vip || profile.role === "admin" || isVip(profile)) return loadMine(sql, context.userId);
    // Spend + unlock are one transaction: the profile row is locked, the ledger
    // key is unique, so a double click can never charge the same unlock twice.
    await sql.transaction(async (tx) => {
      const already = await tx`select 1 as ok from unlocks where user_id = ${context.userId} and title_id = ${titleId}`;
      if (already.length) return;
      if (title.price > 0) {
        await applyPointDelta(tx, {
          userId: context.userId,
          delta: -title.price,
          kind: "unlock",
          ref: String(titleId),
          detail: "ปลดล็อกเรื่อง VIP",
          idempotencyKey: `unlock:${context.userId}:${titleId}`,
        });
      }
      await tx`insert into unlocks (user_id, title_id) values (${context.userId}, ${titleId}) on conflict do nothing`;
    });
    await writeAudit(sql, {
      actorId: context.userId,
      actorLabel: profile.email,
      action: "title.unlock",
      target: String(titleId),
    });
    return loadMine(sql, context.userId);
  });

export const sendRequest = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: { title: string; kind: string; detail: string }) => {
    const title = clampText(input.title, 200);
    if (!title) throw new Error("กรอกชื่อเรื่องก่อน");
    return {
      title,
      kind: clampText(input.kind, 60) || "ซีรี่ย์",
      detail: clampText(input.detail, 2000),
    };
  })
  .handler(async ({ context, data }) => {
    const sql = await getSql();
    const profile = await requireActive(sql, context.userId);
    await enforceRateLimit(sql, `request:${context.userId}`, 10, 3600);
    await sql`
      insert into film_requests (user_id, author, title, kind, detail)
      values (${context.userId}, ${profile.display_name || profile.email}, ${data.title}, ${data.kind}, ${data.detail})
    `;
    return { ok: true };
  });

export const sendReport = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: { titleId: number; ep: number; kind: string; note: string; movie: string }) => ({
    titleId: positiveInt(input.titleId, "รหัสเรื่องไม่ถูกต้อง"),
    ep: positiveInt(input.ep, "เลขตอนไม่ถูกต้อง"),
    kind: clampText(input.kind, 60) || "อื่น ๆ",
    note: clampText(input.note, 1000),
    movie: clampText(input.movie, 200),
  }))
  .handler(async ({ context, data }) => {
    const sql = await getSql();
    const profile = await requireActive(sql, context.userId);
    await enforceRateLimit(sql, `report:${context.userId}`, 20, 3600);
    await sql`
      insert into reports (user_id, author, title_id, episode_no, movie_title, kind, note)
      values (
        ${context.userId},
        ${profile.display_name || profile.email},
        ${data.titleId},
        ${data.ep},
        ${data.movie},
        ${data.kind},
        ${data.note}
      )
    `;
    return { ok: true };
  });

export type TitleInput = {
  id?: number;
  slug: string;
  title: string;
  year: number;
  kind: string;
  region: string;
  cat: string;
  genre: string;
  vip: boolean;
  price: number;
  audio: string;
  score: number;
  poster: string;
  originalTitle?: string;
  blurb: string;
  synopsis: string;
  parentCat: string;
  runtime: string;
  status?: "draft" | "published";
};

export const saveTitle = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: TitleInput) => {
    const title = clampText(input.title, 200);
    if (!title) throw new Error("ใส่ชื่อเรื่อง");
    const poster = clampText(input.poster, 1000);
    if (poster && !resolveSrc(poster)) {
      throw new Error("ลิงก์โปสเตอร์ต้องเป็น https หรือพาธในเว็บที่ปลอดภัย");
    }
    const rawSlug = clampText(input.slug || title, 160);
    const slug = slugify(rawSlug);
    return {
      ...input,
      id: input.id ? positiveInt(input.id, "รหัสเรื่องไม่ถูกต้อง") : undefined,
      title,
      slug,
      year: Math.min(Math.max(Math.round(Number(input.year) || new Date().getFullYear()), 1800), 3000),
      price: Math.min(Math.max(Math.round(Number(input.price) || 0), 0), 10_000_000),
      score: Math.min(Math.max(Number(input.score) || 0, 0), 10),
      vip: Boolean(input.vip),
      audio: clampText(input.audio, 300),
      poster: poster ? (resolveSrc(poster) || "") : "",
      originalTitle: sanitizeOriginalTitle(input.originalTitle),
      blurb: clampText(input.blurb, 1000),
      synopsis: clampText(input.synopsis, 8000),
      kind: clampText(input.kind, 40) || "หนัง",
      region: clampText(input.region, 80) || "ไทย",
      cat: clampText(input.cat, 80) || "หนัง",
      genre: clampText(input.genre, 80) || "Drama",
      parentCat: clampText(input.parentCat, 80) || "ดูหนังออนไลน์",
      runtime: clampText(input.runtime, 60),
      status: input.status === "draft" ? "draft" : "published",
    };
  })
  .handler(async ({ context, data }) => {
    const sql = await getSql();
    const me = await requireAdmin(sql, context.userId);
    await enforceRateLimit(sql, `admin-title-save:${context.userId}`, 60, 60);
    const taken = await sql<{ id: number }>`select id from titles where slug = ${data.slug}`;
    if (taken[0] && taken[0].id !== data.id) throw new Error("slug นี้ถูกใช้แล้ว");
    if (data.id) {
      const prev = await sql<{ slug: string; poster: string | null; original_title: string | null }>`
        select slug, poster, original_title from titles where id = ${data.id}
      `;
      if (!prev[0]) throw new Error("ไม่พบเรื่องนี้");
      if (prev[0].slug !== data.slug) {
        await sql`
          insert into slug_redirects (old_slug, title_id) values (${prev[0].slug}, ${data.id})
          on conflict (old_slug) do update set title_id = excluded.title_id
        `;
        await sql`delete from slug_redirects where old_slug = ${data.slug}`;
      }
      await sql`
        update titles set
          slug = ${data.slug}, title = ${data.title}, year = ${data.year}, kind = ${data.kind},
          region = ${data.region}, cat = ${data.cat}, genre = ${data.genre}, vip = ${data.vip},
          price = ${data.price}, audio = ${data.audio}, score = ${data.score}, poster = ${data.poster},
          blurb = ${data.blurb}, synopsis = ${data.synopsis}, parent_cat = ${data.parentCat},
          runtime = ${data.runtime}, status = ${data.status},
          original_title = ${data.originalTitle || null}, updated_at = now()
        where id = ${data.id}
      `;
      await writeAudit(sql, {
        actorId: context.userId,
        actorLabel: me.email,
        action: "title.update",
        target: String(data.id),
        detail: `${data.slug} · ${data.status}`,
      });
      if ((prev[0].original_title ?? "") !== data.originalTitle) {
        await writeAudit(sql, {
          actorId: context.userId,
          actorLabel: me.email,
          action: "title.original_title",
          target: String(data.id),
          detail: data.originalTitle || "(ล้างค่า)",
        });
      }
      invalidateSeoCache();
      // A new poster or a new original title means the share card is stale.
      if (prev[0].poster !== data.poster || (prev[0].original_title ?? "") !== data.originalTitle) {
        await enqueueOgImage(data.id);
      }
      return { id: data.id };
    }
    const inserted = await sql<{ id: number }>`
      insert into titles (
        slug, title, year, kind, region, cat, genre, vip, price, audio, score, poster, blurb, synopsis, parent_cat, runtime, status, original_title
      )
      values (
        ${data.slug}, ${data.title}, ${data.year}, ${data.kind}, ${data.region}, ${data.cat}, ${data.genre},
        ${data.vip}, ${data.price}, ${data.audio}, ${data.score}, ${data.poster}, ${data.blurb}, ${data.synopsis},
        ${data.parentCat}, ${data.runtime}, ${data.status}, ${data.originalTitle || null}
      )
      returning id
    `;
    const id = inserted[0]?.id ?? 0;
    let episodeId = 0;
    if (id) {
      const ep = await sql<{ id: number }>`
        insert into episodes (title_id, no, title, dur, sort)
        values (${id}, 1, 'ตอนที่ 1', ${data.runtime || "45 นาที"}, 1)
        on conflict (title_id, no) do nothing
        returning id
      `;
      if (ep[0]) {
        episodeId = ep[0].id;
      } else {
        const found = await sql<{ id: number }>`
          select id from episodes where title_id = ${id} and no = 1
        `;
        episodeId = found[0]?.id ?? 0;
      }
    }
    invalidateSeoCache();
    if (id) await enqueueOgImage(id);
    return { id, episodeId };
  });

export const deleteTitle = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((id: number) => positiveInt(id, "รหัสเรื่องไม่ถูกต้อง"))
  .handler(async ({ context, data: id }) => {
    const sql = await getSql();
    const me = await requireAdmin(sql, context.userId);
    await enforceRateLimit(sql, `admin-title-delete:${context.userId}`, 30, 60);
    await sql`delete from titles where id = ${id}`;
    await writeAudit(sql, {
      actorId: context.userId,
      actorLabel: me.email,
      action: "title.delete",
      target: String(id),
    });
    invalidateSeoCache();
    return { ok: true };
  });

export const saveEpisode = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(
    (input: {
      id?: number;
      titleId: number;
      no: number;
      title?: string;
      dur: string;
      durationMinutes?: number | null;
      src: string;
      subtitle: string;
      sourceType?: string;
      fallbackUrl?: string;
      hddKey?: string;
      subtitles?: string;
      isVip?: boolean;
      isPublished?: boolean;
    }) => {
      const titleId = Number(input.titleId);
      const no = Number(input.no);
      if (!Number.isInteger(titleId) || titleId <= 0) throw new Error("ไม่พบเรื่องนี้");
      if (!Number.isInteger(no) || no < 1 || no > 9999) throw new Error("เลขตอนต้องเป็นจำนวนเต็ม 1–9999");
      const sourceType = normalizeSourceType(input.sourceType);
      const rawSrc = input.src.trim().slice(0, 2000);
      const src = rawSrc ? resolveSrc(rawSrc) : "";
      const rawFallback = (input.fallbackUrl ?? "").trim().slice(0, 2000);
      const fallbackUrl = rawFallback ? resolveSrc(rawFallback) : "";
      const rawSubtitle = input.subtitle.trim().slice(0, 2000);
      const subtitle = rawSubtitle ? resolveSrc(rawSubtitle) : "";
      const subtitles = (input.subtitles ?? "").trim();
      if (subtitles.length > 4000) throw new Error("รายการซับยาวเกิน");
      if (input.id !== undefined) positiveInt(input.id, "ไม่พบตอน");
      const hddKey = sanitizeHddKey(input.hddKey ?? "");
      if ((input.hddKey ?? "").trim() && !hddKey) {
        throw new Error("ที่อยู่ไฟล์บน HDD ไม่ถูกต้อง ต้องเป็นพาธสัมพัทธ์ในโฟลเดอร์ที่อนุญาต");
      }
      if (rawSrc && !src) {
        throw new Error("ใส่ลิงก์ https, .m3u8 หรือ CID ของ IPFS ที่ปลอดภัย (ห้าม javascript:, data: หรือที่อยู่ภายในเครื่อง)");
      }
      if (sourceType === "url") {
        if (!src && rawFallback) {
          throw new Error("ใส่ลิงก์หลักของตอนก่อน");
        }
      } else if (!hddKey && !src) {
        throw new Error(
          sourceType === "hdd" ? "ใส่ที่อยู่ไฟล์บน HDD ก่อน" : "อัปโหลดไฟล์ให้เสร็จก่อนบันทึกตอน",
        );
      }
      if (rawFallback && !fallbackUrl) {
        throw new Error("ลิงก์สำรองต้องเป็น https หรือพาธในเว็บที่ปลอดภัย");
      }
      if (rawSubtitle && !subtitle) {
        throw new Error("ลิงก์ซับต้องเป็น https หรือพาธในเว็บที่ปลอดภัย");
      }
      let durationMinutes: number | null | undefined;
      if (input.durationMinutes === undefined) {
        durationMinutes = undefined;
      } else if (input.durationMinutes === null) {
        durationMinutes = null;
      } else {
        const minutes = Math.round(Number(input.durationMinutes));
        if (!Number.isFinite(minutes) || minutes < 1 || minutes > 10000) {
          throw new Error("ความยาวตอนต้องเป็นจำนวนนาที 1–10000");
        }
        durationMinutes = minutes;
      }
      return {
        id: input.id ? Number(input.id) : undefined,
        titleId,
        no,
        title: input.title === undefined ? undefined : input.title.trim().slice(0, 200),
        dur: input.dur.trim().slice(0, 120),
        durationMinutes,
        src,
        subtitle,
        sourceType,
        fallbackUrl,
        hddKey,
        subtitles,
        isVip: input.isVip === undefined ? undefined : Boolean(input.isVip),
        isPublished: input.isPublished === undefined ? undefined : Boolean(input.isPublished),
      };
    },
  )
  .handler(async ({ context, data }) => {
    const sql = await getSql();
    await requireAdmin(sql, context.userId);
    await enforceRateLimit(sql, `admin-episode-save:${context.userId}`, 120, 60);
    const existingRows = data.id
      ? await sql<{
          id: number;
          title_id: number;
          no: number;
          title: string;
          dur: string;
          duration_minutes: number | null;
          is_vip: boolean;
          is_published: boolean;
        }>`
          select id, title_id, no, coalesce(title, '') as title, dur, duration_minutes, is_vip, is_published
          from episodes where id = ${data.id}
        `
      : [];
    const existing = existingRows[0];
    if (data.id && !existing) throw new Error("ไม่พบตอน");
    if (existing && existing.title_id !== data.titleId) throw new Error("ตอนนี้ไม่ใช่ของเรื่องนี้");
    const nextTitle = data.title ?? existing?.title ?? `ตอนที่ ${data.no}`;
    const finalTitle = nextTitle.trim() || `ตอนที่ ${data.no}`;
    const nextMinutes =
      data.durationMinutes === undefined ? (existing?.duration_minutes ?? null) : data.durationMinutes;
    const nextVip = data.isVip === undefined ? Boolean(existing?.is_vip) : data.isVip;
    const nextPublished = data.isPublished === undefined ? existing?.is_published !== false : data.isPublished;
    const finalDur =
      data.dur && data.dur !== "—"
        ? data.dur
        : nextMinutes
          ? `${nextMinutes} นาที`
          : data.dur || "—";

    if (data.id && existing) {
      await sql.transaction(async (tx) => {
        const clash = await tx<{ id: number }>`
          select id from episodes where title_id = ${data.titleId} and no = ${data.no} and id <> ${data.id}
        `;
        const other = clash[0];
        if (other) {
          // Move the episode that owns the target number out of the way first,
          // then swap its number to the old number of this episode.
          const temp = -1000000 - other.id;
          await tx`update episodes set no = ${temp}, sort = ${temp}, updated_at = now() where id = ${other.id}`;
        }
        await tx`
          update episodes set
            no = ${data.no}, title = ${finalTitle}, dur = ${finalDur}, duration_minutes = ${nextMinutes},
            src = ${data.src}, subtitle = ${data.subtitle}, sort = ${data.no},
            source_type = ${data.sourceType}, fallback_url = ${data.fallbackUrl},
            hdd_key = ${data.hddKey}, subtitles = ${data.subtitles},
            is_vip = ${nextVip}, is_published = ${nextPublished}, updated_at = now()
          where id = ${data.id} and title_id = ${data.titleId}
        `;
        if (other && existing.no !== data.no) {
          await tx`update episodes set no = ${existing.no}, sort = ${existing.no}, updated_at = now() where id = ${other.id}`;
        }
      });
      invalidateSeoCache();
      return { id: data.id };
    }

    const clash = await sql<{ id: number }>`
      select id from episodes where title_id = ${data.titleId} and no = ${data.no}
    `;
    if (clash[0]) throw new Error("เลขตอนนี้มีอยู่แล้ว ใช้ปุ่มขึ้นหรือลงเพื่อสลับลำดับ หรือแก้เลขตอนของตอนนั้นก่อน");
    const rows = await sql<{ id: number }>`
      insert into episodes (
        title_id, no, title, dur, duration_minutes, src, subtitle, sort,
        source_type, fallback_url, hdd_key, subtitles, is_vip, is_published
      )
      values (
        ${data.titleId}, ${data.no}, ${finalTitle}, ${finalDur}, ${nextMinutes}, ${data.src}, ${data.subtitle}, ${data.no},
        ${data.sourceType}, ${data.fallbackUrl}, ${data.hddKey}, ${data.subtitles}, ${nextVip}, ${nextPublished}
      )
      returning id
    `;
    invalidateSeoCache();
    return { id: rows[0]?.id ?? 0 };
  });

export const deleteEpisode = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((id: number) => positiveInt(id, "ไม่พบตอน"))
  .handler(async ({ context, data: id }) => {
    const sql = await getSql();
    await requireAdmin(sql, context.userId);
    await enforceRateLimit(sql, `admin-episode-delete:${context.userId}`, 60, 60);
    await sql`delete from episodes where id = ${id}`;
    invalidateSeoCache();
    return { ok: true };
  });

/** Public/watch read: real episode list plus totalEpisodes for one title. */
export const getEpisodes = createServerFn({ method: "GET" })
  .middleware([optionalAuth])
  .validator((titleId: number) => {
    const n = Number(titleId);
    if (!Number.isInteger(n) || n <= 0) throw new Error("รหัสเรื่องไม่ถูกต้อง");
    return n;
  })
  .handler(async ({ context, data: titleId }) => {
    const sql = await getSql();
    const userId = (context as { userId: string | null }).userId;
    let role = "member";
    let vipMember = false;
    let banned = false;
    const unlocked = new Set<number>();
    if (userId) {
      const profile = await ensureProfile(sql, userId);
      role = profile.role;
      banned = profile.banned;
      vipMember = !banned && (isVip(profile) || profile.role === "admin");
      if (!banned) {
        const rows = await sql<{ title_id: number }>`select title_id from unlocks where user_id = ${userId}`;
        for (const r of rows) unlocked.add(r.title_id);
      }
    }
    const titles = await sql<{ id: number; vip: boolean; status: string; runtime: string }>`
      select id, vip, status, coalesce(runtime, '') as runtime from titles where id = ${titleId}
    `;
    const title = titles[0];
    const isAdmin = role === "admin";
    if (!title || (title.status === "draft" && !isAdmin)) throw new Error("ไม่พบเรื่องนี้");
    const rows = await sql<{
      id: number;
      no: number;
      title: string;
      dur: string;
      duration_minutes: number | null;
      src: string;
      subtitle: string;
      source_type: string;
      fallback_url: string;
      hdd_key: string;
      storage_key: string;
      subtitles: string;
      media_source_id: number | null;
      is_vip: boolean;
      is_published: boolean;
    }>`
      select id, no, coalesce(title, '') as title, dur, duration_minutes, src, subtitle,
             coalesce(source_type, 'url') as source_type, coalesce(fallback_url, '') as fallback_url,
             coalesce(hdd_key, '') as hdd_key, coalesce(storage_key, '') as storage_key,
             coalesce(subtitles, '[]') as subtitles, coalesce(media_source_id, 0) as media_source_id,
             is_vip, is_published
      from episodes where title_id = ${titleId}
      order by sort, no
    `;
    const visibleRows = isAdmin ? rows : rows.filter((r) => r.is_published !== false);
    const titleUnlocked = !banned && (!title.vip || isAdmin || vipMember || unlocked.has(titleId));
    const episodes = visibleRows.map((row) => {
      const show = isAdmin || titleUnlocked;
      const source = buildEpisodeSource({
        sourceType: row.source_type,
        url: row.src,
        fallbackUrl: row.fallback_url,
        hddKey: row.hdd_key,
        storageKey: row.storage_key,
        subtitles: row.subtitles,
        visible: show,
      });
      const mediaSourceId = show && Number(row.media_source_id) > 0 ? Number(row.media_source_id) : null;
      const finalSrc = show ? (mediaSourceId ? "" : source.src) : "";
      return {
        id: row.id,
        no: row.no,
        title: row.title || `ตอนที่ ${row.no}`,
        dur: row.dur,
        durationMinutes: row.duration_minutes ?? null,
        src: finalSrc,
        mediaSourceId,
        sourceType: source.sourceType,
        fallback: show ? source.fallback : "",
        subtitle: show && !mediaSourceId ? row.subtitle : "",
        subtitles: show ? resolveSubtitleTracks(row.subtitles) : [],
        isVip: Boolean(row.is_vip),
        isPublished: row.is_published !== false,
        hasFile: Boolean(finalSrc || mediaSourceId),
      };
    });
    if (episodes.length === 0) {
      episodes.push({
        id: 0,
        no: 1,
        title: "ตอนที่ 1",
        dur: title.runtime,
        durationMinutes: null,
        src: "",
        mediaSourceId: null,
        sourceType: "url",
        fallback: "",
        subtitle: "",
        subtitles: [],
        isVip: false,
        isPublished: true,
        hasFile: false,
      });
    }
    return { titleId, totalEpisodes: episodes.length, episodes };
  });

/** Admin: create episodes 1..N in one call without overwriting existing rows. */
export const bulkGenerateEpisodes = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: { titleId: number; count: number; trim?: boolean }) => {
    const titleId = Number(input.titleId);
    const count = Math.floor(Number(input.count));
    if (!Number.isInteger(titleId) || titleId <= 0) throw new Error("ไม่พบเรื่องนี้");
    if (!Number.isInteger(count) || count < 1 || count > 200) {
      throw new Error("จำนวนตอนต้องอยู่ระหว่าง 1 ถึง 200");
    }
    return { titleId, count, trim: Boolean(input.trim) };
  })
  .handler(async ({ context, data }) => {
    const sql = await getSql();
    const me = await requireAdmin(sql, context.userId);
    await enforceRateLimit(sql, `admin-bulk-episodes:${context.userId}`, 10, 600);
    const titles = await sql<{ id: number; runtime: string }>`
      select id, coalesce(runtime, '') as runtime from titles where id = ${data.titleId}
    `;
    const title = titles[0];
    if (!title) throw new Error("ไม่พบเรื่องนี้");
    let created = 0;
    let removed = 0;
    await sql.transaction(async (tx) => {
      for (let no = 1; no <= data.count; no += 1) {
        const inserted = await tx<{ id: number }>`
          insert into episodes (title_id, no, title, dur, sort, source_type, is_published)
          values (${data.titleId}, ${no}, ${`ตอนที่ ${no}`}, ${title.runtime}, ${no}, 'url', true)
          on conflict (title_id, no) do nothing
          returning id
        `;
        if (inserted[0]) created += 1;
      }
      if (data.trim) {
        // Only trailing episodes with no file at all are removed.
        const deleted = await tx<{ id: number }>`
          delete from episodes
          where title_id = ${data.titleId} and no > ${data.count}
            and src = '' and hdd_key = '' and storage_key = ''
          returning id
        `;
        removed = deleted.length;
      }
    });
    const total = await sql<{ n: number }>`
      select count(*)::int as n from episodes where title_id = ${data.titleId}
    `;
    await writeAudit(sql, {
      actorId: context.userId,
      actorLabel: me.email,
      action: "episode.bulk_generate",
      target: String(data.titleId),
      detail: `count=${data.count} created=${created} removed=${removed}`,
    });
    return { ok: true, totalEpisodes: total[0]?.n ?? 0, created, removed };
  });

/** Admin: map pasted links/relative paths, one non-empty line per episode. */
export const bulkMapEpisodeSources = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: { titleId: number; startNo?: number; lines: string }) => {
    const titleId = Number(input.titleId);
    if (!Number.isInteger(titleId) || titleId <= 0) throw new Error("ไม่พบเรื่องนี้");
    const startNo = Math.floor(Number(input.startNo ?? 1));
    if (!Number.isInteger(startNo) || startNo < 1 || startNo > 9999) throw new Error("เลขตอนเริ่มต้นไม่ถูกต้อง");
    const rawLines = String(input.lines ?? "")
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
    if (!rawLines.length) throw new Error("วางลิงก์หรือพาธอย่างน้อยหนึ่งบรรทัด");
    if (rawLines.length > 500) throw new Error("จับคู่ได้ไม่เกิน 500 บรรทัดต่อครั้ง");
    const items = rawLines.map((line, index) => {
      const no = startNo + index;
      if (no > 9999) throw new Error("เลขตอนเกิน 9999");
      const isHttp = /^https?:\/\//i.test(line);
      const isCid = /^(?:ipfs:\/\/)?(?:Qm[1-9A-HJ-NP-Za-km-z]{44,}|bafy[a-z2-7]{20,})$/.test(line);
      if (isHttp || isCid) {
        const url = resolveSrc(line);
        if (!url) throw new Error(`บรรทัดที่ ${index + 1} เป็นลิงก์ไม่ถูกต้อง`);
        return { no, sourceType: "url" as const, src: url, hddKey: "" };
      }
      const key = sanitizeHddKey(line);
      if (!key) {
        throw new Error(
          `บรรทัดที่ ${index + 1} ไม่ถูกต้อง ต้องเป็นลิงก์ https, .m3u8 หรือพาธสัมพัทธ์ในโฟลเดอร์ที่อนุญาต (ห้าม .. หรือพาธเต็ม)`,
        );
      }
      return { no, sourceType: "hdd" as const, src: "", hddKey: key };
    });
    return { titleId, items };
  })
  .handler(async ({ context, data }) => {
    const sql = await getSql();
    const me = await requireAdmin(sql, context.userId);
    await enforceRateLimit(sql, `admin-bulk-map:${context.userId}`, 10, 600);
    const titles = await sql<{ id: number }>`select id from titles where id = ${data.titleId}`;
    if (!titles[0]) throw new Error("ไม่พบเรื่องนี้");
    await sql.transaction(async (tx) => {
      for (const item of data.items) {
        const existing = await tx<{ id: number }>`
          select id from episodes where title_id = ${data.titleId} and no = ${item.no}
        `;
        if (existing[0]) {
          await tx`
            update episodes set
              source_type = ${item.sourceType}, src = ${item.src}, hdd_key = ${item.hddKey},
              storage_key = '', updated_at = now()
            where id = ${existing[0].id}
          `;
        } else {
          await tx`
            insert into episodes (
              title_id, no, title, dur, src, subtitle, sort, source_type, hdd_key, is_published
            )
            values (
              ${data.titleId}, ${item.no}, ${`ตอนที่ ${item.no}`}, '', ${item.src}, '', ${item.no},
              ${item.sourceType}, ${item.hddKey}, true
            )
          `;
        }
      }
    });
    const startNo = data.items[0]?.no ?? 1;
    const endNo = data.items[data.items.length - 1]?.no ?? startNo;
    const total = await sql<{ n: number }>`
      select count(*)::int as n from episodes where title_id = ${data.titleId}
    `;
    await writeAudit(sql, {
      actorId: context.userId,
      actorLabel: me.email,
      action: "episode.bulk_map",
      target: String(data.titleId),
      detail: `episodes=${startNo}-${endNo} mapped=${data.items.length}`,
    });
    return { ok: true, mapped: data.items.length, startNo, endNo, totalEpisodes: total[0]?.n ?? 0 };
  });

export const setRequestStatus = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: { id: number; status: string }) => ({
    id: positiveInt(input.id, "ไม่พบคำขอ"),
    status: clampText(input.status, 40),
  }))
  .handler(async ({ context, data }) => {
    const sql = await getSql();
    await requireAdmin(sql, context.userId);
    const allowed = ["รอดำเนินการ", "กำลังเพิ่ม", "เพิ่มแล้ว", "ปฏิเสธ"];
    if (!allowed.includes(data.status)) throw new Error("สถานะไม่ถูกต้อง");
    const rows = await sql<{ user_id: string; title: string }>`
      update film_requests set status = ${data.status} where id = ${data.id}
      returning user_id, title
    `;
    const row = rows[0];
    if (!row) throw new Error("ไม่พบคำขอ");
    await sql`
      insert into notices (user_id, body)
      values (${row.user_id}, ${`คำขอ “${row.title}” ถูกปรับเป็น ${data.status}`})
    `;
    return { ok: true };
  });

export const setReportStatus = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: { id: number; status: string }) => ({
    id: positiveInt(input.id, "ไม่พบรายงาน"),
    status: clampText(input.status, 40),
  }))
  .handler(async ({ context, data }) => {
    const sql = await getSql();
    await requireAdmin(sql, context.userId);
    const allowed = ["รอตรวจสอบ", "กำลังแก้", "แก้ไขแล้ว"];
    if (!allowed.includes(data.status)) throw new Error("สถานะไม่ถูกต้อง");
    const rows = await sql<{ user_id: string; movie_title: string }>`
      update reports set status = ${data.status} where id = ${data.id}
      returning user_id, movie_title
    `;
    const row = rows[0];
    if (!row) throw new Error("ไม่พบรายงาน");
    await sql`
      insert into notices (user_id, body)
      values (${row.user_id}, ${`รายงาน “${row.movie_title}” ถูกปรับเป็น ${data.status}`})
    `;
    return { ok: true };
  });

export const deleteComment = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((id: number) => positiveInt(id, "ไม่พบคอมเม้น"))
  .handler(async ({ context, data: id }) => {
    const sql = await getSql();
    await requireAdmin(sql, context.userId);
    enforceMemoryRateLimit(`admin-comment:${context.userId}`, 120, 60);
    await sql`delete from comments where id = ${id}`;
    return { ok: true };
  });

export const setCommentHidden = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: { id: number; hidden: boolean }) => ({
    id: positiveInt(input.id, "ไม่พบคอมเม้น"),
    hidden: Boolean(input.hidden),
  }))
  .handler(async ({ context, data }) => {
    const sql = await getSql();
    await requireAdmin(sql, context.userId);
    enforceMemoryRateLimit(`admin-comment:${context.userId}`, 120, 60);
    await sql`update comments set hidden = ${data.hidden} where id = ${data.id}`;
    return { ok: true };
  });

export const adminSetRatingHidden = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: { id: number; hidden: boolean }) => ({
    id: positiveInt(input.id, "ไม่พบรีวิว"),
    hidden: Boolean(input.hidden),
  }))
  .handler(async ({ context, data }) => {
    const sql = await getSql();
    await requireAdmin(sql, context.userId);
    await setRatingHidden(sql, data.id, data.hidden);
    await writeAudit(sql, {
      actorId: context.userId,
      action: data.hidden ? "rating.hide" : "rating.show",
      target: `rating:${data.id}`,
    });
    return { ok: true };
  });

export const adminDeleteRating = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((id: number) => positiveInt(id, "ไม่พบรีวิว"))
  .handler(async ({ context, data: id }) => {
    const sql = await getSql();
    await requireAdmin(sql, context.userId);
    enforceMemoryRateLimit(`admin-rating:${context.userId}`, 120, 60);
    await deleteRatingById(sql, id);
    await writeAudit(sql, { actorId: context.userId, action: "rating.delete", target: `rating:${id}` });
    return { ok: true };
  });

export const sendNotice = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: { userId: string; body: string }) => {
    const body = clampText(input.body, 600);
    if (!body) throw new Error("ใส่ข้อความแจ้งเตือน");
    if (body.length > 500) throw new Error("ข้อความยาวเกิน");
    return { userId: clampText(input.userId, 120) || "all", body };
  })
  .handler(async ({ context, data }) => {
    const sql = await getSql();
    await requireAdmin(sql, context.userId);
    await enforceRateLimit(sql, `admin-notice-send:${context.userId}`, 30, 60);
    if (data.userId === "all") {
      await sql`insert into notices (user_id, body) select user_id, ${data.body} from profiles`;
      return { ok: true };
    }
    const found = await sql`select user_id from profiles where user_id = ${data.userId}`;
    if (!found.length) throw new Error("ไม่พบสมาชิก");
    await sql`insert into notices (user_id, body) values (${data.userId}, ${data.body})`;
    return { ok: true };
  });

export const deleteNotice = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((id: number) => positiveInt(id, "ไม่พบแจ้งเตือน"))
  .handler(async ({ context, data: id }) => {
    const sql = await getSql();
    await requireAdmin(sql, context.userId);
    await enforceRateLimit(sql, `admin-notice-delete:${context.userId}`, 60, 60);
    await sql`delete from notices where id = ${id}`;
    return { ok: true };
  });

export const getMyDesk = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    enforceMemoryRateLimit(`my-desk:${context.userId}`, 120, 60);
    const sql = await getSql();
    await ensureProfile(sql, context.userId);
    const requests = await sql<{ id: number; title: string; kind: string; status: string; time: string }>`
      select id, title, kind, status, to_char(created_at, 'DD/MM/YYYY HH24:MI') as time
      from film_requests where user_id = ${context.userId} order by id desc
    `;
    const reports = await sql<{
      id: number;
      movie_title: string;
      episode_no: number | null;
      kind: string;
      status: string;
      time: string;
    }>`
      select id, movie_title, episode_no, kind, status, to_char(created_at, 'DD/MM/YYYY HH24:MI') as time
      from reports where user_id = ${context.userId} order by id desc
    `;
    const notices = await sql<{ id: number; body: string; read: boolean; time: string }>`
      select id, body, read, to_char(created_at, 'DD/MM/YYYY HH24:MI') as time
      from notices where user_id = ${context.userId} order by id desc limit 30
    `;
    return { requests, reports, notices };
  });

export const markNoticesRead = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    const sql = await getSql();
    enforceMemoryRateLimit(`notices-read:${context.userId}`, 30, 60);
    await sql`update notices set read = true where user_id = ${context.userId} and read = false`;
    return { ok: true };
  });

export const updateMember = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: {
    userId: string;
    coins: number;
    vipDays?: number | null;
    banned: boolean;
    password?: string;
  }) => {
    const userId = String(input.userId ?? "").trim().slice(0, 120);
    if (!userId) throw new Error("ไม่พบสมาชิก");
    const vipRaw = input.vipDays == null ? null : Math.trunc(Number(input.vipDays));
    return {
      userId,
      coins: clampInt(input.coins, 0, 1_000_000_000, 0),
      vipDays: vipRaw != null && Number.isFinite(vipRaw) ? clampInt(vipRaw, -36500, 36500, 0) : null,
      banned: Boolean(input.banned),
      password: String(input.password ?? ""),
    };
  })
  .handler(async ({ context, data }) => {
    const sql = await getSql();
    const me = await requireAdmin(sql, context.userId);
    await enforceRateLimit(sql, `admin-member-update:${context.userId}`, 60, 60);
    if (data.userId === context.userId && data.banned) throw new Error("แบนตัวเองไม่ได้");
    await requireAdminStepUp(sql, context.userId, data.password);
    const exists = await sql<{ user_id: string; role: string }>`
      select user_id, role from profiles where user_id = ${data.userId}
    `;
    if (!exists.length) throw new Error("ไม่พบสมาชิก");
    // The admin role is never editable from a client request: the single owner
    // is decided only by ADMIN_EMAIL / ADMIN_EMAILS on the server.
    if (exists[0].role === "admin" && data.userId !== context.userId && data.banned) {
      throw new Error("ไม่สามารถระงับบัญชีแอดมินหลักได้");
    }

    await sql.transaction(async (tx) => {
      const rows = await tx<{ coins: number; vip_until: string | null }>`
        select coins, vip_until::text as vip_until from profiles where user_id = ${data.userId} for update
      `;
      const current = rows[0];
      if (!current) throw new Error("ไม่พบสมาชิก");

      const delta = data.coins - Number(current.coins);
      if (delta !== 0) {
        await applyPointDelta(tx, {
          userId: data.userId,
          delta,
          kind: "admin_adjust",
          detail: "แอดมินปรับแต้ม",
          actorId: context.userId,
          allowNegative: true,
        });
      }

      await tx`
        update profiles set banned = ${data.banned}, updated_at = now()
        where user_id = ${data.userId}
      `;

      if (data.vipDays != null) {
        if (data.vipDays <= 0) {
          await tx`update profiles set vip_until = null, updated_at = now() where user_id = ${data.userId}`;
          await tx`update vip_memberships set status = 'cancelled' where user_id = ${data.userId} and status = 'active'`;
        } else {
          const baseMs = current.vip_until
            ? Math.max(Date.now(), new Date(current.vip_until).getTime())
            : Date.now();
          const until = new Date(baseMs + data.vipDays * 86400000).toISOString();
          await tx`update profiles set vip_until = ${until}, updated_at = now() where user_id = ${data.userId}`;
          await tx`
            insert into vip_memberships (user_id, starts_at, ends_at, status, source, created_by, note)
            values (${data.userId}, now(), ${until}, 'active', 'admin', ${context.userId}, ${`ต่ออายุ ${data.vipDays} วัน`})
          `;
        }
      }
    });

    await writeAudit(sql, {
      actorId: context.userId,
      actorLabel: me.email,
      action: data.banned ? "member.ban" : "member.update",
      target: data.userId,
      detail: JSON.stringify({ coins: data.coins, vipDays: data.vipDays, banned: data.banned }),
    });
    await sql`
      insert into notices (user_id, body)
      values (${data.userId}, ${`แอดมินอัปเดตบัญชีของคุณแล้ว (แต้มคงเหลือ ${data.coins})`})
    `;
    return { ok: true };
  });

/** Admin: set or remove VIP for one member (step-up re-auth + audit). */
export const adminSetVip = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: { userId: string; days: number; password?: string; note?: string }) => {
    const userId = String(input.userId ?? "").trim().slice(0, 120);
    if (!userId) throw new Error("ไม่พบสมาชิก");
    const days = Math.trunc(Number(input.days));
    if (!Number.isFinite(days) || days < -36500 || days > 36500) throw new Error("จำนวนวัน VIP ไม่ถูกต้อง");
    return { userId, days, password: String(input.password ?? ""), note: clampText(input.note, 200) };
  })
  .handler(async ({ context, data }) => {
    const sql = await getSql();
    const me = await requireAdmin(sql, context.userId);
    await enforceRateLimit(sql, `admin-vip:${context.userId}`, 60, 60);
    await requireAdminStepUp(sql, context.userId, data.password);
    const rows = await sql<{ vip_until: string | null; email: string }>`
      select vip_until::text as vip_until, email from profiles where user_id = ${data.userId}
    `;
    const current = rows[0];
    if (!current) throw new Error("ไม่พบสมาชิก");
    let vipUntil: string | null = null;
    await sql.transaction(async (tx) => {
      if (data.days <= 0) {
        await tx`update profiles set vip_until = null, updated_at = now() where user_id = ${data.userId}`;
        await tx`update vip_memberships set status = 'cancelled' where user_id = ${data.userId} and status = 'active'`;
      } else {
        const baseMs = current.vip_until
          ? Math.max(Date.now(), new Date(current.vip_until).getTime())
          : Date.now();
        vipUntil = new Date(baseMs + data.days * 86400000).toISOString();
        await tx`update profiles set vip_until = ${vipUntil}, updated_at = now() where user_id = ${data.userId}`;
        await tx`
          insert into vip_memberships (user_id, starts_at, ends_at, status, source, created_by, note)
          values (${data.userId}, now(), ${vipUntil}, 'active', 'admin', ${context.userId}, ${data.note || (data.days > 0 ? `ตั้ง VIP ${data.days} วัน` : "")})
        `;
      }
      await tx`
        insert into notices (user_id, body)
        values (${data.userId}, ${data.days > 0 ? `แอดมินตั้ง VIP ให้คุณ ${data.days} วัน` : "แอดมินถอน VIP ของคุณแล้ว"})
      `;
    });
    await writeAudit(sql, {
      actorId: context.userId,
      actorLabel: me.email,
      action: data.days > 0 ? "member.vip_set" : "member.vip_remove",
      target: data.userId,
      detail: JSON.stringify({ days: data.days, vipUntil, note: data.note }),
    });
    return { ok: true, vipUntil };
  });

export const saveSettings = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: {
    ads: string;
    faq: string;
    checkinPoints?: number;
    checkinBonus?: number;
    checkinBonusCap?: number;
    chatEnabled?: boolean;
    chatWelcome?: string;
    retentionPresenceDays?: number;
    retentionChatDays?: number;
    password?: string;
  }) => {
    const ads = String(input.ads ?? "").slice(0, 4000);
    const faqRaw = String(input.faq ?? "[]");
    if (faqRaw.length > 30_000) throw new Error("faq ยาวเกินกำหนด");
    let parsed: unknown;
    try {
      parsed = JSON.parse(faqRaw);
    } catch {
      throw new Error("faq ต้องเป็น JSON ที่ถูกต้อง");
    }
    if (!Array.isArray(parsed) || parsed.length > 100) throw new Error("faq ต้องเป็นรายการไม่เกิน 100 ข้อ");
    const rows = parsed.map((row) => {
      const item = (row ?? {}) as { q?: unknown; a?: unknown };
      return {
        q: clampText(item.q, 500),
        a: clampText(item.a, 2000),
      };
    });
    return {
      ads,
      faq: JSON.stringify(rows),
      checkinPoints: input.checkinPoints === undefined ? undefined : clampInt(input.checkinPoints, 0, 1000, 5),
      checkinBonus: input.checkinBonus === undefined ? undefined : clampInt(input.checkinBonus, 0, 100, 1),
      checkinBonusCap:
        input.checkinBonusCap === undefined ? undefined : clampInt(input.checkinBonusCap, 0, 365, 6),
      chatEnabled: input.chatEnabled === undefined ? undefined : Boolean(input.chatEnabled),
      chatWelcome:
        input.chatWelcome === undefined ? undefined : clampText(input.chatWelcome, 500),
      retentionPresenceDays:
        input.retentionPresenceDays === undefined
          ? undefined
          : clampInt(input.retentionPresenceDays, 1, 3650, 90),
      retentionChatDays:
        input.retentionChatDays === undefined
          ? undefined
          : clampInt(input.retentionChatDays, 7, 3650, 180),
      password: String(input.password ?? ""),
    };
  })
  .handler(async ({ context, data }) => {
    const sql = await getSql();
    await requireAdmin(sql, context.userId);
    await enforceRateLimit(sql, `admin-settings:${context.userId}`, 30, 60);
    await requireAdminStepUp(sql, context.userId, data.password);
    JSON.parse(data.faq);
    await sql`
      insert into site_settings (key, value) values ('ads', ${data.ads})
      on conflict (key) do update set value = excluded.value
    `;
    await sql`
      insert into site_settings (key, value) values ('faq', ${data.faq})
      on conflict (key) do update set value = excluded.value
    `;
    if (data.checkinPoints !== undefined) {
      await sql`
        insert into site_settings (key, value) values ('checkin_points', ${String(data.checkinPoints)})
        on conflict (key) do update set value = excluded.value
      `;
    }
    if (data.checkinBonus !== undefined) {
      await sql`
        insert into site_settings (key, value) values ('checkin_streak_bonus', ${String(data.checkinBonus)})
        on conflict (key) do update set value = excluded.value
      `;
    }
    if (data.checkinBonusCap !== undefined) {
      await sql`
        insert into site_settings (key, value) values ('checkin_streak_bonus_cap', ${String(data.checkinBonusCap)})
        on conflict (key) do update set value = excluded.value
      `;
    }
    if (data.chatEnabled !== undefined) {
      await sql`
        insert into site_settings (key, value) values ('chat_enabled', ${data.chatEnabled ? "1" : "0"})
        on conflict (key) do update set value = excluded.value
      `;
    }
    if (data.chatWelcome !== undefined) {
      await sql`
        insert into site_settings (key, value) values ('chat_welcome', ${data.chatWelcome})
        on conflict (key) do update set value = excluded.value
      `;
    }
    if (data.retentionPresenceDays !== undefined) {
      await sql`
        insert into site_settings (key, value) values ('retention_presence_days', ${String(data.retentionPresenceDays)})
        on conflict (key) do update set value = excluded.value
      `;
    }
    if (data.retentionChatDays !== undefined) {
      await sql`
        insert into site_settings (key, value) values ('retention_chat_days', ${String(data.retentionChatDays)})
        on conflict (key) do update set value = excluded.value
      `;
    }
    return { ok: true };
  });

// ── SMB router-HDD admin: connection settings, file picker, attach ──────────

export const smbAdminStatus = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    const sql = await getSql();
    await requireAdmin(sql, context.userId);
    enforceMemoryRateLimit(`admin-smb-status:${context.userId}`, 120, 60);
    const settings = await smbStatus(sql);
    return {
      settings,
      secretReady: Boolean(
        (process.env.SMB_CONFIG_SECRET || process.env.STREAM_SIGNING_SECRET || process.env.BETTER_AUTH_SECRET || "").trim(),
      ),
    };
  });

export const smbSaveSettings = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: {
    host: string;
    share: string;
    port?: number;
    domain?: string;
    username?: string;
    root?: string;
    password?: string;
    clearPassword?: boolean;
    adminPassword?: string;
  }) => {
    const host = String(input.host ?? "").trim().slice(0, 253);
    const share = String(input.share ?? "").trim().slice(0, 64);
    if (!host) throw new Error("กรอกที่อยู่เราเตอร์ (IP/hostname) ก่อน");
    if (!share) throw new Error("กรอกชื่อแชร์ SMB ก่อน");
    const port = input.port === undefined ? 445 : Math.floor(Number(input.port));
    if (!Number.isFinite(port) || port < 1 || port > 65535) throw new Error("พอร์ต SMB ต้องอยู่ระหว่าง 1–65535");
    return {
      host,
      share,
      port,
      domain: String(input.domain ?? "").trim().slice(0, 120),
      username: String(input.username ?? "").trim().slice(0, 120),
      root: String(input.root ?? "").trim().slice(0, 512),
      password: String(input.password ?? "").slice(0, 256),
      clearPassword: Boolean(input.clearPassword),
      adminPassword: String(input.adminPassword ?? ""),
    };
  })
  .handler(async ({ context, data }) => {
    const sql = await getSql();
    await requireAdmin(sql, context.userId);
    await enforceRateLimit(sql, `admin-smb-save:${context.userId}`, 20, 60);
    await requireAdminStepUp(sql, context.userId, data.adminPassword);
    const settings = await saveSmbConfig(sql, {
      host: data.host,
      share: data.share,
      port: data.port,
      domain: data.domain,
      username: data.username,
      root: data.root,
      password: data.password,
      clearPassword: data.clearPassword,
    });
    await writeAudit(sql, {
      actorId: context.userId,
      actorLabel: "",
      action: "media.smb_settings",
      target: `${data.host}/${data.share}`,
      detail: JSON.stringify({ port: data.port, root: settings.root, passwordChanged: Boolean(data.password), cleared: data.clearPassword }),
    });
    return { ok: true as const, settings };
  });

export const smbTestConnection = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    const sql = await getSql();
    await requireAdmin(sql, context.userId);
    await enforceRateLimit(sql, `admin-smb-test:${context.userId}`, 20, 60);
    return testSmbConnection(sql);
  });

export const smbListDirectory = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: { path?: string; showAll?: boolean; query?: string }) => {
    const path = normalizeSmbPath(input.path ?? "");
    if (path === null) throw new Error("พาธโฟลเดอร์บน HDD ไม่ถูกต้อง");
    return {
      path,
      showAll: Boolean(input.showAll),
      query: String(input.query ?? "").trim().slice(0, 100),
    };
  })
  .handler(async ({ context, data }) => {
    const sql = await getSql();
    await requireAdmin(sql, context.userId);
    await enforceRateLimit(sql, `admin-smb-list:${context.userId}`, 180, 60);
    return listSmbDirectory(sql, data.path, { showAll: data.showAll, query: data.query });
  });

export const smbAttachFiles = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: {
    titleId?: number | null;
    newTitle?: string;
    newYear?: number;
    newKind?: string;
    startNo?: number;
    items: { path: string; subtitlePaths?: string[] }[];
  }) => {
    const rawItems = Array.isArray(input.items) ? input.items : [];
    if (!rawItems.length) throw new Error("เลือกไฟล์วิดีโออย่างน้อย 1 ไฟล์");
    if (rawItems.length > 50) throw new Error("เลือกได้ครั้งละไม่เกิน 50 ไฟล์");
    const seen = new Set<string>();
    const items = rawItems.map((item) => {
      const path = normalizeSmbPath(item?.path ?? "");
      if (!path) throw new Error("พาธไฟล์บน HDD ไม่ถูกต้อง");
      if (!isSmbVideoFile(path)) throw new Error("ไฟล์นี้ไม่ใช่นามสกุลวิดีโอที่รองรับ");
      if (seen.has(path)) throw new Error("มีไฟล์ซ้ำในรายการที่เลือก");
      seen.add(path);
      const rawSubs = Array.isArray(item?.subtitlePaths) ? item.subtitlePaths : [];
      if (rawSubs.length > 3) throw new Error("แนบซับได้ไม่เกิน 3 ไฟล์ต่อวิดีโอ");
      const subtitlePaths: string[] = [];
      for (const raw of rawSubs) {
        const sub = normalizeSmbPath(raw ?? "");
        if (!sub) throw new Error("พาธไฟล์ซับบน HDD ไม่ถูกต้อง");
        if (!isSmbSubtitleFile(sub)) throw new Error("ไฟล์ซับต้องเป็น srt, ass, ssa หรือ vtt");
        if (!subtitlePaths.includes(sub)) subtitlePaths.push(sub);
      }
      return { path, subtitlePaths };
    });
    const titleIdRaw = input.titleId == null || Number(input.titleId) === 0 ? null : Math.floor(Number(input.titleId));
    if (titleIdRaw !== null && (!Number.isInteger(titleIdRaw) || titleIdRaw <= 0)) throw new Error("เลือกเรื่องไม่ถูกต้อง");
    const newTitle = String(input.newTitle ?? "").trim().slice(0, 200);
    if (titleIdRaw === null && !newTitle) throw new Error("เลือกเรื่องที่มีอยู่ หรือกรอกชื่อเรื่องใหม่");
    const startRaw = input.startNo === undefined ? 1 : Math.floor(Number(input.startNo));
    if (!Number.isInteger(startRaw) || startRaw < 1 || startRaw > 9990) throw new Error("เลขตอนเริ่มต้นต้องอยู่ระหว่าง 1–9990");
    if (startRaw + items.length - 1 > 9999) throw new Error("เลขตอนเกิน 9999");
    const yearNum = Math.floor(Number(input.newYear));
    return {
      titleId: titleIdRaw,
      newTitle,
      newYear: Number.isFinite(yearNum) && yearNum >= 1900 && yearNum <= 2100 ? yearNum : new Date().getFullYear(),
      newKind: input.newKind === "ซีรี่ย์" ? "ซีรี่ย์" : "หนัง",
      startNo: startRaw,
      items,
    };
  })
  .handler(async ({ context, data }) => {
    const sql = await getSql();
    const me = await requireAdmin(sql, context.userId);
    await enforceRateLimit(sql, `admin-smb-attach:${context.userId}`, 30, 120);
    await requireSmbConfig(sql);

    // 1) Stat every file sequentially BEFORE touching the DB (fail early if HDD is offline).
    const videoStats = new Map<string, { size: number; modifiedAt: string | null }>();
    const subStats = new Map<string, { size: number; modifiedAt: string | null }>();
    for (const item of data.items) {
      videoStats.set(item.path, await statSmbFile(sql, item.path));
      for (const sub of item.subtitlePaths) {
        if (!subStats.has(sub)) subStats.set(sub, await statSmbFile(sql, sub));
      }
    }

    const result = await sql.transaction(async (tx) => {
      let titleId = data.titleId;
      let titleSlug = "";
      if (titleId) {
        const existingTitle = await tx<{ id: number; slug: string }>`
          select id, slug from titles where id = ${titleId} limit 1
        `;
        if (!existingTitle[0]) throw new Error("ไม่พบเรื่องที่เลือก");
        titleSlug = existingTitle[0].slug;
      } else {
        const baseSlug = slugify(newTitleSafe(data.newTitle)) || "hdd-media";
        let candidate = baseSlug;
        for (let n = 1; n <= 50; n += 1) {
          const clash = await tx<{ id: number }>`select id from titles where slug = ${candidate} limit 1`;
          if (!clash[0]) break;
          candidate = `${baseSlug}-${n + 1}`;
        }
        const inserted = await tx<{ id: number; slug: string }>`
          insert into titles (
            slug, title, year, kind, region, cat, genre, vip, price, audio, score,
            poster, blurb, synopsis, parent_cat, runtime, status
          ) values (
            ${candidate}, ${newTitleSafe(data.newTitle)}, ${data.newYear}, ${data.newKind}, 'ไม่ระบุ',
            ${data.newKind === "ซีรี่ย์" ? "ซีรี่ย์" : "หนัง"}, 'Drama', false, 0, '', 0, '',
            'นำเข้าจาก HDD (SMB)', 'ไฟล์นี้ถูกผูกจาก HDD ผ่านหน้าแอดมิน', 'ดูหนังออนไลน์', '', 'published'
          )
          returning id, slug
        `;
        titleId = inserted[0].id;
        titleSlug = inserted[0].slug;
      }

      const attached: { episodeId: number; no: number; mediaSourceId: number; path: string; subtitles: number }[] = [];
      // 2) Sequential attach: one episode at a time so HDD/DB work stays bounded.
      for (let i = 0; i < data.items.length; i += 1) {
        const item = data.items[i];
        const no = data.startNo + i;
        const fileName = item.path.split("/").pop() ?? item.path;
        const mime = smbMimeFor(fileName) || "application/octet-stream";
        const vstat = videoStats.get(item.path) ?? { size: 0, modifiedAt: null };

        const episode = await tx<{ id: number }>`
          select id from episodes where title_id = ${titleId} and no = ${no} limit 1
        `;
        let episodeId: number;
        if (episode[0]) {
          episodeId = episode[0].id;
        } else {
          const maxSort = await tx<{ n: number }>`
            select coalesce(max(sort), 0)::int as n from episodes where title_id = ${titleId}
          `;
          const ins = await tx<{ id: number }>`
            insert into episodes (title_id, no, title, dur, sort, source_type, is_published)
            values (${titleId}, ${no}, ${`ตอนที่ ${no}`}, '', ${Math.max(no, Number(maxSort[0]?.n ?? 0) + 1)}, 'hdd', true)
            returning id
          `;
          episodeId = ins[0].id;
        }

        const media = await tx<{ id: number }>`
          select id from media_sources
          where episode_id = ${episodeId} and smb_path = ${item.path} and source_type = 'hdd_smb'
          limit 1
        `;
        let mediaSourceId: number;
        if (media[0]) {
          mediaSourceId = media[0].id;
          await tx`
            update media_sources set
              movie_id = ${titleId}, file_name = ${fileName}, file_size = ${vstat.size},
              modified_at = ${vstat.modifiedAt}, mime = ${mime}, created_by = ${context.userId}
            where id = ${mediaSourceId}
          `;
        } else {
          const ins = await tx<{ id: number }>`
            insert into media_sources
              (movie_id, episode_id, source_type, smb_path, file_name, file_size, modified_at, mime, created_by)
            values
              (${titleId}, ${episodeId}, 'hdd_smb', ${item.path}, ${fileName}, ${vstat.size},
               ${vstat.modifiedAt}, ${mime}, ${context.userId})
            returning id
          `;
          mediaSourceId = ins[0].id;
        }

        // Subtitle pairing: stored as media ids, signed per request later.
        const existingSubs = await tx<{ subtitles: string }>`
          select coalesce(subtitles, '[]') as subtitles from episodes where id = ${episodeId}
        `;
        let tracks: { label?: string; lang?: string; url?: string; mediaSourceId?: number }[] = [];
        try {
          const parsed = JSON.parse(existingSubs[0]?.subtitles ?? "[]") as unknown;
          if (Array.isArray(parsed)) tracks = parsed as typeof tracks;
        } catch {
          tracks = [];
        }
        let addedSubs = 0;
        const videoBase = mediaBaseKey(fileName);
        for (const subPath of item.subtitlePaths) {
          const subName = subPath.split("/").pop() ?? subPath;
          const sstat = subStats.get(subPath) ?? { size: 0, modifiedAt: null };
          const subMedia = await tx<{ id: number }>`
            select id from media_sources
            where episode_id = ${episodeId} and smb_path = ${subPath} and source_type = 'hdd_smb_sub'
            limit 1
          `;
          let subId: number;
          if (subMedia[0]) {
            subId = subMedia[0].id;
          } else {
            const ins = await tx<{ id: number }>`
              insert into media_sources
                (movie_id, episode_id, source_type, smb_path, file_name, file_size, modified_at, mime, created_by)
              values
                (${titleId}, ${episodeId}, 'hdd_smb_sub', ${subPath}, ${subName}, ${sstat.size},
                 ${sstat.modifiedAt}, ${smbMimeFor(subName)}, ${context.userId})
              returning id
            `;
            subId = ins[0].id;
          }
          if (!tracks.some((t) => Number(t.mediaSourceId) === subId)) {
            const isThai = /(^|[._\-\s])(th|tha|thai)([._\-\s]|$)|ไทย/i.test(subName);
            const subBase = mediaBaseKey(subName);
            tracks.push({
              label: isThai ? "ไทย" : subBase === videoBase ? smbFileExtension(subName).toUpperCase() : subBase.slice(0, 40),
              lang: isThai ? "th" : "en",
              mediaSourceId: subId,
            });
            addedSubs += 1;
          }
        }

        await tx`
          update episodes set
            source_type = 'hdd', hdd_key = ${item.path}, storage_key = '', src = '',
            mime = ${mime}, size_bytes = ${vstat.size}, media_source_id = ${mediaSourceId},
            subtitles = ${JSON.stringify(tracks.slice(-10))}, updated_at = now()
          where id = ${episodeId}
        `;
        attached.push({ episodeId, no, mediaSourceId, path: item.path, subtitles: addedSubs });
      }

      await writeAudit(tx, {
        actorId: context.userId,
        actorLabel: me.email,
        action: "media.smb_attach",
        target: String(titleId),
        detail: JSON.stringify({ files: attached.length, subtitleFiles: attached.reduce((n, a) => n + a.subtitles, 0) }),
      });
      return { titleId: titleId as number, titleSlug, attached };
    });

    invalidateSeoCache();
    return { ok: true as const, ...result };
  });

function newTitleSafe(value: string): string {
  return String(value ?? "").trim().slice(0, 200) || "หนังจาก HDD";
}

export const mediaStatus = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    const sql = await getSql();
    await requireAdmin(sql, context.userId);
    enforceMemoryRateLimit(`admin-media-status:${context.userId}`, 30, 60);
    let ffmpeg = false;
    try {
      const { spawnSync } = await import("node:child_process");
      const result = spawnSync("ffmpeg", ["-version"], { timeout: 1500 });
      ffmpeg = result.status === 0;
    } catch {
      ffmpeg = false;
    }
    const issues = checkEnv(process.env).map((i) => `${i.level === "error" ? "ต้องแก้" : "ควรตั้ง"} ${i.key}: ${i.message}`);
    const hdd = hddStatus();
    const limits = uploadLimits();
    // Folder name only (never the absolute server path), shown to admins only.
    const uploadFolder =
      ((process.env.HDD_UPLOAD_DIR ?? "").trim() || "uploads")
        .split(/[\\/]/)
        .filter(Boolean)
        .pop() || "uploads";
    const storesOnHdd = limits.target === "hdd";
    return {
      ffmpeg,
      issues,
      note: hdd.configured
        ? `เชื่อมต่อ HDD แล้ว — อัปโหลดไฟล์จะบันทึกลง${storesOnHdd ? ` HDD โฟลเดอร์ ${uploadFolder}` : "เครื่องเซิร์ฟเวอร์ (โหมด local)"} หรือสแกนไฟล์ที่มีอยู่บน HDD`
        : "ยังไม่ได้ตั้งค่า HDD — ใช้ลิงก์ภายนอก หรือตั้ง HDD_LOCAL_DIR / HDD_BASE_URL ก่อนอัปโหลด",
      hdd: {
        configured: hdd.configured,
        local: hdd.local,
        remote: hdd.remote,
        playbackMode: hdd.playbackMode,
        uploadFolder,
        storesOnHdd,
      },
      upload: {
        target: limits.target,
        maxMb: Math.round(limits.maxBytes / 1048576),
        chunkMb: Math.max(1, Math.round(limits.chunkBytes / 1048576)),
      },
    };
  });

/** Admin: import the video files that already sit on the router HDD. */
export const scanHdd = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    const sql = await getSql();
    const me = await requireAdmin(sql, context.userId);
    await enforceRateLimit(sql, `admin-scan-hdd:${context.userId}`, 5, 600);
    const result = await scanHddIntoCatalog({ limit: 500 });
    await writeAudit(sql, {
      actorId: context.userId,
      actorLabel: me.email,
      action: "media.scan",
      target: "hdd",
      detail: JSON.stringify(result),
    });
    return result;
  });

export const adminBoard = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    const sql = await getSql();
    await requireAdmin(sql, context.userId);
    enforceMemoryRateLimit(`admin-board:${context.userId}`, 60, 60);
    const titles = await sql.query<Flat>(TITLE_SQL);
    const requests = await sql<{
      id: number;
      author: string;
      title: string;
      kind: string;
      detail: string;
      status: string;
      time: string;
    }>`
      select id, author, title, kind, detail, status, to_char(created_at, 'DD/MM/YYYY HH24:MI') as time
      from film_requests order by id desc
    `;
    const reports = await sql<{
      id: number;
      author: string;
      movie_title: string;
      episode_no: number | null;
      kind: string;
      note: string;
      status: string;
      time: string;
    }>`
      select id, author, movie_title, episode_no, kind, note, status, to_char(created_at, 'DD/MM/YYYY HH24:MI') as time
      from reports order by id desc
    `;
    const members = await sql<{
      user_id: string;
      display_name: string;
      username: string;
      email: string;
      coins: number;
      vip_until: string | null;
      banned: boolean;
      role: string;
      created_at: string;
      last_login: string | null;
      last_ip: string;
    }>`
      select p.user_id, p.display_name, coalesce(u."username", '') as username, p.email,
             p.coins, p.vip_until::text as vip_until, p.banned, p.role,
             to_char(p.created_at, 'DD/MM/YYYY HH24:MI') as created_at,
             (select to_char(max(s."createdAt"), 'DD/MM/YYYY HH24:MI')
                from "session" s where s."userId" = p.user_id) as last_login,
             coalesce((select pr.ip from presence pr
                        where pr.user_id = p.user_id order by pr.last_seen desc limit 1), '') as last_ip
      from profiles p left join "user" u on u.id = p.user_id
      order by p.created_at
    `;
    const comments = await sql<{
      id: number;
      author: string;
      body: string;
      title: string;
      time: string;
      hidden: boolean;
    }>`
      select c.id, c.author, c.body, t.title, c.hidden, to_char(c.created_at, 'DD/MM/YYYY HH24:MI') as time
      from comments c join titles t on t.id = c.title_id
      order by c.id desc limit 40
    `;
    const ratings = await listRecentRatings(sql, 40);
    const notices = await sql<{ id: number; user_id: string; body: string; read: boolean; time: string }>`
      select id, user_id, body, read, to_char(created_at, 'DD/MM/YYYY HH24:MI') as time
      from notices order by id desc limit 40
    `;
    const redirects = await sql<{ old_slug: string; title_id: number }>`
      select old_slug, title_id from slug_redirects order by old_slug
    `;
    const settings = await sql<{ key: string; value: string }>`select key, value from site_settings`;
    const audit = await listAudit(sql, 60);
    const points = await sql<{
      id: number;
      user_id: string;
      kind: string;
      delta: number;
      balance_after: number;
      detail: string;
      time: string;
    }>`
      select id, user_id, kind, delta, balance_after, detail,
             to_char(created_at, 'DD/MM/YYYY HH24:MI') as time
      from point_transactions order by id desc limit 40
    `;
    return {
      audit,
      points,
      titles: groupTitles(titles, () => true),
      episodes: titles
        .filter((r) => r.ep_id != null)
        .map((r) => ({
          id: r.ep_id as number,
          titleId: r.id,
          no: r.ep_no as number,
          title: r.ep_title ?? "",
          dur: r.dur ?? "",
          durationMinutes: r.duration_minutes ?? null,
          src: r.src ?? "",
          subtitle: r.subtitle ?? "",
          sourceType: r.source_type || "url",
          fallbackUrl: r.fallback_url ?? "",
          hddKey: r.hdd_key || r.storage_key || "",
          subtitles: r.subtitles ?? "[]",
          isVip: Boolean(r.is_vip),
          isPublished: r.is_published !== false,
        })),
      requests,
      reports,
      members,
      comments,
      ratings,
      notices,
      redirects,
      settings: Object.fromEntries(settings.map((s) => [s.key, s.value])),
    };
  });

export const exportBackup = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    const sql = await getSql();
    await requireAdmin(sql, context.userId);
    await enforceRateLimit(sql, `admin-backup-export:${context.userId}`, 10, 600);
    const titles = await sql`select * from titles order by id`;
    const episodes = await sql`select id, title_id, no, dur, src, subtitle, sort from episodes order by title_id, no`;
    const redirects = await sql`select old_slug, title_id from slug_redirects`;
    const requests = await sql`select id, author, title, kind, detail, status from film_requests order by id`;
    const reports = await sql`select id, author, movie_title, episode_no, kind, note, status from reports order by id`;
    const settings = await sql`select key, value from site_settings`;
    const at = new Date().toISOString();
    await sql`
      insert into site_settings (key, value) values ('backup_at', ${at})
      on conflict (key) do update set value = excluded.value
    `;
    const profiles = await sql`
      select user_id, display_name, coins, vip_until::text as vip_until, banned, role from profiles order by created_at
    `;
    const comments = await sql`select id, title_id, author, body, hidden from comments order by id`;
    const notices = await sql`select id, user_id, body, read from notices order by id`;
    const instanceRows = await sql<{ value: string }>`select value from site_settings where key = 'instance_id'`;
    const payload = {
      generatedAt: at,
      instanceId: instanceRows[0]?.value ?? "",
      titles,
      episodes,
      redirects,
      requests,
      reports,
      settings,
      profiles,
      comments,
      notices,
    };
    return JSON.parse(JSON.stringify(payload)) as {
      generatedAt: string;
      instanceId: string;
      titles: { id: number; slug: string; title: string }[];
      episodes: { id: number; title_id: number; no: number; dur: string; src: string; subtitle: string; sort: number }[];
      redirects: { old_slug: string; title_id: number }[];
      requests: { id: number; author: string; title: string; kind: string; detail: string; status: string }[];
      reports: { id: number; author: string; movie_title: string; episode_no: number | null; kind: string; note: string; status: string }[];
      settings: { key: string; value: string }[];
    };
  });

export const getMyPoints = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    const sql = await getSql();
    enforceMemoryRateLimit(`my-points:${context.userId}`, 60, 60);
    const profile = await ensureProfile(sql, context.userId);
    return {
      coins: Number(profile.coins),
      history: await pointsHistory(sql, context.userId, 50),
      vip: await vipHistory(sql, context.userId, 20),
    };
  });

export const getAuditLogs = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((limit: number) => Math.min(Math.max(Math.floor(Number(limit) || 100), 1), 500))
  .handler(async ({ context, data }): Promise<AuditRow[]> => {
    const sql = await getSql();
    await requireAdmin(sql, context.userId);
    enforceMemoryRateLimit(`admin-audit:${context.userId}`, 30, 60);
    return listAudit(sql, data);
  });

/**
 * Merge-restore a backup exported by this instance.
 * Nothing is deleted: rows are upserted by id / natural key, so a restore cannot
 * wipe live data. Requires the literal phrase RESTORE and a matching instance id.
 */
export const restoreBackup = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: { payload: string; phrase: string }) => {
    if (input.phrase !== "RESTORE") throw new Error("พิมพ์ RESTORE เพื่อยืนยันการกู้คืน");
    if (typeof input.payload !== "string" || input.payload.length > 8_000_000) {
      throw new Error("ไฟล์สำรองใหญ่เกินหรือว่างเปล่า");
    }
    return input;
  })
  .handler(async ({ context, data }) => {
    const sql = await getSql();
    const me = await requireAdmin(sql, context.userId);
    await enforceRateLimit(sql, `admin-backup-restore:${context.userId}`, 3, 600);
    let parsed: unknown;
    try {
      parsed = JSON.parse(data.payload);
    } catch {
      throw new Error("ไฟล์สำรองไม่ใช่ JSON ที่ถูกต้อง");
    }
    const instanceRows = await sql<{ value: string }>`
      select value from site_settings where key = 'instance_id'
    `;
    const check = validateBackupPayload(parsed, instanceRows[0]?.value ?? null);
    if (!check.ok) throw new Error(check.error);

    // Shared with src/lib/backup/restore.test.ts: slug conflicts are skipped
    // (never abort the batch) and each row has its own savepoint.
    const result = await restoreBackupData(sql, check.payload);
    const warnings = [...check.warnings, ...result.skipped];

    await writeAudit(sql, {
      actorId: context.userId,
      actorLabel: me.email,
      action: "backup.restore",
      target: check.payload.instanceId ?? "unknown",
      detail: `titles=${result.titles} episodes=${result.episodes} skipped=${result.skipped.length}`,
    });
    return { ok: true, titles: result.titles, episodes: result.episodes, warnings };
  });

/** Signed-in member: today's check-in status, streak and current points. */
export const getCheckinStatus = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    const sql = await getSql();
    enforceMemoryRateLimit(`checkin-status:${context.userId}`, 60, 60);
    const profile = await requireActive(sql, context.userId);
    return checkinStatus(sql, context.userId, Number(profile.coins));
  });

/**
 * Claim today's check-in points. No user id is accepted from the client: the
 * target account is always the verified session. A unique (user_id, date) row,
 * a locked profile row and an idempotent ledger key make double clicks and
 * parallel requests harmless.
 */
export const dailyCheckin = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    const sql = await getSql();
    await requireActive(sql, context.userId);
    await enforceRateLimit(sql, `checkin:${context.userId}`, 10, 60);
    const result = await sql.transaction((tx) => applyDailyCheckin(tx, context.userId));
    const mine = await loadMine(sql, context.userId);
    const status = await checkinStatus(sql, context.userId, mine.coins);
    return { ...result, mine, checkin: status };
  });

/** Admin: live presence (members + guests online in the last 5 minutes). */
export const adminOnline = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    const sql = await getSql();
    await requireAdmin(sql, context.userId);
    enforceMemoryRateLimit(`admin-online:${context.userId}`, 120, 60);
    const rows = await sql<{
      session_key: string;
      user_id: string | null;
      anon_id: string | null;
      display_name: string;
      ip: string;
      user_agent: string;
      path: string;
      last_seen: string;
    }>`
      select session_key, user_id, anon_id, display_name, ip, user_agent, path,
             to_char(last_seen, 'DD/MM/YYYY HH24:MI:SS') as last_seen
      from presence
      where last_seen > now() - interval '5 minutes'
      order by last_seen desc limit 300
    `;
    const members = rows
      .filter((r) => r.user_id)
      .map((r) => ({
        key: r.session_key,
        userId: r.user_id as string,
        name: r.display_name || "สมาชิก",
        ip: maskIp(r.ip),
        userAgent: r.user_agent,
        path: r.path,
        lastSeen: r.last_seen,
      }));
    const guests = rows
      .filter((r) => !r.user_id)
      .map((r) => ({
        key: r.session_key,
        anonId: r.anon_id ?? "",
        ip: maskIp(r.ip),
        userAgent: r.user_agent,
        path: r.path,
        lastSeen: r.last_seen,
      }));
    const onlineUserIds = [...new Set(members.map((m) => m.userId))];
    return {
      windowMs: ONLINE_WINDOW_MS,
      updatedAt: new Date().toISOString(),
      total: rows.length,
      members,
      guests,
      onlineUserIds,
    };
  });

export type AdminChatMessage = {
  id: number;
  sender: string;
  name: string;
  body: string;
  time: string;
  read: boolean;
};

export type AdminChatThread = {
  threadKey: string;
  kind: "guest" | "member";
  userId: string | null;
  anonId: string | null;
  name: string;
  contact: string;
  online: boolean;
  unread: number;
  lastTime: string;
  messages: AdminChatMessage[];
};

function safeThreadKey(raw: string): string {
  const value = String(raw ?? "").trim().slice(0, 140);
  if (!/^(guest|user):[A-Za-z0-9-]{4,120}$/.test(value)) throw new Error("ไม่พบห้องแชท");
  return value;
}

/** Admin: chat inbox grouped by guest/member thread with unread counts. */
export const adminChat = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    const sql = await getSql();
    await requireAdmin(sql, context.userId);
    enforceMemoryRateLimit(`admin-chat:${context.userId}`, 120, 60);
    const rows = await sql<{
      id: number;
      thread_key: string;
      user_id: string | null;
      anon_id: string | null;
      sender: string;
      sender_name: string;
      contact: string;
      body: string;
      read_by_admin: boolean;
      time: string;
    }>`
      select id, thread_key, user_id, anon_id, sender, sender_name, contact, body,
             read_by_admin, to_char(created_at, 'DD/MM/YYYY HH24:MI') as time
      from chat_messages order by id desc limit 800
    `;
    const onlineRows = await sql<{ user_id: string | null; anon_id: string | null }>`
      select user_id, anon_id from presence where last_seen > now() - interval '5 minutes'
    `;
    const onlineUsers = new Set(onlineRows.filter((r) => r.user_id).map((r) => r.user_id as string));
    const onlineAnons = new Set(onlineRows.filter((r) => r.anon_id).map((r) => r.anon_id as string));
    const map = new Map<string, AdminChatThread>();
    for (const row of [...rows].reverse()) {
      let thread = map.get(row.thread_key);
      if (!thread) {
        const kind: "guest" | "member" = row.thread_key.startsWith("user:") ? "member" : "guest";
        thread = {
          threadKey: row.thread_key,
          kind,
          userId: row.user_id,
          anonId: row.anon_id,
          name: row.sender_name || (kind === "member" ? "สมาชิก" : "ผู้เยี่ยมชม"),
          contact: row.contact || "",
          online: row.user_id
            ? onlineUsers.has(row.user_id)
            : row.anon_id
              ? onlineAnons.has(row.anon_id)
              : false,
          unread: 0,
          lastTime: row.time,
          messages: [],
        };
        map.set(row.thread_key, thread);
      }
      if (row.sender_name && row.sender !== "admin") thread.name = row.sender_name;
      if (row.contact && row.sender !== "admin") thread.contact = row.contact;
      if (!row.read_by_admin && row.sender !== "admin") thread.unread += 1;
      thread.lastTime = row.time;
      thread.messages.push({
        id: Number(row.id),
        sender: row.sender,
        name: row.sender_name,
        body: row.body,
        time: row.time,
        read: row.read_by_admin,
      });
    }
    const threads = [...map.values()].sort((a, b) => {
      const ai = a.messages[a.messages.length - 1]?.id ?? 0;
      const bi = b.messages[b.messages.length - 1]?.id ?? 0;
      return bi - ai;
    });
    const unread = threads.reduce((sum, t) => sum + t.unread, 0);
    const settings = await sql<{ key: string; value: string }>`
      select key, value from site_settings where key in ('chat_enabled', 'chat_welcome')
    `;
    const smap = Object.fromEntries(settings.map((r) => [r.key, r.value]));
    return {
      threads,
      unread,
      enabled: (smap.chat_enabled ?? "1") !== "0",
      welcome: smap.chat_welcome ?? "",
    };
  });

export const adminChatRead = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: { threadKey: string }) => ({ threadKey: safeThreadKey(input.threadKey) }))
  .handler(async ({ context, data }) => {
    const sql = await getSql();
    await requireAdmin(sql, context.userId);
    await sql`
      update chat_messages set read_by_admin = true
      where thread_key = ${data.threadKey} and read_by_admin = false
    `;
    return { ok: true };
  });

export const adminChatReply = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: { threadKey: string; body: string }) => {
    const threadKey = safeThreadKey(input.threadKey);
    const draft = normalizeChatDraft({ body: input.body });
    if (!draft.body) throw new Error("กรุณาพิมพ์ข้อความตอบกลับ");
    return { threadKey, body: draft.body };
  })
  .handler(async ({ context, data }) => {
    const sql = await getSql();
    const me = await requireAdmin(sql, context.userId);
    await enforceRateLimit(sql, `admin-chat-reply:${context.userId}`, 120, 60);
    const exists = await sql<{ id: number }>`
      select id from chat_messages where thread_key = ${data.threadKey} limit 1
    `;
    if (!exists.length) throw new Error("ไม่พบห้องแชท");
    const rows = await sql<{
      id: number;
      sender_name: string;
      body: string;
      time: string;
    }>`
      insert into chat_messages (thread_key, sender, sender_name, body, read_by_admin)
      values (${data.threadKey}, 'admin', ${`แอดมิน ${me.display_name || me.email || ""}`.trim().slice(0, 60)}, ${data.body}, true)
      returning id, sender_name, body, to_char(created_at, 'DD/MM/YYYY HH24:MI') as time
    `;
    await writeAudit(sql, {
      actorId: context.userId,
      actorLabel: me.email,
      action: "chat.reply",
      target: data.threadKey,
      detail: `id=${rows[0].id}`,
    });
    return {
      ok: true,
      message: {
        id: Number(rows[0].id),
        sender: "admin",
        name: rows[0].sender_name,
        body: rows[0].body,
        time: rows[0].time,
        read: true,
      },
    };
  });

export const adminChatDelete = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: { threadKey: string; password?: string }) => ({
    threadKey: safeThreadKey(input.threadKey),
    password: String(input.password ?? ""),
  }))
  .handler(async ({ context, data }) => {
    const sql = await getSql();
    const me = await requireAdmin(sql, context.userId);
    await enforceRateLimit(sql, `admin-chat-delete:${context.userId}`, 30, 3600);
    await requireAdminStepUp(sql, context.userId, data.password);
    const removed = await sql<{ id: number }>`
      delete from chat_messages where thread_key = ${data.threadKey} returning id
    `;
    await writeAudit(sql, {
      actorId: context.userId,
      actorLabel: me.email,
      action: "chat.delete_thread",
      target: data.threadKey,
      detail: `messages=${removed.length}`,
    });
    return { ok: true, removed: removed.length };
  });

/** Public client: read chat availability/welcome even when signed out. */
export const getChatSettings = createServerFn({ method: "GET" }).handler(async () => {
  enforceMemoryRateLimit("chat-settings", 180, 60);
  return readOrFallback("getChatSettings", { enabled: true, welcome: "" }, async () => {
    const sql = await getSql();
    const rows = await sql<{ key: string; value: string }>`
      select key, value from site_settings where key in ('chat_enabled', 'chat_welcome')
    `;
    const map = Object.fromEntries(rows.map((r) => [r.key, r.value]));
    return {
      enabled: (map.chat_enabled ?? "1") !== "0",
      welcome: (map.chat_welcome ?? "").slice(0, 500),
    };
  });
});

/** User: redeem a VIP code. Atomic claim + rate limit/lockout + generic errors. */
export const redeemVipCode = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: { code: string }) => {
    const raw = String(input.code ?? "").slice(0, 120);
    const code = normalizeVipCode(raw);
    return { code };
  })
  .handler(async ({ context, data }) => {
    const sql = await getSql();
    await requireActive(sql, context.userId);
    await enforceRateLimit(sql, `vip-redeem:${context.userId}`, 10, 3600);
    if (!data.code || data.code.length < 16 || data.code.length > 64) {
      throw new Error(VIP_CODE_INVALID_MESSAGE);
    }
    let result;
    try {
      result = await sql.transaction((tx) => redeemVipCodeTx(tx, context.userId, data.code));
    } catch (error) {
      const message = error instanceof Error ? error.message : "";
      if (/duplicate key|unique/i.test(message)) {
        await enforceRateLimit(sql, `vip-redeem-fail:${context.userId}`, 5, 3600).catch(() => undefined);
        throw new Error(VIP_CODE_INVALID_MESSAGE);
      }
      throw error;
    }
    if (!result.ok) {
      // Repeated failed guesses lock the account out for an hour (generic 429).
      await enforceRateLimit(sql, `vip-redeem-fail:${context.userId}`, 5, 3600);
      throw new Error(VIP_CODE_INVALID_MESSAGE);
    }
    await writeAudit(sql, {
      actorId: context.userId,
      actorLabel: "",
      action: "vip_code.redeem",
      target: data.code.slice(-4),
      detail: `days=${result.vipDays} until=${result.vipUntil}`,
    });
    await sql`
      insert into notices (user_id, body)
      values (${context.userId}, ${`ใช้โค้ด VIP สำเร็จ รับสิทธิ์ ${result.vipDays} วัน`})
    `;
    const mine = await loadMine(sql, context.userId);
    return { ok: true as const, vipDays: result.vipDays, vipUntil: result.vipUntil, mine };
  });

/** Admin: generate single or batch VIP codes. Plaintext is returned ONCE. */
export const generateVipCodes = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: {
    count?: number;
    vipDays: number;
    label?: string;
    note?: string;
    maxUses?: number;
    expiresInDays?: number | null;
    password?: string;
  }) => {
    const schema = z.object({
      count: z.coerce.number().int().min(1).max(50).default(1),
      vipDays: z.coerce.number().int().min(1).max(3650),
      label: z.string().max(80).optional().default(""),
      note: z.string().max(240).optional().default(""),
      maxUses: z.coerce.number().int().min(1).max(1000).optional().default(1),
      expiresInDays: z.union([z.coerce.number().int().min(0).max(3650), z.null()]).optional().default(null),
      password: z.string().max(200).optional().default(""),
    });
    const parsed = schema.safeParse(input ?? {});
    if (!parsed.success) throw new Error("ข้อมูลโค้ด VIP ไม่ถูกต้อง");
    return parsed.data;
  })
  .handler(async ({ context, data }) => {
    const sql = await getSql();
    const me = await requireAdmin(sql, context.userId);
    await enforceRateLimit(sql, `admin-vip-generate:${context.userId}`, 10, 60);
    await requireAdminStepUp(sql, context.userId, data.password);
    const expiresAt =
      data.expiresInDays && data.expiresInDays > 0
        ? new Date(Date.now() + data.expiresInDays * 86400000).toISOString()
        : null;
    const generated: { id: string; code: string; vipDays: number; maxUses: number; expiresAt: string | null }[] = [];
    await sql.transaction(async (tx) => {
      for (let i = 0; i < data.count; i += 1) {
        const code = generateVipCode();
        const hash = hashVipCode(code);
        const rows = await tx<{ id: string }>`
          insert into vip_codes (code_hash, code_prefix, vip_days, label, note, max_uses, expires_at, created_by)
          values (${hash}, ${vipCodePrefix(code)}, ${data.vipDays}, ${clampText(data.label, 80)},
                  ${clampText(data.note, 240)}, ${data.maxUses}, ${expiresAt}, ${context.userId})
          returning id
        `;
        generated.push({
          id: rows[0].id,
          code,
          vipDays: data.vipDays,
          maxUses: data.maxUses,
          expiresAt,
        });
      }
    });
    await writeAudit(sql, {
      actorId: context.userId,
      actorLabel: me.email,
      action: "vip_code.generate",
      target: String(generated.length),
      detail: JSON.stringify({
        count: generated.length,
        vipDays: data.vipDays,
        maxUses: data.maxUses,
        label: data.label,
        expiresAt,
      }),
    });
    return { ok: true, codes: generated };
  });

/** Admin: list VIP codes (hash is never returned) with redeem counts. */
export const adminVipCodes = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    const sql = await getSql();
    await requireAdmin(sql, context.userId);
    enforceMemoryRateLimit(`admin-vip-codes:${context.userId}`, 90, 60);
    const rows = await sql<{
      id: string;
      code_prefix: string;
      vip_days: number;
      label: string;
      note: string;
      max_uses: number;
      used_count: number;
      expires_at: string | null;
      revoked_at: string | null;
      created_at: string;
      redemptions: number;
    }>`
      select c.id, c.code_prefix, c.vip_days, c.label, c.note, c.max_uses, c.used_count,
             c.expires_at::text as expires_at, c.revoked_at::text as revoked_at,
             to_char(c.created_at, 'DD/MM/YYYY HH24:MI') as created_at,
             (select count(*)::int from vip_code_redemptions r where r.code_id = c.id) as redemptions
      from vip_codes c order by c.created_at desc limit 200
    `;
    return {
      codes: rows.map((row) => ({
        id: row.id,
        prefix: row.code_prefix,
        vipDays: Number(row.vip_days),
        label: row.label,
        note: row.note,
        maxUses: Number(row.max_uses),
        usedCount: Number(row.used_count),
        redemptions: Number(row.redemptions),
        expiresAt: row.expires_at,
        revokedAt: row.revoked_at,
        createdAt: row.created_at,
        status: row.revoked_at
          ? "revoked"
          : row.expires_at && Date.parse(row.expires_at) <= Date.now()
            ? "expired"
            : Number(row.used_count) >= Number(row.max_uses)
              ? "used_up"
              : "active",
      })),
    };
  });

export const revokeVipCode = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: { id: string; password?: string }) => {
    const id = String(input.id ?? "").trim().slice(0, 64);
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw new Error("ไม่พบโค้ด VIP");
    return { id, password: String(input.password ?? "") };
  })
  .handler(async ({ context, data }) => {
    const sql = await getSql();
    const me = await requireAdmin(sql, context.userId);
    await enforceRateLimit(sql, `admin-vip-revoke:${context.userId}`, 30, 60);
    await requireAdminStepUp(sql, context.userId, data.password);
    const rows = await sql<{ id: string }>`
      update vip_codes set revoked_at = now(), revoked_by = ${context.userId}
      where id = ${data.id} and revoked_at is null
      returning id
    `;
    if (!rows.length) throw new Error("ไม่พบโค้ด VIP หรือถูกยกเลิกแล้ว");
    await writeAudit(sql, {
      actorId: context.userId,
      actorLabel: me.email,
      action: "vip_code.revoke",
      target: data.id,
      detail: "revoked",
    });
    return { ok: true };
  });

/** Admin: set a new password for a member and sign that member out everywhere. */
export const adminResetPassword = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: { userId: string; newPassword: string }) => {
    const userId = String(input.userId ?? "").trim();
    const newPassword = String(input.newPassword ?? "");
    if (!userId) throw new Error("ไม่พบสมาชิก");
    if (newPassword.length < 8) throw new Error("รหัสผ่านใหม่ต้องมีอย่างน้อย 8 ตัวอักษร");
    if (newPassword.length > 128) throw new Error("รหัสผ่านใหม่ยาวเกิน 128 ตัวอักษร");
    if (!newPassword.trim()) throw new Error("รหัสผ่านใหม่ต้องไม่เป็นช่องว่าง");
    return { userId, newPassword };
  })
  .handler(async ({ context, data }) => {
    const sql = await getSql();
    const me = await requireAdmin(sql, context.userId);
    await enforceRateLimit(sql, `admin-reset:${context.userId}`, 20, 3600);
    const users = await sql<{ id: string; email: string }>`
      select id, email from "user" where id = ${data.userId} limit 1
    `;
    const target = users[0];
    if (!target) throw new Error("ไม่พบบัญชีสมาชิก");
    const hash = await hashPassword(data.newPassword);
    await sql.transaction(async (tx) => {
      const updated = await tx<{ id: string }>`
        update "account" set password = ${hash}, "updatedAt" = now()
        where "userId" = ${data.userId} and "providerId" = 'credential'
        returning id
      `;
      if (!updated[0]) {
        await tx`
          insert into "account" (id, "accountId", "providerId", "userId", password, "createdAt", "updatedAt")
          values (${randomUUID()}, ${data.userId}, 'credential', ${data.userId}, ${hash}, now(), now())
        `;
      }
      await tx`delete from "session" where "userId" = ${data.userId}`;
      await tx`
        insert into notices (user_id, body)
        values (${data.userId}, 'แอดมินรีเซ็ตรหัสผ่านให้คุณแล้ว กรุณาเข้าสู่ระบบใหม่')
      `;
    });
    await writeAudit(sql, {
      actorId: context.userId,
      actorLabel: me.email,
      action: "member.reset_password",
      target: data.userId,
      detail: target.email,
    });
    await logSecurityEvent(sql, {
      kind: "password_reset_by_admin",
      actorId: context.userId,
      detail: data.userId,
    });
    return { ok: true };
  });

/** The signed-in member downloads every row we hold about them. */
export const getMyData = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    const sql = await getSql();
    await enforceRateLimit(sql, `my-data:${context.userId}`, 10, 600);
    const profile = await ensureProfile(sql, context.userId);
    const [likes, later, unlocks, progress, comments, requests, reports, points, vip] = await Promise.all([
      sql<{ title_id: number }>`select title_id from likes where user_id = ${context.userId}`,
      sql<{ title_id: number }>`select title_id from watch_later where user_id = ${context.userId}`,
      sql<{ title_id: number }>`select title_id from unlocks where user_id = ${context.userId}`,
      sql<{ title_id: number; no: number; seconds: number; done: boolean }>`
        select e.title_id, e.no, p.seconds, p.done
        from progress p join episodes e on e.id = p.episode_id where p.user_id = ${context.userId}
      `,
      sql<{ title_id: number; body: string; created_at: string }>`
        select title_id, body, created_at::text as created_at from comments where user_id = ${context.userId}
      `,
      sql<{ title: string; kind: string; detail: string; status: string; created_at: string }>`
        select title, kind, detail, status, created_at::text as created_at
        from film_requests where user_id = ${context.userId}
      `,
      sql<{ movie_title: string; episode_no: number | null; kind: string; note: string; status: string; created_at: string }>`
        select movie_title, episode_no, kind, note, status, created_at::text as created_at
        from reports where user_id = ${context.userId}
      `,
      pointsHistory(sql, context.userId, 200),
      vipHistory(sql, context.userId, 50),
    ]);
    return {
      exportedAt: new Date().toISOString(),
      account: {
        id: context.userId,
        displayName: profile.display_name,
        email: profile.email,
        coins: Number(profile.coins),
        vipUntil: profile.vip_until,
        role: profile.role,
      },
      likes,
      watchLater: later,
      unlocks,
      progress,
      comments,
      requests,
      reports,
      points,
      vip,
    };
  });

/**
 * Delete the account and its personal data. The profile row stays as an
 * anonymised shell so the points ledger and audit history keep their integrity.
 */
export const deleteMyAccount = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: { confirm: string }) => {
    if (input.confirm !== "DELETE") throw new Error("พิมพ์ DELETE เพื่อยืนยันการลบบัญชี");
    return input;
  })
  .handler(async ({ context }) => {
    const sql = await getSql();
    await enforceRateLimit(sql, `account-delete:${context.userId}`, 5, 600);
    await ensureProfile(sql, context.userId);
    // Shared with src/lib/privacy/account.test.ts. Removing the auth identity
    // also removes its sessions and accounts (ON DELETE CASCADE).
    const counts = await purgeAccountData(sql, context.userId);
    await logSecurityEvent(sql, {
      kind: "account_deleted",
      actorId: context.userId,
      detail: `comments=${counts.comments} likes=${counts.likes} progress=${counts.progress}`,
    });
    return { ok: true, deleted: counts };
  });

/** Admin: run the retention policy now (also safe to call from a cron job). */
export const pruneRetentionNow = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    const sql = await getSql();
    const me = await requireAdmin(sql, context.userId);
    await enforceRateLimit(sql, `privacy-prune:${context.userId}`, 5, 600);
    const result = await prunePrivacyData(sql);
    await writeAudit(sql, {
      actorId: context.userId,
      actorLabel: me.email,
      action: "privacy.prune",
      target: "retention",
      detail: JSON.stringify(result),
    });
    await logSecurityEvent(sql, { kind: "retention_pruned", actorId: context.userId, detail: JSON.stringify(result) });
    return result;
  });

export const getSecurityLogs = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((limit: number) => Math.min(Math.max(Math.floor(Number(limit) || 100), 1), 500))
  .handler(async ({ context, data }) => {
    const sql = await getSql();
    await requireAdmin(sql, context.userId);
    enforceMemoryRateLimit(`admin-security-logs:${context.userId}`, 30, 60);
    return listSecurityLogs(sql, data);
  });


// ── Featured carousel ───────────────────────────────────────────────────────

export type FeaturedPayload = { items: FeaturedCard[]; usingFallback: boolean };

/** Public home-page carousel: active rows in position order, 30 s memory cache. */
export const getFeaturedItems = createServerFn({ method: "GET" }).handler(
  async (): Promise<FeaturedPayload> => {
    enforceRequestMemoryRateLimit("api-featured", 300, 60);
    return readOrFallback<FeaturedPayload>(
      "getFeaturedItems",
      { items: [], usingFallback: false },
      async () => {
        const sql = await getSql();
        return getPublicFeatured(sql);
      },
    );
  },
);

const featuredIdSchema = z.object({ id: z.number().int().positive().max(2_000_000_000) });

const featuredAddSchema = z.object({
  mediaId: z.number().int().positive().max(2_000_000_000),
  placement: z.enum(["top", "bottom"]).default("bottom"),
});

const featuredUpdateSchema = z.object({
  id: z.number().int().positive().max(2_000_000_000),
  customTitle: z.string().max(FEATURED_TITLE_MAX).nullish(),
  customDescription: z.string().max(FEATURED_DESCRIPTION_MAX).nullish(),
});

const featuredMoveSchema = z.object({
  id: z.number().int().positive().max(2_000_000_000),
  direction: z.enum(["up", "down"]),
});

const featuredToggleSchema = z.object({
  id: z.number().int().positive().max(2_000_000_000),
  isActive: z.boolean(),
});

const featuredSearchSchema = z.object({ q: z.string().max(100) });

/** Shared admin guard: server-side role + TOTP + rate limit, then a clean error. */
async function runFeaturedWrite<T>(userId: string, limitKey: string, task: (sql: Sql) => Promise<T>): Promise<T> {
  const sql = await getSql();
  await requireAdmin(sql, userId);
  await enforceRateLimit(sql, `admin-featured-${limitKey}:${userId}`, 60, 60);
  try {
    return await task(sql);
  } catch (err) {
    if (err instanceof FeaturedError) throw new Error(err.message);
    throw err;
  } finally {
    invalidateFeaturedCache();
  }
}

export const adminFeaturedList = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }): Promise<AdminFeaturedPayload> => {
    const sql = await getSql();
    await requireAdmin(sql, context.userId);
    await enforceRateLimit(sql, `admin-featured-list:${context.userId}`, 120, 60);
    return listAdminFeatured(sql);
  });

export const adminFeaturedSearch = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: unknown) => featuredSearchSchema.parse(input))
  .handler(async ({ context, data }): Promise<FeaturedSearchResult[]> => {
    const sql = await getSql();
    await requireAdmin(sql, context.userId);
    await enforceRateLimit(sql, `admin-featured-search:${context.userId}`, 120, 60);
    return searchTitlesForFeatured(sql, data.q);
  });

export const adminFeaturedAdd = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: unknown) => featuredAddSchema.parse(input))
  .handler(async ({ context, data }) => {
    return runFeaturedWrite(context.userId, "add", async (sql) => {
      const result = await addFeaturedItem(sql, data.mediaId, data.placement);
      const me = await ensureProfile(sql, context.userId);
      await writeAudit(sql, {
        actorId: context.userId,
        actorLabel: me.email,
        action: "featured.add",
        target: String(result.id),
        detail: `title ${data.mediaId} · ${data.placement}`,
      });
      return result;
    });
  });

export const adminFeaturedUpdate = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: unknown) => featuredUpdateSchema.parse(input))
  .handler(async ({ context, data }) => {
    return runFeaturedWrite(context.userId, "update", async (sql) => {
      const customTitle = overrideOrNull(data.customTitle, FEATURED_TITLE_MAX);
      const customDescription = overrideOrNull(data.customDescription, FEATURED_DESCRIPTION_MAX);
      await updateFeaturedItem(sql, data.id, customTitle, customDescription);
      const me = await ensureProfile(sql, context.userId);
      await writeAudit(sql, {
        actorId: context.userId,
        actorLabel: me.email,
        action: "featured.update",
        target: String(data.id),
        detail: customTitle || customDescription ? "custom text set" : "custom text cleared",
      });
      return { ok: true };
    });
  });

export const adminFeaturedMove = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: unknown) => featuredMoveSchema.parse(input))
  .handler(async ({ context, data }) => {
    return runFeaturedWrite(context.userId, "move", async (sql) => {
      await moveFeaturedItem(sql, data.id, data.direction);
      const me = await ensureProfile(sql, context.userId);
      await writeAudit(sql, {
        actorId: context.userId,
        actorLabel: me.email,
        action: "featured.move",
        target: String(data.id),
        detail: data.direction,
      });
      return { ok: true };
    });
  });

export const adminFeaturedToggle = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: unknown) => featuredToggleSchema.parse(input))
  .handler(async ({ context, data }) => {
    return runFeaturedWrite(context.userId, "toggle", async (sql) => {
      await toggleFeaturedItem(sql, data.id, data.isActive);
      const me = await ensureProfile(sql, context.userId);
      await writeAudit(sql, {
        actorId: context.userId,
        actorLabel: me.email,
        action: "featured.toggle",
        target: String(data.id),
        detail: data.isActive ? "active" : "inactive",
      });
      return { ok: true };
    });
  });

export const adminFeaturedRemove = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: unknown) => featuredIdSchema.parse(input))
  .handler(async ({ context, data }) => {
    return runFeaturedWrite(context.userId, "remove", async (sql) => {
      await removeFeaturedItem(sql, data.id);
      const me = await ensureProfile(sql, context.userId);
      await writeAudit(sql, {
        actorId: context.userId,
        actorLabel: me.email,
        action: "featured.remove",
        target: String(data.id),
      });
      return { ok: true };
    });
  });

/* ------------------------------------------------------------------------- *
 * Share cards (OG images)
 * ------------------------------------------------------------------------- */

const ogTitleIdSchema = z.object({ id: z.number().int().positive().max(2_000_000_000) });

export type OgStatusPayload = {
  id: number;
  status: string;
  error: string;
  cardUrl: string;
  shareTitle: string;
  version: number;
  updatedAt: string | null;
};

/** Admin-only card status, polled by the media form while a job runs. */
export const adminOgStatus = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: unknown) => ogTitleIdSchema.parse(input))
  .handler(async ({ context, data }): Promise<OgStatusPayload> => {
    const sql = await getSql();
    await requireAdmin(sql, context.userId);
    await enforceRateLimit(sql, `admin-og-status:${context.userId}`, 240, 60);
    const row = await ogStatusFor(data.id);
    if (!row) throw new Error("ไม่พบเรื่องนี้");
    const meta = await sql<{ title: string; original_title: string | null; year: number }>`
      select title, original_title, year from titles where id = ${data.id} limit 1
    `;
    const head = meta[0];
    return {
      id: row.id,
      status: row.status,
      error: row.error,
      cardUrl: ogImageHref({
        siteUrl: getSiteConfig().siteUrl,
        ogImage: row.ogImage,
        version: row.version,
        serveBase: ogServeBaseFromEnv(),
      }),
      shareTitle: composeOgTitle({
        title: head?.title ?? "",
        originalTitle: head?.original_title ?? "",
        year: head?.year,
      }),
      version: row.version,
      updatedAt: row.updatedAt,
    };
  });

/** Queue a manual rebuild; the request returns before the render starts. */
export const adminRegenerateOg = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: unknown) => ogTitleIdSchema.parse(input))
  .handler(async ({ context, data }) => {
    const sql = await getSql();
    const me = await requireAdmin(sql, context.userId);
    await enforceRateLimit(sql, `admin-og-regen:${context.userId}`, 30, 60);
    const rows = await sql<{ id: number }>`select id from titles where id = ${data.id} limit 1`;
    if (!rows[0]) throw new Error("ไม่พบเรื่องนี้");
    await writeAudit(sql, {
      actorId: context.userId,
      actorLabel: me.email,
      action: "og.regenerate",
      target: String(data.id),
      detail: "manual",
    });
    await enqueueOgImage(data.id);
    return { ok: true, queued: true };
  });

export type OgBackfillPayload = {
  running: boolean;
  total: number;
  done: number;
  failed: number;
  skipped: number;
  startedAt: string | null;
  /** Last run stored in the database — survives a restart. */
  last: BackfillRunRow | null;
};

/** Catalog backfill: one card at a time through the same queue, resumable. */
export const adminOgBackfillStatus = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }): Promise<OgBackfillPayload> => {
    const sql = await getSql();
    await requireAdmin(sql, context.userId);
    await enforceRateLimit(sql, `admin-og-backfill-status:${context.userId}`, 240, 60);
    return { ...backfillStatus(), last: await lastBackfill() };
  });

export const adminStartOgBackfill = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: unknown) => z.object({ password: z.string().min(1).max(200) }).parse(input))
  .handler(async ({ context, data }): Promise<OgBackfillPayload> => {
    const sql = await getSql();
    const me = await requireAdmin(sql, context.userId);
    await enforceRateLimit(sql, `admin-og-backfill:${context.userId}`, 5, 60);
    await requireAdminStepUp(sql, context.userId, data.password);
    const state = await startBackfill({ id: context.userId, label: me.email });
    return { ...state, last: await lastBackfill() };
  });

export const adminCancelOgBackfill = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .handler(async ({ context }): Promise<OgBackfillPayload> => {
    const sql = await getSql();
    const me = await requireAdmin(sql, context.userId);
    await enforceRateLimit(sql, `admin-og-backfill-cancel:${context.userId}`, 30, 60);
    const state = cancelBackfill();
    await writeAudit(sql, {
      actorId: context.userId,
      actorLabel: me.email,
      action: "og.backfill.cancel",
      target: "catalog",
      detail: `${state.done}/${state.total}`,
    });
    return { ...state, last: await lastBackfill() };
  });

// ── Genres ──────────────────────────────────────────────────────────────────

export type GenrePagePayload = {
  genre: GenreSummary;
  titles: SeoTitle[];
  page: number;
  pages: number;
  total: number;
  siblings: GenreSummary[];
};

/** Public nav/home list: active genres in admin order, 30 s memory cache. */
export const getGenres = createServerFn({ method: "GET" }).handler(
  async (): Promise<GenreSummary[]> => {
    enforceRequestMemoryRateLimit("api-genres", 300, 60);
    return readOrFallback<GenreSummary[]>("getGenres", [], async () => {
      const sql = await getSql();
      return getPublicGenres(sql);
    });
  },
);

/**
 * Public genre page: one page of published titles plus the sibling links.
 * Titles come from the cached SEO catalog filtered by the `title_genres`
 * mapping, so a title listed in two genres shows up on both pages.
 */
export const getGenrePage = createServerFn({ method: "GET" })
  .validator((input: unknown) =>
    z
      .object({ slug: z.string().min(1).max(120), page: genrePageParamSchema })
      .parse(input),
  )
  .handler(async ({ data }): Promise<GenrePagePayload | null> => {
    enforceRequestMemoryRateLimit("api-genre-page", 300, 60);
    return readOrFallback<GenrePagePayload | null>("getGenrePage", null, async () => {
      const sql = await getSql();
      const genre = await getGenreBySlug(sql, data.slug);
      if (!genre || !genre.is_active) return null;
      const members = new Set(
        (
          await sql<{ title_id: number }>`
            select title_id from title_genres where genre_id = ${genre.id}
          `
        ).map((row) => Number(row.title_id)),
      );
      const all = sortNewestTitles((await listPublishedTitles()).filter((title) => members.has(title.id)));
      const paged = paginate(all, data.page ?? 1);
      const summaries = await getPublicGenres(sql);
      const summary = summaries.find((row) => Number(row.id) === Number(genre.id));
      return {
        genre: summary ?? { ...genre, count: all.length },
        titles: paged.items,
        page: paged.page,
        pages: paged.pages,
        total: all.length,
        siblings: summaries.filter((row) => Number(row.id) !== Number(genre.id)),
      };
    });
  });

async function runGenreWrite<T>(userId: string, limitKey: string, task: (sql: Sql) => Promise<T>): Promise<T> {
  const sql = await getSql();
  await requireAdmin(sql, userId);
  await enforceRateLimit(sql, `admin-genre-${limitKey}:${userId}`, 60, 60);
  try {
    return await task(sql);
  } catch (err) {
    if (err instanceof GenreError) throw new Error(err.message);
    throw err;
  } finally {
    invalidateGenreCache();
    invalidateSeoCache();
  }
}

export const adminGenreList = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }): Promise<GenreSummary[]> => {
    const sql = await getSql();
    await requireAdmin(sql, context.userId);
    await enforceRateLimit(sql, `admin-genre-list:${context.userId}`, 120, 60);
    return listGenreSummaries(sql);
  });

export const adminGenreCreate = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: unknown) => genreCreateSchema.parse(input))
  .handler(async ({ context, data }) => {
    return runGenreWrite(context.userId, "create", async (sql) => {
      const genre = await createGenre(sql, data.name, data.seoTitle ?? "", data.seoDescription ?? "");
      const me = await ensureProfile(sql, context.userId);
      await writeAudit(sql, {
        actorId: context.userId,
        actorLabel: me.email,
        action: "genre.create",
        target: String(genre.id),
        detail: genre.name,
      });
      return genre;
    });
  });

export const adminGenreUpdate = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: unknown) => genreUpdateSchema.parse(input))
  .handler(async ({ context, data }) => {
    return runGenreWrite(context.userId, "update", async (sql) => {
      const genre = await updateGenre(sql, data.id, {
        name: data.name,
        seoTitle: data.seoTitle,
        seoDescription: data.seoDescription,
      });
      const me = await ensureProfile(sql, context.userId);
      await writeAudit(sql, {
        actorId: context.userId,
        actorLabel: me.email,
        action: "genre.update",
        target: String(genre.id),
        detail: [data.name ? `name=${genre.name}` : "", data.seoTitle !== undefined ? "seo-title" : ""]
          .filter(Boolean)
          .join(" "),
      });
      return genre;
    });
  });

export const adminGenreMove = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: unknown) => genreMoveSchema.parse(input))
  .handler(async ({ context, data }) => {
    return runGenreWrite(context.userId, "move", async (sql) => {
      await moveGenre(sql, data.id, data.direction);
      const me = await ensureProfile(sql, context.userId);
      await writeAudit(sql, {
        actorId: context.userId,
        actorLabel: me.email,
        action: "genre.move",
        target: String(data.id),
        detail: data.direction,
      });
      return { ok: true };
    });
  });

export const adminGenreToggle = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: unknown) => genreToggleSchema.parse(input))
  .handler(async ({ context, data }) => {
    return runGenreWrite(context.userId, "toggle", async (sql) => {
      await toggleGenre(sql, data.id, data.isActive);
      const me = await ensureProfile(sql, context.userId);
      await writeAudit(sql, {
        actorId: context.userId,
        actorLabel: me.email,
        action: "genre.toggle",
        target: String(data.id),
        detail: data.isActive ? "active" : "hidden",
      });
      return { ok: true };
    });
  });

export const adminGenreDelete = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: unknown) => genreDeleteSchema.parse(input))
  .handler(async ({ context, data }) => {
    return runGenreWrite(context.userId, "delete", async (sql) => {
      await deleteGenre(sql, data.id);
      const me = await ensureProfile(sql, context.userId);
      await writeAudit(sql, {
        actorId: context.userId,
        actorLabel: me.email,
        action: "genre.delete",
        target: String(data.id),
        detail: "detached from titles",
      });
      return { ok: true };
    });
  });

export const adminGenreMerge = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: unknown) => genreMergeSchema.parse(input))
  .handler(async ({ context, data }) => {
    return runGenreWrite(context.userId, "merge", async (sql) => {
      const result = await mergeGenres(sql, data.sourceId, data.targetId);
      const me = await ensureProfile(sql, context.userId);
      await writeAudit(sql, {
        actorId: context.userId,
        actorLabel: me.email,
        action: "genre.merge",
        target: String(data.sourceId),
        detail: `into ${data.targetId} · ${result.moved} links`,
      });
      return result;
    });
  });

export const adminTitleGenres = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator((input: unknown) => z.object({ titleId: z.number().int().positive() }).parse(input))
  .handler(async ({ context, data }): Promise<number[]> => {
    const sql = await getSql();
    await requireAdmin(sql, context.userId);
    await enforceRateLimit(sql, `admin-title-genres:${context.userId}`, 240, 60);
    return genreIdsForTitle(sql, data.titleId);
  });

export const adminSetTitleGenres = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: unknown) => titleGenresSchema.parse(input))
  .handler(async ({ context, data }) => {
    return runGenreWrite(context.userId, "title-genres", async (sql) => {
      await setTitleGenres(sql, data.titleId, data.genreIds);
      const me = await ensureProfile(sql, context.userId);
      await writeAudit(sql, {
        actorId: context.userId,
        actorLabel: me.email,
        action: "genre.title-set",
        target: String(data.titleId),
        detail: data.genreIds.join(","),
      });
      return { ok: true };
    });
  });
