import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { decideAdminAccess } from "./admin-access.ts";

describe("admin access decision", () => {
  it("lets a 2FA-enrolled admin in", () => {
    assert.deepEqual(decideAdminAccess({ role: "admin", banned: false, twoFactorEnabled: true }), {
      ok: true,
    });
  });

  it("keeps ordinary members out even with 2FA enabled", () => {
    assert.deepEqual(decideAdminAccess({ role: "member", banned: false, twoFactorEnabled: true }), {
      ok: false,
      reason: "role",
    });
  });

  it("requires finished TOTP enrollment, not just the password", () => {
    assert.deepEqual(decideAdminAccess({ role: "admin", banned: false, twoFactorEnabled: false }), {
      ok: false,
      reason: "mfa",
    });
  });

  it("refuses a banned admin", () => {
    assert.deepEqual(decideAdminAccess({ role: "admin", banned: true, twoFactorEnabled: true }), {
      ok: false,
      reason: "banned",
    });
  });

  it("checks the role before anything else, so a member learns nothing", () => {
    assert.deepEqual(decideAdminAccess({ role: "member", banned: true, twoFactorEnabled: false }), {
      ok: false,
      reason: "role",
    });
  });
});
