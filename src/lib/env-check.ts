/**
 * Startup environment audit (pure — testable without a server).
 *
 * Returns issues instead of throwing so callers decide: the DB layer hard-fails
 * on a missing DATABASE_URL in a deployed environment, while the admin board
 * shows the softer problems (partial storage config, missing bootstrap admin).
 */
// `.ts` extension: `node --experimental-strip-types` runs this file in tests and
// resolves the policy module directly.
import { DEFAULT_ADMIN_PASSWORD, isDeployedEnv, MIN_PRODUCTION_PASSWORD } from "./auth/admin-seed-policy.ts";

export type EnvLevel = "error" | "warn";
export type EnvIssue = { level: EnvLevel; key: string; message: string };

export function checkEnv(env: Record<string, string | undefined>): EnvIssue[] {
  const get = (k: string) => env[k]?.trim() ?? "";
  const issues: EnvIssue[] = [];
  const deployed = get("VERCEL") === "1" || get("NODE_ENV") === "production";

  if (deployed && !get("DATABASE_URL")) {
    issues.push({
      level: "error",
      key: "DATABASE_URL",
      message: "สภาพแวดล้อม production ต้องมี DATABASE_URL — ระบบจะไม่ยอมใช้ฐานข้อมูลชั่วคราว",
    });
  }

  if (get("CHEM_REQUIRE_DB") === "1" && !get("DATABASE_URL")) {
    issues.push({
      level: "error",
      key: "DATABASE_URL",
      message: "ตั้ง CHEM_REQUIRE_DB=1 แล้วแต่ยังไม่มี DATABASE_URL",
    });
  }

  const secret = get("BETTER_AUTH_SECRET");
  if (secret && secret.length < 32) {
    issues.push({
      level: "warn",
      key: "BETTER_AUTH_SECRET",
      message: "BETTER_AUTH_SECRET สั้นกว่า 32 ตัวอักษร — สุ่มใหม่ให้ยาวอย่างน้อย 32",
    });
  }
  if (deployed && !secret) {
    issues.push({
      level: "warn",
      key: "BETTER_AUTH_SECRET",
      message: "ยังไม่ได้ตั้ง BETTER_AUTH_SECRET — session จะไม่คงอยู่ข้ามการรีสตาร์ท",
    });
  }

  const storageKeys = ["STORAGE_ENDPOINT", "STORAGE_BUCKET", "STORAGE_ACCESS_KEY", "STORAGE_SECRET_KEY"];
  const present = storageKeys.filter((k) => get(k));
  if (present.length > 0 && present.length < storageKeys.length) {
    issues.push({
      level: "error",
      key: "STORAGE_*",
      message: "ตั้งค่า STORAGE ต้องครบทั้ง endpoint, bucket, access key และ secret key",
    });
  }

  if (!get("ADMIN_EMAILS")) {
    issues.push({
      level: "warn",
      key: "ADMIN_EMAILS",
      message: "ยังไม่ได้ตั้ง ADMIN_EMAILS — บัญชีแอดมินเดิมยังทำงาน แต่จะเพิ่มแอดมินใหม่ไม่ได้",
    });
  }

  // A deployment must never create the bootstrap admin with the built-in
  // starter password. The server refuses to seed when this is missing or weak.
  if (isDeployedEnv(env)) {
    const adminPassword = get("ADMIN_PASSWORD");
    if (!adminPassword) {
      issues.push({
        level: "error",
        key: "ADMIN_PASSWORD",
        message: "production ต้องตั้ง ADMIN_PASSWORD — ระบบจะไม่สร้างบัญชีแอดมินด้วยรหัสค่าเริ่มต้น",
      });
    } else if (adminPassword === DEFAULT_ADMIN_PASSWORD) {
      issues.push({
        level: "error",
        key: "ADMIN_PASSWORD",
        message: "ADMIN_PASSWORD ยังเป็นรหัสค่าเริ่มต้น ระบบจะไม่สร้างบัญชีแอดมินบน production",
      });
    } else if (adminPassword.length < MIN_PRODUCTION_PASSWORD) {
      issues.push({
        level: "warn",
        key: "ADMIN_PASSWORD",
                message: `ADMIN_PASSWORD สั้นกว่า ${MIN_PRODUCTION_PASSWORD} ตัวอักษร — ตั้งให้ยาวขึ้นก่อนเปิดใช้`,
      });
    }
  }

  const hddLocal = get("HDD_LOCAL_DIR");
  const hddBase = get("HDD_BASE_URL");
  if (get("UPLOAD_TARGET").toLowerCase() === "hdd" && !hddLocal && !hddBase) {
    issues.push({
      level: "error",
      key: "UPLOAD_TARGET",
      message: "ตั้ง UPLOAD_TARGET=hdd แล้วแต่ยังไม่มี HDD_LOCAL_DIR หรือ HDD_BASE_URL",
    });
  }
  if (hddBase) {
    let valid = false;
    try {
      const parsed = new URL(hddBase);
      valid = parsed.protocol === "http:" || parsed.protocol === "https:";
    } catch {
      valid = false;
    }
    if (!valid) {
      issues.push({
        level: "error",
        key: "HDD_BASE_URL",
        message: "HDD_BASE_URL ต้องเป็น URL http หรือ https ที่ไม่มีการฝังรหัสผ่าน",
      });
    }
  }

  // Router HDD over SMB: host + share are needed together, and signed stream
  // URLs need an HMAC secret (STREAM_SIGNING_SECRET or BETTER_AUTH_SECRET).
  const smbHost = get("SMB_HOST");
  const smbShare = get("SMB_SHARE");
  if ((smbHost && !smbShare) || (!smbHost && smbShare)) {
    issues.push({
      level: "warn",
      key: "SMB_*",
      message: "ตั้ง SMB_HOST และ SMB_SHARE ให้ครบทั้งคู่ (หรือแก้ผ่านหน้าแอดมิน → เพิ่มไฟล์จาก HDD)",
    });
  }
  const signingSecret = get("STREAM_SIGNING_SECRET");
  const isProduction = deployed;
  if (!signingSecret || signingSecret.length < 32) {
    issues.push({
      level: isProduction ? "error" : "warn",
      key: "STREAM_SIGNING_SECRET",
      message:
        "STREAM_SIGNING_SECRET ต้องเป็นค่าสุ่มยาวอย่างน้อย 32 ตัวอักษร — ใช้สำหรับเซ็นลิงก์สตรีม/ซับจาก HDD (ห้ามใช้ค่า default)",
    });
  }

  // SEO: absolute URLs must come from SITE_URL (fallback BETTER_AUTH_URL).
  const siteUrlRaw = get("SITE_URL");
  const siteUrlCandidate = siteUrlRaw || get("BETTER_AUTH_URL");
  if (deployed && !siteUrlCandidate) {
    issues.push({
      level: "warn",
      key: "SITE_URL",
      message: "production ยังไม่ได้ตั้ง SITE_URL — canonical/og:url/sitemap จะไม่ชี้โดเมนจริง",
    });
  } else if (siteUrlRaw) {
    try {
      const parsed = new URL(siteUrlRaw);
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") throw new Error("protocol");
    } catch {
      issues.push({
        level: "error",
        key: "SITE_URL",
        message: "SITE_URL ต้องเป็น URL เต็มที่ขึ้นต้นด้วย http:// หรือ https://",
      });
    }
  }

  if (get("CDN_BASE_URL") && present.length === 0) {
    issues.push({
      level: "warn",
      key: "CDN_BASE_URL",
      message: "มี CDN_BASE_URL แต่ยังไม่ได้ตั้งค่า STORAGE — วิดีโอจาก CDN ต้องมีที่เก็บต้นทาง",
    });
  }

  return issues;
}

/** Admin e-mail allowlist (comma separated, case insensitive). */
export function adminEmails(env: Record<string, string | undefined>): string[] {
  return (env.ADMIN_EMAILS ?? "")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}
