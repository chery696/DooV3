import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { hashIp, maskIp } from "./ip.ts";

describe("maskIp", () => {
  it("keeps only the IPv4 /24 prefix", () => {
    assert.equal(maskIp("203.150.12.44"), "203.150.12.0");
  });

  it("keeps only the IPv6 /64 prefix", () => {
    assert.equal(maskIp("2001:db8:85a3:8d3:1319:8a2e:370:7348"), "2001:db8:85a3:8d3::");
  });

  it("returns empty for blank or unknown input", () => {
    assert.equal(maskIp(""), "");
    assert.equal(maskIp("not-an-ip"), "");
  });
});

describe("hashIp", () => {
  it("is stable and does not contain the address", () => {
    const a = hashIp("203.150.12.44");
    const b = hashIp("203.150.12.44");
    assert.equal(a, b);
    assert.equal(a.length, 32);
    assert.ok(!a.includes("203"));
  });

  it("differs by salt", () => {
    assert.notEqual(hashIp("1.2.3.4", "a"), hashIp("1.2.3.4", "b"));
  });
});
