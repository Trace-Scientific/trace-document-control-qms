import { describe, expect, it } from "vitest";
import { issuePasswordResetToken, passwordResetTokenHash, PASSWORD_RESET_TTL_MS } from "./password-reset-token";

describe("password reset tokens", () => {
  it("issues distinct opaque tokens with hashed storage and a 30-minute lifetime", () => {
    const now = new Date("2026-12-05T00:00:00Z");
    const first = issuePasswordResetToken(now);
    const second = issuePasswordResetToken(now);
    expect(first.token).not.toBe(second.token);
    expect(first.tokenHash).not.toBe(first.token);
    expect(passwordResetTokenHash(first.token)).toBe(first.tokenHash);
    expect(first.expiresAt.getTime() - now.getTime()).toBe(PASSWORD_RESET_TTL_MS);
  });
  it("rejects malformed tokens and invalid issuance times", () => {
    expect(passwordResetTokenHash("invalid")).toBeNull();
    expect(() => issuePasswordResetToken(new Date(NaN))).toThrow();
  });
});
