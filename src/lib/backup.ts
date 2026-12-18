/**
 * Backup payload validation (pure). Used by admin restore so a malformed or
 * foreign database dump is rejected before any row is touched.
 */
export type BackupPayload = {
  generatedAt: string;
  instanceId?: string;
  titles: Record<string, unknown>[];
  episodes: Record<string, unknown>[];
  redirects: Record<string, unknown>[];
  settings: Record<string, unknown>[];
  requests?: Record<string, unknown>[];
  reports?: Record<string, unknown>[];
  profiles?: Record<string, unknown>[];
  comments?: Record<string, unknown>[];
  notices?: Record<string, unknown>[];
};

export type BackupCheck =
  | { ok: true; payload: BackupPayload; warnings: string[] }
  | { ok: false; error: string };

export function validateBackupPayload(
  raw: unknown,
  expectedInstanceId?: string | null,
): BackupCheck {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, error: "ไฟล์สำรองไม่ใช่ JSON object" };
  }
  const data = raw as Record<string, unknown>;
  const requiredArrays = ["titles", "episodes", "redirects", "settings"];
  for (const key of requiredArrays) {
    if (!Array.isArray(data[key])) return { ok: false, error: `ไฟล์สำรองขาดส่วน ${key}` };
  }
  if (typeof data.generatedAt !== "string" || !data.generatedAt.trim()) {
    return { ok: false, error: "ไฟล์สำรองไม่มี generatedAt" };
  }

  const warnings: string[] = [];
  const instanceId = typeof data.instanceId === "string" ? data.instanceId : undefined;
  if (expectedInstanceId && instanceId && instanceId !== expectedInstanceId) {
    return {
      ok: false,
      error: "ไฟล์สำรองนี้มาจากฐานข้อมูลอื่น (instance ไม่ตรง) — ยกเลิกเพื่อความปลอดภัย",
    };
  }
  if (!instanceId) {
    warnings.push("ไฟล์สำรองรุ่นเก่าไม่มี instance id — ตรวจให้แน่ใจว่ามาจากฐานข้อมูลนี้");
  }

  const titles = data.titles as Record<string, unknown>[];
  const episodes = data.episodes as Record<string, unknown>[];
  for (const t of titles) {
    if (typeof t.id !== "number" || typeof t.slug !== "string" || typeof t.title !== "string") {
      return { ok: false, error: "รายการหนังในไฟล์สำรองไม่ถูกต้อง (ต้องมี id, slug, title)" };
    }
  }
  for (const e of episodes) {
    if (typeof e.id !== "number" || typeof e.title_id !== "number" || typeof e.no !== "number") {
      return { ok: false, error: "รายการตอนในไฟล์สำรองไม่ถูกต้อง (ต้องมี id, title_id, no)" };
    }
  }

  return {
    ok: true,
    warnings,
    payload: {
      generatedAt: data.generatedAt,
      instanceId,
      titles,
      episodes,
      redirects: data.redirects as Record<string, unknown>[],
      settings: data.settings as Record<string, unknown>[],
      requests: Array.isArray(data.requests) ? (data.requests as Record<string, unknown>[]) : [],
      reports: Array.isArray(data.reports) ? (data.reports as Record<string, unknown>[]) : [],
      profiles: Array.isArray(data.profiles) ? (data.profiles as Record<string, unknown>[]) : [],
      comments: Array.isArray(data.comments) ? (data.comments as Record<string, unknown>[]) : [],
      notices: Array.isArray(data.notices) ? (data.notices as Record<string, unknown>[]) : [],
    },
  };
}
