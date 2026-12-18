/** SMB settings persisted in site_settings (non-secret) + encrypted password. */
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import type { Sql } from "../db";
import { MediaError } from "./errors.ts";
import { clampText, normalizeSmbPath } from "./smb-policy.ts";

export type SmbConfig = {
  host: string;
  share: string;
  port: number;
  domain: string;
  username: string;
  password: string;
  root: string;
  timeoutMs: number;
};

export type SmbPublicSettings = {
  configured: boolean;
  host: string;
  share: string;
  port: number;
  domain: string;
  username: string;
  root: string;
  hasPassword: boolean;
  passwordSource: "db" | "env" | "none";
  hostSource: "db" | "env" | "none";
  timeoutMs: number;
  envFallback: boolean;
};

const KEYS = {
  host: "smb_host",
  share: "smb_share",
  port: "smb_port",
  domain: "smb_domain",
  username: "smb_username",
  passwordEnc: "smb_password_enc",
  root: "smb_root",
} as const;

function envValue(env: Record<string, string | undefined>, key: string): string {
  return (env[key] ?? "").trim();
}

function encryptionKey(env: Record<string, string | undefined>): Buffer | null {
  const secret = (env.SMB_CONFIG_SECRET || env.STREAM_SIGNING_SECRET || env.BETTER_AUTH_SECRET || "").trim();
  if (!secret) return null;
  return createHash("sha256").update(`chemstream-smb-config:${secret}`).digest();
}

export function encryptSmbPassword(password: string, env: Record<string, string | undefined> = process.env): string {
  const key = encryptionKey(env);
  if (!key) {
    throw new MediaError(503, "smb-secret", "ยังไม่ได้ตั้ง STREAM_SIGNING_SECRET สำหรับเข้ารหัสรหัสผ่าน SMB");
  }
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(password, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1.${iv.toString("base64url")}.${tag.toString("base64url")}.${encrypted.toString("base64url")}`;
}

export function decryptSmbPassword(value: string, env: Record<string, string | undefined> = process.env): string {
  if (!value) return "";
  const parts = value.split(".");
  if (parts.length !== 4 || parts[0] !== "v1") return "";
  const key = encryptionKey(env);
  if (!key) return "";
  try {
    const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(parts[1], "base64url"));
    decipher.setAuthTag(Buffer.from(parts[2], "base64url"));
    return Buffer.concat([decipher.update(Buffer.from(parts[3], "base64url")), decipher.final()]).toString("utf8");
  } catch {
    return "";
  }
}

async function readSettingMap(sql: Sql): Promise<Record<string, string>> {
  const rows = await sql<{ key: string; value: string }>`
    select key, value from site_settings where key like 'smb_%'
  `;
  return Object.fromEntries(rows.map((r) => [r.key, r.value]));
}

function validHost(raw: string): boolean {
  if (!raw || raw.length > 253) return false;
  if (/[\s/\\@?#]/.test(raw) || raw.includes("smb://") || raw.includes("://")) return false;
  return /^[a-zA-Z0-9.\-:]+$/.test(raw);
}

function validShare(raw: string): boolean {
  return /^[a-zA-Z0-9 _.$-]{1,64}$/.test(raw) && !raw.includes("/") && !raw.includes("\\");
}

function parsePort(raw: unknown, fallback = 445): number {
  const n = Math.floor(Number(raw));
  return Number.isFinite(n) && n >= 1 && n <= 65535 ? n : fallback;
}

function timeoutMs(env: Record<string, string | undefined>): number {
  const raw = Number(envValue(env, "SMB_TIMEOUT_MS"));
  if (!Number.isFinite(raw) || raw <= 0) return 5000;
  return Math.min(Math.max(Math.floor(raw), 1000), 15000);
}

export async function resolveSmbConfig(
  sql: Sql,
  env: Record<string, string | undefined> = process.env,
): Promise<{ config: SmbConfig | null; settings: SmbPublicSettings }> {
  const map = await readSettingMap(sql);
  const hostDb = (map[KEYS.host] ?? "").trim();
  const hostEnv = envValue(env, "SMB_HOST");
  const host = hostDb || hostEnv;
  const hostSource: SmbPublicSettings["hostSource"] = hostDb ? "db" : hostEnv ? "env" : "none";

  const share = (map[KEYS.share] ?? "").trim() || envValue(env, "SMB_SHARE");
  const port = parsePort((map[KEYS.port] ?? "").trim() || envValue(env, "SMB_PORT"), 445);
  const domain = (map[KEYS.domain] ?? "").trim() || envValue(env, "SMB_DOMAIN");
  const username = (map[KEYS.username] ?? "").trim() || envValue(env, "SMB_USERNAME");
  const rawRoot = (map[KEYS.root] ?? "").trim() || envValue(env, "SMB_ROOT");
  const root = rawRoot ? normalizeSmbPath(rawRoot) : "";
  if (rawRoot && root === null) {
    // Invalid stored root: fail closed rather than silently escaping share root.
    return {
      config: null,
      settings: {
        configured: false, host, share, port, domain, username, root: "", hasPassword: false,
        passwordSource: "none", hostSource, timeoutMs: timeoutMs(env), envFallback: Boolean(hostEnv),
      },
    };
  }
  const dbPasswordEnc = (map[KEYS.passwordEnc] ?? "").trim();
  const dbPassword = dbPasswordEnc ? decryptSmbPassword(dbPasswordEnc, env) : "";
  const envPassword = envValue(env, "SMB_PASSWORD");
  const password = dbPassword || envPassword;
  const passwordSource: SmbPublicSettings["passwordSource"] = dbPassword ? "db" : envPassword ? "env" : "none";
  const configured = Boolean(host && share && validHost(host) && validShare(share));
  const settings: SmbPublicSettings = {
    configured,
    host,
    share,
    port,
    domain,
    username,
    root: root ?? "",
    hasPassword: Boolean(password),
    passwordSource,
    hostSource,
    timeoutMs: timeoutMs(env),
    envFallback: Boolean(hostEnv || envValue(env, "SMB_SHARE")),
  };
  if (!configured) return { config: null, settings };
  return {
    config: {
      host,
      share,
      port,
      domain,
      username,
      password,
      root: root ?? "",
      timeoutMs: timeoutMs(env),
    },
    settings,
  };
}

export type SmbSettingsInput = {
  host?: string;
  share?: string;
  port?: number;
  domain?: string;
  username?: string;
  root?: string;
  password?: string;
  clearPassword?: boolean;
};

/** Validate + persist admin edits. Password is encrypted; blank keeps existing. */
export async function saveSmbConfig(
  sql: Sql,
  input: SmbSettingsInput,
  env: Record<string, string | undefined> = process.env,
): Promise<SmbPublicSettings> {
  const host = clampText(input.host, 253).toLowerCase();
  const share = clampText(input.share, 64);
  const port = parsePort(input.port, 445);
  const domain = clampText(input.domain, 120);
  const username = clampText(input.username, 120);
  const rootRaw = String(input.root ?? "").trim();
  const root = rootRaw ? normalizeSmbPath(rootRaw) : "";
  if (root === null) throw new MediaError(400, "smb-root", "โฟลเดอร์เริ่มต้นบน HDD ไม่ถูกต้อง");
  if (host && !validHost(host)) throw new MediaError(400, "smb-host", "ที่อยู่เราเตอร์ (SMB_HOST) ไม่ถูกต้อง");
  if (share && !validShare(share)) throw new MediaError(400, "smb-share", "ชื่อแชร์ SMB ไม่ถูกต้อง");
  if (input.port !== undefined && !Number.isFinite(Number(input.port))) {
    throw new MediaError(400, "smb-port", "พอร์ต SMB ไม่ถูกต้อง");
  }
  await sql.transaction(async (tx) => {
    for (const [key, value] of [
      [KEYS.host, host],
      [KEYS.share, share],
      [KEYS.port, String(port)],
      [KEYS.domain, domain],
      [KEYS.username, username],
      [KEYS.root, root ?? ""],
    ] as const) {
      await tx`insert into site_settings (key, value) values (${key}, ${value})
        on conflict (key) do update set value = excluded.value`;
    }
    const newPassword = String(input.password ?? "");
    if (input.clearPassword) {
      await tx`delete from site_settings where key = ${KEYS.passwordEnc}`;
    } else if (newPassword) {
      if (newPassword.length > 256) throw new MediaError(400, "smb-password", "รหัสผ่าน SMB ยาวเกินกำหนด");
      const encrypted = encryptSmbPassword(newPassword, env);
      await tx`insert into site_settings (key, value) values (${KEYS.passwordEnc}, ${encrypted})
        on conflict (key) do update set value = excluded.value`;
    }
  });
  const { settings } = await resolveSmbConfig(sql, env);
  return settings;
}
