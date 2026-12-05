import { describe, expect, it } from "vitest";
import { recoveryClientKey } from "./recovery-client";

describe("recovery client identification", () => {
  it("requires explicit trusted ingress configuration", () => {
    expect(recoveryClientKey(new Headers({ "x-forwarded-for": "192.0.2.1" }), undefined)).toBeNull();
  });
  it.each(["192.0.2.1, 192.0.2.2", "unknown", "fe80::1%eth0", "192.0.2.1:1234"])("rejects ambiguous address %s", value => {
    expect(recoveryClientKey(new Headers({ "x-test-client": value }), "x-test-client")).toBeNull();
  });
  it.each(["192.0.2.1", "2001:db8::1"])("accepts a single valid address %s", value => {
    expect(recoveryClientKey(new Headers({ "x-test-client": value }), "x-test-client")).toBe(value);
  });
});
