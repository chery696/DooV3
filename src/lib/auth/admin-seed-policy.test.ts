import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  adminSeedLogLine,
  DEFAULT_ADMIN_EMAIL,
  DEFAULT_ADMIN_PASSWORD,
  planAdminSeed,
} from "./admin-seed-policy.ts";

describe("planAdminSeed", () => {
  it("seeds the starter admin in local development", () => {
    const plan = planAdminSeed({ NODE_ENV: "development" });
    assert.equal(plan.seed, true);
    assert.equal(plan.password, DEFAULT_ADMIN_PASSWORD);
    assert.equal(plan.starterPassword, true);
    assert.equal(plan.email, DEFAULT_ADMIN_EMAIL);
    assert.equal(plan.username, "chery_6969");
  });

  it("refuses to seed a deployment without ADMIN_PASSWORD", () => {
    const plan = planAdminSeed({ NODE_ENV: "production" });
    assert.equal(plan.seed, false);
    assert.equal(plan.reason, "password-missing");
    assert.match(adminSeedLogLine(plan), /NOT created/);
  });

  it("refuses the starter password on a deployment", () => {
    const plan = planAdminSeed({ VERCEL: "1", ADMIN_PASSWORD: DEFAULT_ADMIN_PASSWORD });
    assert.equal(plan.seed, false);
    assert.equal(plan.reason, "password-default");
  });

  it("refuses a short password on a deployment", () => {
    const plan = planAdminSeed({ VERCEL: "1", ADMIN_PASSWORD: "short1234" });
    assert.equal(plan.seed, false);
    assert.equal(plan.reason, "password-short");
  });

  it("seeds a deployment with a strong password", () => {
    const plan = planAdminSeed({ VERCEL: "1", ADMIN_PASSWORD: "a-strong-owner-password" });
    assert.equal(plan.seed, true);
    assert.equal(plan.starterPassword, false);
    assert.equal(plan.password, "a-strong-owner-password");
  });

  it("treats an empty ADMIN_PASSWORD as off", () => {
    const plan = planAdminSeed({ ADMIN_PASSWORD: "   " });
    assert.equal(plan.seed, false);
    assert.equal(plan.reason, "password-disabled");
  });

  it("accepts a custom login id and derives its e-mail", () => {
    const plan = planAdminSeed({ ADMIN_LOGIN_ID: "Owner_One", ADMIN_PASSWORD: "a-strong-owner-password" });
    assert.equal(plan.loginId, "owner_one");
    assert.equal(plan.email, "owner_one@chemstream.local");
    assert.equal(plan.username, "owner_one");
    assert.equal(plan.seed, true);
  });

  it("does not seed when auth is off", () => {
    const plan = planAdminSeed({ VITE_AUTH_ENABLED: "false", ADMIN_PASSWORD: "a-strong-owner-password" });
    assert.equal(plan.seed, false);
    assert.equal(plan.reason, "auth-off");
  });
});
