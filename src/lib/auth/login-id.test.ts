import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { isEmailAddress, resolveLoginIdentifier } from "./login-id.ts";

describe("resolveLoginIdentifier", () => {
  it("treats a short id as a username", () => {
    assert.deepEqual(resolveLoginIdentifier("admin"), { kind: "username", value: "admin" });
  });

  it("trims and lower-cases the username", () => {
    assert.deepEqual(resolveLoginIdentifier("  Admin  "), { kind: "username", value: "admin" });
  });

  it("treats an e-mail as an e-mail", () => {
    assert.deepEqual(resolveLoginIdentifier("Owner@Example.com "), {
      kind: "email",
      value: "owner@example.com",
    });
  });

  it("returns null for an empty field", () => {
    assert.equal(resolveLoginIdentifier("   "), null);
  });
});

describe("isEmailAddress", () => {
  it("accepts a normal address", () => {
    assert.equal(isEmailAddress("admin@chemstream.local"), true);
  });

  it("rejects the login id and half addresses", () => {
    assert.equal(isEmailAddress("admin"), false);
    assert.equal(isEmailAddress("admin@"), false);
    assert.equal(isEmailAddress("@chemstream.local"), false);
    assert.equal(isEmailAddress("admin@chemstream"), false);
  });
});
