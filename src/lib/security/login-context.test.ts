import { describe, expect, it } from "vitest";
import { classifyLoginContext } from "./login-context";

describe("login context classification", () => {
  it("recognizes the reserved platform context", () => {
    expect(classifyLoginContext(" Trace-QMS ")).toEqual({ scope: "PLATFORM", loginCode: "trace-qms" });
  });
  it("preserves distinct laboratory contexts", () => {
    for (const loginCode of ["orange-county-labs", "trace-demo-lab", "trace-qms-lab"]) {
      expect(classifyLoginContext(loginCode)).toEqual({ scope: "LABORATORY", loginCode });
    }
  });
  it("rejects malformed codes", () => {
    for (const code of ["", "?", "trace qms", "trace-qms/", "ab", "a".repeat(51)]) {
      expect(() => classifyLoginContext(code)).toThrow("Invalid login context");
    }
  });
});
