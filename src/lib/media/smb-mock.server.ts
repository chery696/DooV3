/**
 * Local-filesystem implementation of the SMB client interface (tests / dev QA).
 *
 * It implements the same methods the stream code calls (`readdir`, `stat`,
 * `createReadStream`, `disconnect`) but reads files from a local temp folder,
 * so tests can exercise the real HTTP Range/abort/subtitle pipeline without a
 * router HDD. Never enable this in production.
 */
import { createReadStream } from "node:fs";
import { readdir, stat } from "node:fs/promises";
import path from "node:path";
import type { Readable } from "node:stream";
import type { SmbClientLike } from "./smb.server.ts";

export type MockSmbHooks = {
  onOpen?: (nativePath: string) => void;
  onDestroy?: (nativePath: string) => void;
  onDisconnect?: () => void;
};

export type MockSmbClient = SmbClientLike & {
  hooks: Required<MockSmbHooks>;
  stats: { opened: number; destroyed: number; disconnected: number };
};

function relativeToNative(nativePath: string): string {
  return String(nativePath ?? "")
    .replace(/\\/g, "/")
    .replace(/^\/+/, "")
    .replace(/\/+$/, "");
}

function resolveInside(rootDir: string, nativePath: string): string {
  const root = path.resolve(rootDir);
  const rel = relativeToNative(nativePath);
  const target = path.resolve(root, rel);
  if (target !== root && !target.startsWith(root + path.sep)) {
    const error = new Error("STATUS_OBJECT_PATH_NOT_FOUND") as Error & { code?: string };
    error.code = "STATUS_OBJECT_PATH_NOT_FOUND";
    throw error;
  }
  return target;
}

export function createLocalSmbMockClient(rootDir: string, hooks: MockSmbHooks = {}): MockSmbClient {
  const stats = { opened: 0, destroyed: 0, disconnected: 0 };
  const client: MockSmbClient = {
    hooks: {
      onOpen: hooks.onOpen ?? (() => undefined),
      onDestroy: hooks.onDestroy ?? (() => undefined),
      onDisconnect: hooks.onDisconnect ?? (() => undefined),
    },
    stats,
    async readdir(nativePath: string) {
      const target = resolveInside(rootDir, nativePath);
      const dirents = await readdir(target, { withFileTypes: true });
      const out = [];
      for (const dirent of dirents) {
        try {
          const info = await stat(path.join(target, dirent.name));
          out.push({
            name: dirent.name,
            size: info.isDirectory() ? 0 : info.size,
            mtime: info.mtime,
            isDirectory: () => info.isDirectory(),
          });
        } catch {
          /* skip unreadable entry */
        }
      }
      return out;
    },
    async stat(nativePath: string) {
      const target = resolveInside(rootDir, nativePath);
      try {
        const info = await stat(target);
        return {
          size: info.isDirectory() ? 0 : info.size,
          mtime: info.mtime,
          isDirectory: () => info.isDirectory(),
        };
      } catch (error) {
        const e = new Error("STATUS_OBJECT_NAME_NOT_FOUND") as Error & { code?: string; cause?: unknown };
        e.code = "STATUS_OBJECT_NAME_NOT_FOUND";
        e.cause = error;
        throw e;
      }
    },
    async createReadStream(nativePath: string, options?: { start?: number; end?: number; autoClose?: boolean }): Promise<Readable> {
      const target = resolveInside(rootDir, nativePath);
      const start = Math.max(0, Math.floor(options?.start ?? 0));
      const end = options?.end !== undefined ? Math.max(0, Math.floor(options.end)) : undefined;
      const stream = createReadStream(target, {
        start,
        ...(end !== undefined ? { end } : {}),
        highWaterMark: 512 * 1024,
        autoClose: options?.autoClose !== false,
      });
      stats.opened += 1;
      client.hooks.onOpen(nativePath);
      const originalDestroy = stream.destroy.bind(stream);
      let counted = false;
      stream.destroy = ((error?: Error) => {
        if (!counted) {
          counted = true;
          stats.destroyed += 1;
          client.hooks.onDestroy(nativePath);
        }
        return originalDestroy(error);
      }) as typeof stream.destroy;
      return stream;
    },
    disconnect() {
      stats.disconnected += 1;
      client.hooks.onDisconnect();
    },
  };
  return client;
}
