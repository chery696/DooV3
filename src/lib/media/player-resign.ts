/**
 * Player two-layer auto re-sign logic (pure, shared with unit tests).
 *
 * - Proactive refresh runs before the signed URL expires (10% TTL, at least
 *   5 minutes), with 5s -> 15s -> 30s retry backoff.
 * - Reactive re-sign is the safety net when a 401/expired or a media network
 *   error happens after playback had worked, or after the tab wakes up past
 *   expiry. 403/forbidden stops immediately; max 2 reactive attempts.
 * - Old signed URLs stay in `retired` until they actually expire so in-flight
 *   requests keep working during the URL swap.
 */
export type SignedSubtitle = { mediaSourceId: number; url: string; expiresAt: string };
export type SignedMediaBatch = {
  url: string;
  expiresAt: string;
  ttlSeconds: number;
  subtitles: SignedSubtitle[];
};

export type ResignErrorKind = "forbidden" | "expired" | "network" | "unknown";

export class ResignError extends Error {
  readonly kind: ResignErrorKind;
  readonly status?: number;
  constructor(kind: ResignErrorKind, message: string = kind, status?: number) {
    super(message);
    this.name = "ResignError";
    this.kind = kind;
    this.status = status;
  }
}

export const PROACTIVE_BACKOFF_MS = [5000, 15000, 30000] as const;
export const DEFAULT_MIN_LEAD_MS = 5 * 60 * 1000;
export const MAX_REACTIVE_ATTEMPTS = 2;

/** Refresh lead time: ~10% of TTL, at least 5 minutes (or an override). */
export function refreshLeadMs(ttlMs: number, minLeadMs = DEFAULT_MIN_LEAD_MS): number {
  return Math.max(minLeadMs, Math.max(0, ttlMs) * 0.1);
}

/** Milliseconds until the proactive refresh should fire (0 = ASAP). */
export function computeRefreshDelayMs(
  expiresAtMs: number,
  ttlMs: number,
  nowMs: number,
  minLeadMs = DEFAULT_MIN_LEAD_MS,
): number {
  return Math.max(0, expiresAtMs - nowMs - refreshLeadMs(ttlMs, minLeadMs));
}

/** Media error codes 2 (NETWORK) and 4 (SRC_NOT_SUPPORTED) can be an expired URL. */
export function shouldAttemptResignForMediaError(code: number | undefined, hasPlayed: boolean): boolean {
  if (!hasPlayed) return false;
  return code === 2 || code === 4;
}

export type PlaybackSnapshot = { currentTime: number; wasPlaying: boolean };

/** Capture what must survive a URL swap (position + play state). */
export function capturePlaybackSnapshot(video: {
  currentTime: number;
  paused: boolean;
  ended?: boolean;
}): PlaybackSnapshot {
  const t = Number.isFinite(video.currentTime) && video.currentTime > 0 ? video.currentTime : 0;
  return { currentTime: t, wasPlaying: !video.paused && !video.ended };
}

export type TrackMode = "showing" | "hidden" | "disabled";
export type PlaylistTrack = { label: string; lang: string; url: string; mediaSourceId?: number; default?: boolean };

/**
 * Plan the subtitle `<track>` swap after a batch sign / re-sign.
 * Tracks with a mediaSourceId get the freshly signed URL; legacy URL tracks
 * stay unchanged. The old element must be removed and a new `<track>` inserted
 * by the renderer (keyed by URL), then modes are restored by mediaSourceId.
 */
export function planSubtitleSwap(
  oldTracks: PlaylistTrack[],
  oldModes: TrackMode[],
  signedSubtitles: SignedSubtitle[],
): { tracks: PlaylistTrack[]; modes: TrackMode[]; changed: boolean } {
  const byId = new Map<number, string>();
  for (const sub of signedSubtitles) byId.set(sub.mediaSourceId, sub.url);
  let changed = false;
  const tracks = oldTracks.map((track) => {
    if (!track.mediaSourceId) return track;
    const nextUrl = byId.get(track.mediaSourceId);
    if (!nextUrl || nextUrl === track.url) return track;
    changed = true;
    return { ...track, url: nextUrl };
  });
  const modes = oldTracks.map((_track, index) => oldModes[index] ?? "disabled");
  // Restore mode by stable mediaSourceId where possible so track order changes
  // cannot lose the user's CC selection.
  const modeById = new Map<number, TrackMode>();
  oldTracks.forEach((track, index) => {
    if (track.mediaSourceId) modeById.set(track.mediaSourceId, modes[index] ?? "disabled");
  });
  return { tracks, modes, changed };
}

export type SchedulerStatus = "idle" | "refreshing" | "resigning" | "fatal";

export type ResignSchedulerOptions = {
  videoId: number;
  subtitleIds: number[];
  initial: SignedMediaBatch;
  sign: (input: { videoId: number; subtitleIds: number[] }) => Promise<SignedMediaBatch>;
  onSigned: (batch: SignedMediaBatch) => void;
  onStatus?: (status: SchedulerStatus) => void;
  onFatal?: (kind: "forbidden" | "retry") => void;
  now?: () => number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (id: unknown) => void;
  backoffMs?: readonly number[];
  maxReactiveAttempts?: number;
  minLeadMs?: number;
};

type TimerKind = "proactive" | "proactive-retry" | "reactive-retry";

/**
 * Two-layer signed URL scheduler. Call `start()` once; `dispose()` clears all
 * timers (component unmount / episode switch).
 */
export class ResignScheduler {
  private readonly opts: ResignSchedulerOptions;
  private readonly now: () => number;
  private readonly setT: (fn: () => void, ms: number) => unknown;
  private readonly clearT: (id: unknown) => void;
  private readonly backoff: readonly number[];
  private readonly maxReactive: number;
  private readonly minLeadMs: number;

  private timer: unknown = null;
  private timerKind: TimerKind | null = null;
  private disposed = false;
  private hidden = false;
  private fatal = false;
  private refreshing = false;
  private proactiveFailures = 0;
  private reactiveAttempts = 0;
  private current: SignedMediaBatch;
  private expiresAtMs: number;
  private ttlMs: number;
  private retired: { url: string; expiresAt: string; expiresAtMs: number }[] = [];

  constructor(options: ResignSchedulerOptions) {
    this.opts = options;
    this.now = options.now ?? (() => Date.now());
    this.setT = options.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
    this.clearT = options.clearTimer ?? ((id) => clearTimeout(id as ReturnType<typeof setTimeout>));
    this.backoff = options.backoffMs ?? PROACTIVE_BACKOFF_MS;
    this.maxReactive = options.maxReactiveAttempts ?? MAX_REACTIVE_ATTEMPTS;
    this.minLeadMs = options.minLeadMs ?? DEFAULT_MIN_LEAD_MS;
    this.current = options.initial;
    this.expiresAtMs = this.parseExpiry(options.initial.expiresAt);
    this.ttlMs = Math.max(0, options.initial.ttlSeconds * 1000);
  }

  private parseExpiry(value: string): number {
    const ms = Date.parse(value);
    return Number.isFinite(ms) ? ms : this.now();
  }

  get expiresAt(): number {
    return this.expiresAtMs;
  }

  get retiredUrls(): { url: string; expiresAt: string }[] {
    const now = this.now();
    this.retired = this.retired.filter((entry) => entry.expiresAtMs > now);
    return this.retired.map(({ url, expiresAt }) => ({ url, expiresAt }));
  }

  get isDisposed(): boolean {
    return this.disposed;
  }

  /** Schedule the first proactive refresh (tab is visible). */
  start(): void {
    if (this.disposed) return;
    this.opts.onStatus?.("idle");
    this.scheduleProactive();
  }

  dispose(): void {
    this.disposed = true;
    this.clearTimer();
  }

  private clearTimer(): void {
    if (this.timer !== null) {
      this.clearT(this.timer);
      this.timer = null;
    }
    this.timerKind = null;
  }

  private setTimer(kind: TimerKind, ms: number): void {
    this.clearTimer();
    if (this.disposed || this.hidden) return;
    this.timerKind = kind;
    this.timer = this.setT(() => {
      this.timer = null;
      const currentKind = this.timerKind;
      this.timerKind = null;
      if (this.disposed || this.hidden) return;
      if (currentKind === "reactive-retry") void this.runReactive();
      else void this.runProactive();
    }, Math.max(0, ms));
  }

  private scheduleProactive(): void {
    if (this.disposed || this.hidden || this.fatal) return;
    const delay = computeRefreshDelayMs(this.expiresAtMs, this.ttlMs, this.now(), this.minLeadMs);
    this.setTimer("proactive", delay);
  }

  private applyBatch(batch: SignedMediaBatch): void {
    const now = this.now();
    if (this.current.url && this.current.url !== batch.url) {
      this.retired.push({
        url: this.current.url,
        expiresAt: this.current.expiresAt,
        expiresAtMs: this.expiresAtMs,
      });
    }
    this.retired = this.retired.filter((entry) => entry.expiresAtMs > now && entry.url !== batch.url);
    this.current = batch;
    this.expiresAtMs = this.parseExpiry(batch.expiresAt);
    this.ttlMs = Math.max(0, batch.ttlSeconds * 1000);
  }

  private async runProactive(): Promise<void> {
    if (this.disposed || this.hidden || this.fatal || this.refreshing) return;
    this.refreshing = true;
    this.opts.onStatus?.("refreshing");
    try {
      const batch = await this.opts.sign({ videoId: this.opts.videoId, subtitleIds: this.opts.subtitleIds });
      if (this.disposed) return;
      this.applyBatch(batch);
      this.proactiveFailures = 0;
      this.reactiveAttempts = 0;
      this.roundTripSuccess(batch);
    } catch (error) {
      if (this.disposed) return;
      this.refreshing = false;
      if (error instanceof ResignError && error.kind === "forbidden") {
        this.failForbidden();
        return;
      }
      this.proactiveFailures += 1;
      if (this.proactiveFailures <= this.backoff.length) {
        this.opts.onStatus?.("idle");
        this.setTimer("proactive-retry", this.backoff[this.proactiveFailures - 1] ?? 5000);
      } else {
        // Proactive gives up after 3 retries; reactive layer still covers expiry.
        this.opts.onStatus?.("idle");
      }
      return;
    } finally {
      this.refreshing = false;
    }
  }

  private roundTripSuccess(batch: SignedMediaBatch): void {
    this.fatal = false;
    this.opts.onSigned(batch);
    this.scheduleProactive();
    this.opts.onStatus?.("idle");
  }

  private async runReactive(): Promise<void> {
    if (this.disposed || this.hidden || this.fatal || this.refreshing) return;
    if (this.reactiveAttempts >= this.maxReactive) {
      this.failRetry();
      return;
    }
    this.reactiveAttempts += 1;
    this.refreshing = true;
    this.opts.onStatus?.("resigning");
    try {
      const batch = await this.opts.sign({ videoId: this.opts.videoId, subtitleIds: this.opts.subtitleIds });
      if (this.disposed) return;
      this.applyBatch(batch);
      this.proactiveFailures = 0;
      this.reactiveAttempts = 0;
      this.roundTripSuccess(batch);
    } catch (error) {
      if (this.disposed) return;
      this.refreshing = false;
      if (error instanceof ResignError && error.kind === "forbidden") {
        this.failForbidden();
        return;
      }
      if (this.reactiveAttempts >= this.maxReactive) {
        this.failRetry();
        return;
      }
      this.opts.onStatus?.("resigning");
      this.setTimer("reactive-retry", this.backoff[Math.min(this.reactiveAttempts - 1, this.backoff.length - 1)] ?? 5000);
      return;
    } finally {
      this.refreshing = false;
    }
  }

  private triggerReactive(): void {
    if (this.disposed || this.hidden || this.fatal) return;
    if (this.refreshing) return;
    this.clearTimer();
    void this.runReactive();
  }

  private triggerProactiveNow(): void {
    if (this.disposed || this.hidden || this.fatal || this.refreshing) return;
    this.clearTimer();
    this.proactiveFailures = 0;
    void this.runProactive();
  }

  private failForbidden(): void {
    this.fatal = true;
    this.clearTimer();
    this.opts.onStatus?.("fatal");
    this.opts.onFatal?.("forbidden");
  }

  private failRetry(): void {
    this.fatal = true;
    this.clearTimer();
    this.opts.onStatus?.("fatal");
    this.opts.onFatal?.("retry");
  }

  /** Stream endpoint returned 401 / body {"error":"expired"}. */
  onHttpExpired(): void {
    this.triggerReactive();
  }

  /** Any endpoint returned 403/forbidden: stop, never loop. */
  onForbidden(): void {
    if (this.disposed || this.fatal) return;
    this.failForbidden();
  }

  /** Map an HTTP status (for HLS.js network responses). */
  onHttpStatus(status: number | undefined): void {
    if (status === 401) this.onHttpExpired();
    else if (status === 403) this.onForbidden();
  }

  /**
   * Native media error fallback. Only network / unsupported errors after the
   * video has played successfully trigger a re-sign attempt.
   */
  onMediaError(code: number | undefined, hasPlayed: boolean): void {
    if (code === 1) return;
    if (shouldAttemptResignForMediaError(code, hasPlayed)) this.triggerReactive();
  }

  /** Called on seek / play / resume while holding an old URL. */
  ensureFreshForAction(): void {
    if (this.disposed || this.hidden || this.fatal) return;
    const now = this.now();
    if (now >= this.expiresAtMs) {
      this.triggerReactive();
      return;
    }
    if (computeRefreshDelayMs(this.expiresAtMs, this.ttlMs, now, this.minLeadMs) <= 0) {
      this.triggerProactiveNow();
    }
  }

  /** Tab hidden pauses timers; visible checks expiry immediately. */
  onVisibility(hidden: boolean): void {
    if (this.disposed) return;
    if (hidden) {
      this.hidden = true;
      this.clearTimer();
      return;
    }
    this.hidden = false;
    if (this.fatal) return;
    const now = this.now();
    if (now >= this.expiresAtMs) {
      this.triggerReactive();
      return;
    }
    if (this.refreshing) return;
    if (computeRefreshDelayMs(this.expiresAtMs, this.ttlMs, now, this.minLeadMs) <= 0) {
      this.triggerProactiveNow();
    } else {
      this.scheduleProactive();
    }
  }

  /** User pressed "ลองอีกครั้ง" on the error screen. */
  retryManual(): void {
    if (this.disposed) return;
    this.fatal = false;
    this.reactiveAttempts = 0;
    this.proactiveFailures = 0;
    this.clearTimer();
    if (this.now() >= this.expiresAtMs) {
      this.triggerReactive();
    } else {
      this.triggerProactiveNow();
    }
  }
}
