import path from "node:path";
import { getSql } from "@/lib/db";
import { writeAudit } from "@/lib/audit.server";
import { uploadLocalRoot } from "@/lib/media/hdd.server";
import { getSiteConfig } from "@/lib/seo/config";
import { logServerError } from "@/lib/resilience.server";
import { invalidateSeoCache } from "@/lib/seo/cache.server";
import { sanitizeOriginalTitle } from "./og-core.ts";
import { createOgQueue } from "./og-queue-core.ts";
import { readPosterSource, renderOgImage } from "./og-render.server.ts";
import { ogStorageConfigFromEnv } from "./og-s3.ts";
import { ogStoreFromEnv } from "./og-storage.server.ts";

export type { BackfillState, OgJobState } from "./og-queue-core.ts";
export type { BackfillRunRow } from "./og-store.server.ts";

const queue = createOgQueue({
  getSql,
  cardDir: async () => path.join(uploadLocalRoot(), "og"),
  // A self-hosted S3-compatible bucket takes over once OG_S3_* is complete.
  store: ogStorageConfigFromEnv(process.env).kind === "s3" ? ogStoreFromEnv() : undefined,
  readPoster: readPosterSource,
  render: ({ poster, title, originalTitle, year, siteName }) =>
    renderOgImage({ poster, title, originalTitle: sanitizeOriginalTitle(originalTitle), year, siteName }),
  siteName: () => getSiteConfig().siteName,
  audit: async (input) => writeAudit(await getSql(), input),
  onGenerated: () => invalidateSeoCache(),
  onError: (message, err) => logServerError(message, err),
});

export const enqueueOgImage = queue.enqueue;
export const ogStatusFor = queue.status;
export const startBackfill = queue.startBackfill;
export const cancelBackfill = queue.cancelBackfill;
export const backfillStatus = queue.backfillStatus;
export const lastBackfill = queue.lastBackfill;
