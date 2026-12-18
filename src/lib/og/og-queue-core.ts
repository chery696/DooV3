import { mkdir, rename, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { OG_JOB_TIMEOUT_MS, ogMediaKind, ogStorageKey } from "./og-core.ts";
import { OgSkipError } from "./og-render.server.ts";
import {
  loadCardRow,
  markCardStatus,
  readCardStatus,
  saveCard,
  titlesMissingCard,
  type CardStatusRow,
} from "./og-store.server.ts";
import type { Sql } from "../db";

export type OgJobState = "queued" | "running" | "ready" | "error" | "skipped";

export type BackfillState = {
  running: boolean;
  total: number;
  done: number;
  failed: number;
  skipped: number;
  cancelled: boolean;
  startedAt: string | null;
};

export type OgQueueDeps = {
  getSql: () => Promise<Sql>;
  /** Absolute folder that holds the generated cards. */
  cardDir: () => Promise<string>;
  render: (input: {
    poster: Buffer;
    title: string;
    originalTitle: string;
    year: number;
    siteName: string;
  }) => Promise<Buffer>;
  readPoster: (path: string) => Promise<Buffer>;
  siteName: () => string;
  audit?: (input: {
    actorId: string;
    actorLabel: string;
    action: string;
    target: string;
    detail: string;
  }) => Promise<void>;
  onGenerated?: (titleId: number) => void;
  onError?: (message: string, err: unknown) => void;
  timeoutMs?: number;
};

/**
 * The card pipeline with its edges injected, so the whole job — render, file
 * swap, database update, failure bookkeeping — runs in tests against an
 * in-memory Postgres. One job at a time: the owner may be on a phone.
 */
export function createOgQueue(deps: OgQueueDeps) {
  const pending: number[] = [];
  const inFlight = new Set<number>();
  let draining = false;
  const timeoutMs = deps.timeoutMs ?? OG_JOB_TIMEOUT_MS;

  const backfill: BackfillState = {
    running: false,
    total: 0,
    done: 0,
    failed: 0,
    skipped: 0,
    cancelled: false,
    startedAt: null,
  };

  const logError = (message: string, err: unknown) => deps.onError?.(message, err);

  async function deleteOldCard(storageKey: string): Promise<void> {
    const root = await deps.cardDir();
    try {
      await unlink(path.join(root, path.basename(storageKey)));
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "ENOENT") logError("og: could not delete previous card", err);
    }
  }

  async function runJob(id: number): Promise<OgJobState> {
    const sql = await deps.getSql();
    const row = await loadCardRow(sql, id);
    if (!row) return "error";
    await markCardStatus(sql, id, "running");

    const storageKey = ogStorageKey(ogMediaKind(row.kind), row.id);
    if (!storageKey) {
      await markCardStatus(sql, id, "error", "รหัสเรื่องไม่ถูกต้อง");
      return "error";
    }

    try {
      const poster = await deps.readPoster(row.poster);
      const buffer = await deps.render({
        poster,
        title: row.title,
        originalTitle: row.originalTitle,
        year: row.year,
        siteName: deps.siteName(),
      });
      const root = await deps.cardDir();
      await mkdir(root, { recursive: true });
      const target = path.join(root, path.basename(storageKey));
      const temp = `${target}.${process.pid}.tmp`;
      await writeFile(temp, buffer);
      // Swap in the new file only once it is fully written, so a crash mid-render
      // never leaves a truncated card in place of a working one.
      await rename(temp, target);
      if (row.ogImage && row.ogImage !== storageKey) await deleteOldCard(row.ogImage);
      const version = await saveCard(sql, { id, storageKey, previousVersion: row.version });
      deps.onGenerated?.(id);
      await deps.audit?.({
        actorId: "system",
        actorLabel: "og-job",
        action: "og.generate",
        target: String(id),
        detail: `${storageKey} v${version} · ${Math.round(buffer.length / 1024)}KB`,
      });
      return "ready";
    } catch (err) {
      const skipped = err instanceof OgSkipError;
      const message = (err as Error)?.message || "สร้างรูปไม่สำเร็จ";
      if (!skipped) logError("og: render failed", err);
      try {
        await markCardStatus(sql, id, skipped ? "skipped" : "error", message);
      } catch (statusErr) {
        logError("og: could not store status", statusErr);
      }
      return skipped ? "skipped" : "error";
    }
  }

  async function withTimeout(id: number): Promise<OgJobState> {
    let timer: NodeJS.Timeout | undefined;
    try {
      return await Promise.race([
        runJob(id),
        new Promise<OgJobState>((_, reject) => {
          timer = setTimeout(() => reject(new Error("ใช้เวลานานเกิน 30 วินาที")), timeoutMs);
        }),
      ]);
    } catch (err) {
      logError("og: job timed out", err);
      try {
        const sql = await deps.getSql();
        await markCardStatus(sql, id, "error", "ใช้เวลานานเกิน 30 วินาที");
      } catch {
        /* database already gone */
      }
      return "error";
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  async function drain(): Promise<void> {
    if (draining) return;
    draining = true;
    try {
      while (pending.length > 0) {
        const id = pending.shift() as number;
        inFlight.add(id);
        const outcome = await withTimeout(id);
        inFlight.delete(id);
        if (backfill.running) {
          backfill.done += 1;
          if (outcome === "error") backfill.failed += 1;
          if (outcome === "skipped") backfill.skipped += 1;
          if (backfill.cancelled) {
            pending.length = 0;
            backfill.running = false;
          }
        }
      }
    } finally {
      draining = false;
      if (backfill.running) backfill.running = false;
    }
  }

  return {
    /** Queue a rebuild. Returns immediately — an admin save never waits. */
    async enqueue(id: number): Promise<void> {
      if (!Number.isFinite(id) || id <= 0) return;
      if (inFlight.has(id) || pending.includes(id)) return;
      pending.push(id);
      try {
        const sql = await deps.getSql();
        await markCardStatus(sql, id, "queued");
      } catch (err) {
        logError("og: could not mark queued", err);
      }
      void drain();
    },

    /**
     * A job only lives in this process's memory, so a "queued"/"running" row
     * that nobody here owns is a leftover from a restart — reporting it as
     * finished keeps the admin panel from polling a job that will never end.
     */
    async status(id: number): Promise<CardStatusRow | null> {
      const sql = await deps.getSql();
      const row = await readCardStatus(sql, id);
      if (!row) return null;
      const owned = inFlight.has(id) || pending.includes(id);
      if (owned || (row.status !== "queued" && row.status !== "running")) return row;
      const age = row.updatedAt ? Date.now() - Date.parse(row.updatedAt) : Number.POSITIVE_INFINITY;
      if (age <= timeoutMs * 2) return row;
      const error = "งานถูกขัดจังหวะ (เซิร์ฟเวอร์รีสตาร์ท) — กดสร้างใหม่ได้";
      await markCardStatus(sql, id, "error", error);
      return { ...row, status: "error", error, updatedAt: new Date().toISOString() };
    },

    /**
     * Build cards for every published title that has none. Runs through the same
     * single queue, so it can be cancelled and resumed: a title that already owns
     * a card is skipped.
     */
    async startBackfill(actor: { id: string; label: string }): Promise<BackfillState> {
      if (backfill.running) return { ...backfill };
      const sql = await deps.getSql();
      const ids = await titlesMissingCard(sql);
      backfill.running = true;
      backfill.cancelled = false;
      backfill.total = ids.length;
      backfill.done = 0;
      backfill.failed = 0;
      backfill.skipped = 0;
      backfill.startedAt = new Date().toISOString();
      await deps.audit?.({
        actorId: actor.id,
        actorLabel: actor.label,
        action: "og.backfill.start",
        target: "catalog",
        detail: `${ids.length} เรื่อง`,
      });
      for (const id of ids) pending.push(id);
      void drain();
      return { ...backfill };
    },

    cancelBackfill(): BackfillState {
      if (backfill.running) backfill.cancelled = true;
      return { ...backfill };
    },

    backfillStatus(): BackfillState {
      return { ...backfill };
    },

    /** Test hook: resolves when the queue has nothing left to do. */
    async idle(): Promise<void> {
      while (draining || pending.length > 0) {
        await new Promise((resolve) => setTimeout(resolve, 5));
      }
    },
  };
}
