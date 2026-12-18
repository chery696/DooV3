/**
 * Pure rate-limit primitives shared by server code and tests.
 * No TanStack/DB imports here, so unit tests can run them directly.
 */

export class RateLimitError extends Error {
  readonly status = 429;
  readonly code = "rate_limited";
  readonly retryAfterSeconds: number;
  constructor(retryAfterSeconds: number) {
    const wait = Math.max(1, Math.ceil(retryAfterSeconds));
    super(`ทำรายการบ่อยเกินไป กรุณารอ ${wait} วินาทีแล้วลองใหม่`);
    this.name = "RateLimitError";
    this.retryAfterSeconds = wait;
  }
}

/** Headers that accompany every 429 reply. */
export function rateLimitHeaders(error: RateLimitError): Headers {
  const headers = new Headers();
  headers.set("retry-after", String(error.retryAfterSeconds));
  headers.set("cache-control", "no-store");
  headers.set("x-content-type-options", "nosniff");
  return headers;
}

export type MemoryLimitResult = {
  allowed: boolean;
  hits: number;
  retryAfterSeconds: number;
};

type Slot = { hits: number; resetAt: number };

/**
 * Bounded in-memory fixed-window limiter. Oldest keys are evicted when the
 * map grows past `maxKeys`, so a flood of unique keys cannot exhaust memory.
 */
export class BoundedMemoryRateLimiter {
  private readonly slots = new Map<string, Slot>();
  private readonly maxKeys: number;

  constructor(maxKeys = 25_000) {
    this.maxKeys = Math.max(1, Math.floor(maxKeys));
  }

  get size(): number {
    return this.slots.size;
  }

  clear(): void {
    this.slots.clear();
  }

  consume(
    key: string,
    limit: number,
    windowSeconds: number,
    now = Date.now(),
  ): MemoryLimitResult {
    const safeLimit = Math.max(1, Math.floor(limit));
    const windowMs = Math.max(1, Math.floor(windowSeconds)) * 1000;
    const bucket = Math.floor(now / windowMs) * windowMs;
    const slotKey = `${key}:${bucket}`;
    let slot = this.slots.get(slotKey);
    if (!slot || slot.resetAt <= now) {
      slot = { hits: 0, resetAt: bucket + windowMs };
      this.slots.set(slotKey, slot);
    }
    slot.hits += 1;
    if (this.slots.size > this.maxKeys) this.sweep(now);
    return {
      allowed: slot.hits <= safeLimit,
      hits: slot.hits,
      retryAfterSeconds: Math.max(1, Math.ceil((slot.resetAt - now) / 1000)),
    };
  }

  private sweep(now: number): void {
    for (const [key, slot] of this.slots) {
      if (slot.resetAt <= now) this.slots.delete(key);
    }
    while (this.slots.size > this.maxKeys) {
      const oldest = this.slots.keys().next();
      if (oldest.done) break;
      this.slots.delete(oldest.value);
    }
  }
}

/** Per-key concurrency slots (e.g. active video streams per IP). */
export class ConcurrencyLimiter {
  private readonly active = new Map<string, number>();

  get size(): number {
    return this.active.size;
  }

  /** Returns null when the caller already holds `max` slots for this key. */
  acquire(key: string, max: number): (() => void) | null {
    const current = this.active.get(key) ?? 0;
    if (current >= Math.max(1, Math.floor(max))) return null;
    this.active.set(key, current + 1);
    let released = false;
    return () => {
      if (released) return;
      released = true;
      const next = (this.active.get(key) ?? 1) - 1;
      if (next <= 0) this.active.delete(key);
      else this.active.set(key, next);
    };
  }
}
