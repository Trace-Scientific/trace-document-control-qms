import { describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { createAdministratorEnrollmentToken, hashAdministratorEnrollmentToken, isAdministratorEnrollmentToken, ADMINISTRATOR_ENROLLMENT_TTL_MS } from "@/lib/platform/administrator-enrollment-token";

describe("administrator enrollment tokens",()=>{
  it("generates distinct opaque tokens and stores only a domain-separated digest",()=>{
    const a=createAdministratorEnrollmentToken();
    const b=createAdministratorEnrollmentToken();
    expect(isAdministratorEnrollmentToken(a.token)).toBe(true);
    expect(a.token).not.toBe(b.token);
    expect(a.tokenHash).toMatch(/^[a-f0-9]{64}$/);
    expect(a.tokenHash).toBe(hashAdministratorEnrollmentToken(a.token));
    expect(a.tokenHash).not.toBe(createHash("sha256").update(a.token).digest("hex"));
  });
  it("expires after 24 hours and rejects malformed tokens",()=>{
    const now=new Date("2026-12-05T00:00:00Z");
    expect(createAdministratorEnrollmentToken(now).expiresAt.getTime()-now.getTime()).toBe(ADMINISTRATOR_ENROLLMENT_TTL_MS);
    expect(ADMINISTRATOR_ENROLLMENT_TTL_MS).toBe(86400000);
    for(const value of ["","short","a".repeat(44),"!".repeat(43)])expect(isAdministratorEnrollmentToken(value)).toBe(false);
  });
});
