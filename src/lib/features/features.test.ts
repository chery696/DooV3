import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { isDesignatedAdmin, designatedAdminEmail } from "../auth/single-admin.ts";
import { isValidAnonId, maskIp, ONLINE_WINDOW_MS, sanitizePresencePath } from "../presence/presence.ts";
import { guestThreadKey, memberThreadKey, normalizeChatDraft, CHAT_MAX_BODY } from "../chat/policy.ts";
import {
  checkVipCodeState,
  generateVipCode,
  hashVipCode,
  normalizeVipCode,
  vipCodePrefix,
} from "../vip/codes.ts";
import {
  checkinDateString,
  checkinPointsFor,
  nextCheckinStreak,
  shiftDateString,
} from "../points/checkin-policy.ts";

describe("single admin policy", () => {
  it("uses ADMIN_EMAIL first, then ADMIN_EMAILS", () => {
    assert.equal(designatedAdminEmail({ ADMIN_EMAIL: "Owner@Example.com", ADMIN_EMAILS: "a@b.c,d@e.f" }), "owner@example.com");
    assert.equal(designatedAdminEmail({ ADMIN_EMAILS: "a@b.c, d@e.f" }), "a@b.c");
    assert.equal(designatedAdminEmail({}), "");
  });

  it("only the designated e-mail can be admin", () => {
    const env = { ADMIN_EMAIL: "owner@example.com", ADMIN_EMAILS: "owner@example.com,other@example.com" };
    assert.equal(isDesignatedAdmin("owner@example.com", env), true);
    assert.equal(isDesignatedAdmin(" OWNER@example.com ", env), true);
    assert.equal(isDesignatedAdmin("other@example.com", env), false);
    assert.equal(isDesignatedAdmin("", env), false);
  });
});

describe("presence helpers", () => {
  it("masks IPv4 and IPv6 before storing/displaying", () => {
    assert.equal(maskIp("203.0.113.42"), "203.0.113.x");
    assert.equal(maskIp("203.0.113.42:8080"), "203.0.113.x");
    assert.equal(maskIp("2001:db8:abcd::1"), "2001:db8:…");
    assert.equal(maskIp(""), "");
  });

  it("sanitizes paths and validates anon cookie ids", () => {
    assert.equal(sanitizePresencePath("/watch?id=1"), "/watch?id=1");
    assert.equal(sanitizePresencePath("https://evil.test/x"), "/");
    assert.equal(sanitizePresencePath("//evil.test"), "/");
    assert.equal(sanitizePresencePath(`/${"a".repeat(400)}`), "/");
    assert.equal(sanitizePresencePath(`/${"a".repeat(150)}`).length, 151);
    assert.equal(isValidAnonId("123e4567-e89b-12d3-a456-426614174000"), true);
    assert.equal(isValidAnonId("../../etc/passwd"), false);
    assert.equal(ONLINE_WINDOW_MS, 5 * 60 * 1000);
  });
});

describe("chat policy", () => {
  it("keeps message content as plain text and strips control characters", () => {
    const draft = normalizeChatDraft({
      body: "  <script>alert('x')</script>\u0000 สวัสดี  ",
      name: "<b>Guest</b>\u0007",
      contact: "me@example.com",
    });
    // HTML stays literal text (React renders it escaped as text, never markup).
    assert.equal(draft.body, "<script>alert('x')</script> สวัสดี");
    assert.equal(draft.name, "bGuest/b");
    assert.equal(draft.contact, "me@example.com");
  });

  it("caps message length and rejects empty body", () => {
    const draft = normalizeChatDraft({ body: "x".repeat(CHAT_MAX_BODY + 500) });
    assert.equal(draft.body.length, CHAT_MAX_BODY);
    assert.equal(normalizeChatDraft({ body: "   \n\t " }).body, "");
  });

  it("scopes guest threads to anon id and member threads to user id", () => {
    assert.equal(guestThreadKey("abc"), "guest:abc");
    assert.equal(memberThreadKey("u1"), "user:u1");
    assert.notEqual(guestThreadKey("u1"), memberThreadKey("u1"));
  });
});

describe("VIP code primitives", () => {
  it("generates 20+ unambiguous random characters", () => {
    const a = generateVipCode();
    const b = generateVipCode();
    const normalized = normalizeVipCode(a);
    assert.ok(normalized.length >= 20);
    assert.match(normalized, /^[0-9A-HJKMNP-TV-Z]+$/);
    assert.notEqual(a, b);
    const many = new Set(Array.from({ length: 50 }, () => generateVipCode()));
    assert.equal(many.size, 50);
  });

  it("normalizes input and hashes deterministically", () => {
    assert.equal(normalizeVipCode("abcd-efgh ijkl"), "ABCDEFGHJK");
    assert.equal(hashVipCode("ABCD-EFGH"), hashVipCode("abcdefgh"));
    assert.notEqual(hashVipCode("ABCD-EFGH"), hashVipCode("ABCD-EFGI"));
    assert.equal(hashVipCode("ABCD-EFGH").length, 64);
    assert.equal(vipCodePrefix("ABCD-EFGH"), "EFGH");
  });

  it("detects revoked, expired and used-up codes", () => {
    const now = Date.parse("2026-01-01T00:00:00Z");
    const base = { used_count: 0, max_uses: 1 };
    assert.equal(checkVipCodeState(base, now), null);
    assert.equal(checkVipCodeState({ ...base, revoked_at: "2026-01-01T00:00:00Z" }, now), "revoked");
    assert.equal(checkVipCodeState({ ...base, expires_at: "2025-12-31T23:59:59Z" }, now), "expired");
    assert.equal(checkVipCodeState({ ...base, used_count: 1 }, now), "used_up");
    assert.equal(checkVipCodeState({ ...base, max_uses: 2, used_count: 1 }, now), null);
  });
});

describe("check-in policy (Asia/Bangkok)", () => {
  it("computes the calendar date with fixed UTC+7", () => {
    // 2026-01-01T18:30Z is already 2026-01-02 01:30 in Bangkok.
    assert.equal(checkinDateString(Date.parse("2026-01-01T18:30:00Z")), "2026-01-02");
    assert.equal(checkinDateString(Date.parse("2026-01-01T16:59:59Z")), "2026-01-01");
    assert.equal(shiftDateString("2026-03-01", -1), "2026-02-28");
  });

  it("continues streak only on consecutive days", () => {
    assert.deepEqual(nextCheckinStreak("2026-01-01", 3, "2026-01-02", "2026-01-01"), { already: false, streak: 4 });
    assert.deepEqual(nextCheckinStreak("2025-12-30", 3, "2026-01-02", "2026-01-01"), { already: false, streak: 1 });
    assert.deepEqual(nextCheckinStreak("2026-01-02", 4, "2026-01-02", "2026-01-01"), { already: true, streak: 4 });
    assert.deepEqual(nextCheckinStreak(null, 0, "2026-01-02", "2026-01-01"), { already: false, streak: 1 });
  });

  it("adds streak bonus up to the cap", () => {
    const cfg = { basePoints: 5, streakBonus: 1, bonusCap: 3 };
    assert.equal(checkinPointsFor(1, cfg), 5);
    assert.equal(checkinPointsFor(2, cfg), 6);
    assert.equal(checkinPointsFor(4, cfg), 8);
    assert.equal(checkinPointsFor(10, cfg), 8);
  });
});
