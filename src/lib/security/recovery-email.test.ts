import { describe, expect, it, vi } from "vitest";
import { createRecoveryEmailDelivery } from "./recovery-email";

describe("recovery email", () => {
  const message = { email: "synthetic@example.invalid", token: "a".repeat(43), expiresAt: new Date("2099-01-01T00:00:00Z") };
  it("rejects insecure and noncanonical origins", () => {
    for (const publicOrigin of ["http://example.invalid", "https://example.invalid/path", "https://user:pass@example.invalid"]) {
      expect(() => createRecoveryEmailDelivery({ publicOrigin, transport: { send: vi.fn() }, isVerifiedRecoveryAddress: async () => true })).toThrow();
    }
  });
  it("does not deliver to unverified addresses", async () => {
    const send = vi.fn();
    await createRecoveryEmailDelivery({ publicOrigin: "https://example.invalid", transport: { send }, isVerifiedRecoveryAddress: async () => false })(message);
    expect(send).not.toHaveBeenCalled();
  });
  it("uses the configured origin and fragment token", async () => {
    const send = vi.fn();
    await createRecoveryEmailDelivery({ publicOrigin: "https://example.invalid", transport: { send }, isVerifiedRecoveryAddress: async () => true })(message);
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ to: message.email, text: expect.stringContaining("https://example.invalid/login/reset-password#token=" + message.token) }));
  });
});
