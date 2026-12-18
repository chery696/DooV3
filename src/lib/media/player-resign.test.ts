import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  PROACTIVE_BACKOFF_MS,
  ResignError,
  ResignScheduler,
  capturePlaybackSnapshot,
  planSubtitleSwap,
  shouldAttemptResignForMediaError,
  type SignedMediaBatch,
} from "./player-resign.ts";

class FakeClock {
  now: number;
  private nextId = 1;
  private timers = new Map<number, { at: number; fn: () => void }>();
  constructor(start = 1_700_000_000_000) {
    this.now = start;
  }
  setTimeout = (fn: () => void, ms: number): unknown => {
    const id = this.nextId++;
    this.timers.set(id, { at: this.now + ms, fn });
    return id;
  };
  clearTimeout = (id: unknown): void => {
    this.timers.delete(Number(id));
  };
  get pending(): number {
    return this.timers.size;
  }
  advance(ms: number): void {
    const target = this.now + ms;
    for (;;) {
      let next: { id: number; at: number } | null = null;
      for (const [id, timer] of this.timers) {
        if (timer.at <= target && (!next || timer.at < next.at)) next = { id, at: timer.at };
      }
      if (!next) break;
      const timer = this.timers.get(next.id);
      this.timers.delete(next.id);
      this.now = next.at;
      timer?.fn();
    }
    this.now = target;
  }
}

async function flush(): Promise<void> {
  await Promise.resolve();
  await new Promise((resolve) => setImmediate(resolve));
  await new Promise((resolve) => setImmediate(resolve));
}

function batch(url: string, expiresAtMs: number, ttlSeconds: number, subUrl = ""): SignedMediaBatch {
  return {
    url,
    expiresAt: new Date(expiresAtMs).toISOString(),
    ttlSeconds,
    subtitles: subUrl ? [{ mediaSourceId: 9, url: subUrl, expiresAt: new Date(expiresAtMs).toISOString() }] : [],
  };
}

describe("player re-sign helpers", () => {
  it("captures currentTime and wasPlaying before a URL swap", () => {
    assert.deepEqual(capturePlaybackSnapshot({ currentTime: 42.5, paused: false, ended: false }), {
      currentTime: 42.5,
      wasPlaying: true,
    });
    assert.deepEqual(capturePlaybackSnapshot({ currentTime: 12, paused: true }), {
      currentTime: 12,
      wasPlaying: false,
    });
    assert.deepEqual(capturePlaybackSnapshot({ currentTime: Number.NaN, paused: false, ended: true }), {
      currentTime: 0,
      wasPlaying: false,
    });
  });

  it("swaps subtitle URLs and restores showing/hidden/disabled modes by track id", () => {
    const oldTracks = [
      { label: "ไทย", lang: "th", url: "/api/media/subtitle?p=old1", mediaSourceId: 1 },
      { label: "English", lang: "en", url: "/api/media/subtitle?p=old2", mediaSourceId: 2 },
      { label: "Legacy", lang: "en", url: "https://cdn.example/sub.vtt" },
    ];
    const oldModes = ["showing", "hidden", "disabled"] as const;
    const result = planSubtitleSwap([...oldTracks], [...oldModes], [
      { mediaSourceId: 1, url: "/api/media/subtitle?p=new1", expiresAt: "2030-01-01T00:00:00Z" },
      { mediaSourceId: 2, url: "/api/media/subtitle?p=new2", expiresAt: "2030-01-01T00:00:00Z" },
    ]);
    assert.equal(result.changed, true);
    assert.equal(result.tracks[0].url, "/api/media/subtitle?p=new1");
    assert.equal(result.tracks[1].url, "/api/media/subtitle?p=new2");
    assert.equal(result.tracks[2].url, "https://cdn.example/sub.vtt");
    assert.deepEqual(result.modes, ["showing", "hidden", "disabled"]);
    // Same URLs -> no swap needed.
    const same = planSubtitleSwap(result.tracks, result.modes, [
      { mediaSourceId: 1, url: "/api/media/subtitle?p=new1", expiresAt: "2030-01-01T00:00:00Z" },
      { mediaSourceId: 2, url: "/api/media/subtitle?p=new2", expiresAt: "2030-01-01T00:00:00Z" },
    ]);
    assert.equal(same.changed, false);
    assert.deepEqual(same.modes, ["showing", "hidden", "disabled"]);
  });

  it("only treats network / src-not-supported errors after playback as re-sign candidates", () => {
    assert.equal(shouldAttemptResignForMediaError(2, true), true);
    assert.equal(shouldAttemptResignForMediaError(4, true), true);
    assert.equal(shouldAttemptResignForMediaError(2, false), false);
    assert.equal(shouldAttemptResignForMediaError(4, false), false);
    assert.equal(shouldAttemptResignForMediaError(3, true), false);
    assert.equal(shouldAttemptResignForMediaError(undefined, true), false);
  });
});

describe("ResignScheduler — proactive layer", () => {
  it("retries failed proactive refresh with 5s, 15s, 30s backoff (3 retries) then stops", async () => {
    assert.deepEqual([...PROACTIVE_BACKOFF_MS], [5000, 15000, 30000]);
    const clock = new FakeClock();
    let calls = 0;
    const scheduler = new ResignScheduler({
      videoId: 1,
      subtitleIds: [],
      initial: batch("/api/media/stream?p=a&sig=a", clock.now + 10_000, 60),
      sign: async () => {
        calls += 1;
        throw new ResignError("network");
      },
      onSigned: () => undefined,
      now: () => clock.now,
      setTimer: clock.setTimeout,
      clearTimer: clock.clearTimeout,
      minLeadMs: 1000,
    });
    scheduler.start();
    // delay = 10s - max(1s lead, 6s = 10% of 60s) = 4s
    clock.advance(3_999);
    await flush();
    assert.equal(calls, 0);
    clock.advance(1);
    await flush();
    assert.equal(calls, 1);
    clock.advance(4_999);
    await flush();
    assert.equal(calls, 1);
    clock.advance(1);
    await flush();
    assert.equal(calls, 2);
    clock.advance(14_999);
    await flush();
    assert.equal(calls, 2);
    clock.advance(1);
    await flush();
    assert.equal(calls, 3);
    clock.advance(29_999);
    await flush();
    assert.equal(calls, 3);
    clock.advance(1);
    await flush();
    assert.equal(calls, 4);
    // Retries exhausted: no more proactive timers; reactive layer still covers expiry.
    assert.equal(clock.pending, 0);
    clock.advance(10_000_000);
    await flush();
    assert.equal(calls, 4);
    scheduler.dispose();
  });

  it("proactively refreshes before expiry and keeps the old URL until it expires", async () => {
    const clock = new FakeClock();
    const initial = batch("/api/media/stream?p=old&sig=old", clock.now + 100_000, 100, "/api/media/subtitle?p=olds&sig=olds");
    const next = batch("/api/media/stream?p=new&sig=new", clock.now + 100_000 + 100_000, 100, "/api/media/subtitle?p=news&sig=news");
    let signed: SignedMediaBatch | null = null;
    const scheduler = new ResignScheduler({
      videoId: 1,
      subtitleIds: [9],
      initial,
      sign: async () => next,
      onSigned: (b) => {
        signed = b;
      },
      now: () => clock.now,
      setTimer: clock.setTimeout,
      clearTimer: clock.clearTimeout,
      minLeadMs: 1000,
    });
    scheduler.start();
    // lead = max(1s, 10s) = 10s, delay = 100s - 10s = 90s
    clock.advance(89_999);
    await flush();
    assert.equal(signed, null);
    clock.advance(1);
    await flush();
    assert.deepEqual(signed, next);
    // Old URL is retained for in-flight requests until its expiry.
    assert.deepEqual(
      scheduler.retiredUrls.map((entry) => entry.url),
      ["/api/media/stream?p=old&sig=old"],
    );
    clock.advance(9_000); // still before old expiry (100s from start)
    assert.equal(scheduler.retiredUrls.length, 1);
    clock.advance(1_000); // now == old expiry
    await flush();
    assert.equal(scheduler.retiredUrls.length, 0);
    scheduler.dispose();
  });
});

describe("ResignScheduler — reactive layer", () => {
  it("re-signs once after MEDIA_ERR_NETWORK only when playback had worked, and restores position", async () => {
    const clock = new FakeClock();
    const initial = batch("/api/media/stream?p=old&sig=old", clock.now + 3_600_000, 3600);
    const fresh = batch("/api/media/stream?p=fresh&sig=fresh", clock.now + 3_600_000, 3600);
    let calls = 0;
    let signed: SignedMediaBatch | null = null;
    const scheduler = new ResignScheduler({
      videoId: 4,
      subtitleIds: [],
      initial,
      sign: async () => {
        calls += 1;
        return fresh;
      },
      onSigned: (b) => {
        signed = b;
      },
      now: () => clock.now,
      setTimer: clock.setTimeout,
      clearTimer: clock.clearTimeout,
    });
    scheduler.start();
    scheduler.onMediaError(2, false);
    await flush();
    assert.equal(calls, 0); // never played before -> do not re-sign
    scheduler.onMediaError(2, true);
    await flush();
    assert.equal(calls, 1);
    assert.deepEqual(signed, fresh);
    // Before swap the player stores currentTime/wasPlaying and restores them.
    const snapshot = capturePlaybackSnapshot({ currentTime: 123.4, paused: false });
    assert.equal(snapshot.currentTime, 123.4);
    assert.equal(snapshot.wasPlaying, true);
    scheduler.onHttpExpired();
    await flush();
    assert.equal(calls, 2); // 401/expired also triggers a fresh sign
    scheduler.dispose();
  });

  it("stops immediately on 403 forbidden and never loops", async () => {
    const clock = new FakeClock();
    let calls = 0;
    const scheduler = new ResignScheduler({
      videoId: 4,
      subtitleIds: [],
      initial: batch("/api/media/stream?p=old&sig=old", clock.now + 1000, 60),
      sign: async () => {
        calls += 1;
        throw new ResignError("forbidden", "forbidden", 403);
      },
      onSigned: () => undefined,
      now: () => clock.now,
      setTimer: clock.setTimeout,
      clearTimer: clock.clearTimeout,
    });
    scheduler.start();
    // A 403 from the stream itself stops without even asking to re-sign.
    scheduler.onHttpStatus(403);
    assert.equal(calls, 0);
    // If a re-sign request gets 403, stop immediately and never loop.
    scheduler.dispose();

    const clock2 = new FakeClock();
    let calls2 = 0;
    let fatal2: string | null = null;
    const scheduler2 = new ResignScheduler({
      videoId: 4,
      subtitleIds: [],
      initial: batch("/api/media/stream?p=old&sig=old", clock2.now + 1000, 60),
      sign: async () => {
        calls2 += 1;
        throw new ResignError("forbidden", "forbidden", 403);
      },
      onSigned: () => undefined,
      onFatal: (kind) => {
        fatal2 = kind;
      },
      now: () => clock2.now,
      setTimer: clock2.setTimeout,
      clearTimer: clock2.clearTimeout,
    });
    scheduler2.start();
    scheduler2.onHttpExpired();
    await flush();
    assert.equal(calls2, 1);
    assert.equal(fatal2, "forbidden");
    scheduler2.onHttpExpired();
    scheduler2.onMediaError(2, true);
    scheduler2.ensureFreshForAction();
    scheduler2.onVisibility(true);
    scheduler2.onVisibility(false);
    clock2.advance(1_000_000);
    await flush();
    assert.equal(calls2, 1);
    assert.equal(fatal2, "forbidden");
    scheduler2.dispose();
    void clock;
  });

  it("allows max 2 reactive attempts, then shows retryable error and can retry manually", async () => {
    const clock = new FakeClock();
    let calls = 0;
    let fail = true;
    let fatal: string | null = null;
    const scheduler = new ResignScheduler({
      videoId: 4,
      subtitleIds: [],
      initial: batch("/api/media/stream?p=old&sig=old", clock.now + 1000, 60),
      sign: async () => {
        calls += 1;
        if (fail) throw new ResignError("network");
        return batch("/api/media/stream?p=ok&sig=ok", clock.now + 3_600_000, 3600);
      },
      onSigned: () => undefined,
      onFatal: (kind) => {
        fatal = kind;
      },
      now: () => clock.now,
      setTimer: clock.setTimeout,
      clearTimer: clock.clearTimeout,
    });
    scheduler.start();
    scheduler.onMediaError(2, true);
    await flush();
    assert.equal(calls, 1);
    assert.equal(fatal, null);
    // Second reactive attempt waits for the first backoff timer (5s).
    clock.advance(5000);
    await flush();
    assert.equal(calls, 2);
    assert.equal(fatal, "retry");
    clock.advance(100_000);
    await flush();
    assert.equal(calls, 2);
    // Manual retry resets counters and tries again.
    fail = false;
    scheduler.retryManual();
    await flush();
    assert.equal(calls, 3);
    assert.equal(fatal, "retry");
    scheduler.dispose();
  });

  it("clears proactive timer while hidden and enters reactive path on visible after expiry", async () => {
    const clock = new FakeClock();
    let calls = 0;
    let signed: SignedMediaBatch | null = null;
    const initial = batch("/api/media/stream?p=old&sig=old", clock.now + 600_000, 600);
    const fresh = batch("/api/media/stream?p=fresh&sig=fresh", clock.now + 900_000, 600);
    const scheduler = new ResignScheduler({
      videoId: 4,
      subtitleIds: [],
      initial,
      sign: async () => {
        calls += 1;
        return batch("/api/media/stream?p=fresh&sig=fresh", clock.now + 900_000, 600);
      },
      onSigned: (b) => {
        signed = b;
      },
      now: () => clock.now,
      setTimer: clock.setTimeout,
      clearTimer: clock.clearTimeout,
    });
    scheduler.start();
    assert.equal(clock.pending, 1);
    scheduler.onVisibility(true);
    assert.equal(clock.pending, 0);
    clock.advance(700_000); // past expiry while tab hidden
    await flush();
    assert.equal(calls, 0);
    scheduler.onVisibility(false);
    await flush();
    assert.equal(calls, 1);
    assert.equal((signed as SignedMediaBatch | null)?.url, fresh.url);
    assert.equal(clock.pending, 1); // new proactive timer for the fresh URL
    scheduler.dispose();
  });

  it("dispose clears timers and prevents any request after unmount", async () => {
    const clock = new FakeClock();
    let calls = 0;
    const scheduler = new ResignScheduler({
      videoId: 4,
      subtitleIds: [],
      initial: batch("/api/media/stream?p=old&sig=old", clock.now + 10_000, 60),
      sign: async () => {
        calls += 1;
        return batch("/api/media/stream?p=x&sig=x", clock.now + 1000, 60);
      },
      onSigned: () => undefined,
      now: () => clock.now,
      setTimer: clock.setTimeout,
      clearTimer: clock.clearTimeout,
      minLeadMs: 1000,
    });
    scheduler.start();
    scheduler.dispose();
    scheduler.onHttpExpired();
    scheduler.onMediaError(2, true);
    clock.advance(10_000_000);
    await flush();
    assert.equal(calls, 0);
    assert.equal(clock.pending, 0);
  });
});
