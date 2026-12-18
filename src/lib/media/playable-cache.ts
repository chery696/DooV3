/**
 * Short-lived memory cache for "this media key can play".
 *
 * A player sends many Range requests for one film, and each one would ask the
 * database whether a published episode points at the key. This cache answers
 * the repeat questions for a few seconds. Only a positive answer is stored, so
 * an episode published while a viewer is on the site plays at once.
 *
 * The module is pure: an injected clock and a size cap make it testable, and
 * nothing here touches the network.
 */

export type PlayableCache = {
  /** Cached answer, or `undefined` when the key is unknown. */
  get(key: string): boolean | undefined;
  /** Store a positive answer. A negative answer is never stored. */
  set(key: string, playable: boolean): void;
  /** Answer from the cache, or ask `lookup` and cache a positive result. */
  remember(key: string, lookup: () => Promise<boolean>): Promise<boolean>;
  size(): number;
  clear(): void;
};

export const DEFAULT_PLAYABLE_TTL_MS = 30_000;
export const MAX_PLAYABLE_TTL_MS = 10 * 60_000;

/** Read the cache lifetime from the environment. `0` turns the cache off. */
export function playableCacheTtlMs(env: Record<string, string | undefined> = process.env): number {
  const raw = (env.MEDIA_KEY_CACHE_MS ?? "").trim();
  if (!raw) return DEFAULT_PLAYABLE_TTL_MS;
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 0) return DEFAULT_PLAYABLE_TTL_MS;
  return Math.min(Math.floor(value), MAX_PLAYABLE_TTL_MS);
}

export function createPlayableCache(options?: {
  ttlMs?: number;
  maxEntries?: number;
  now?: () => number;
}): PlayableCache {
  const ttlMs = Math.max(0, Math.floor(options?.ttlMs ?? DEFAULT_PLAYABLE_TTL_MS));
  const maxEntries = Math.max(1, Math.floor(options?.maxEntries ?? 2000));
  const now = options?.now ?? Date.now;
  /** key -> time when the answer stops being valid */
  const store = new Map<string, number>();

  function dropOldest(): void {
    while (store.size > maxEntries) {
      const oldest = store.keys().next();
      if (oldest.done) return;
      store.delete(oldest.value);
    }
  }

  return {
    get(key) {
      const expires = store.get(key);
      if (expires === undefined) return undefined;
      if (expires > now()) return true;
      store.delete(key);
      return undefined;
    },
    set(key, playable) {
      if (ttlMs === 0 || !playable) return;
      store.delete(key);
      store.set(key, now() + ttlMs);
      dropOldest();
    },
    async remember(key, lookup) {
      if (ttlMs > 0 && this.get(key)) return true;
      const playable = await lookup();
      if (playable) this.set(key, true);
      return playable;
    },
    size() {
      return store.size;
    },
    clear() {
      store.clear();
    },
  };
}
