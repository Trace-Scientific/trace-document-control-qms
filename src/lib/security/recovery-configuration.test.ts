import { describe, expect, it, vi } from "vitest";
import { configuredRecovery } from "./recovery-configuration";

vi.mock("./password-reset-request", () => ({ issueAccountRecovery: vi.fn() }));
vi.mock("./password-reset-service", () => ({ completePasswordReset: vi.fn() }));
vi.mock("./recovery-rate-limit", () => ({ allowRecoveryRequest: vi.fn() }));

const baseline = {
  RECOVERY_ENABLED: "true",
  RECOVERY_PUBLIC_ORIGIN: "https://demo.example.invalid",
  RECOVERY_RATE_LIMIT_SECRET: "x".repeat(32),
  RESEND_API_KEY: "synthetic",
  RECOVERY_EMAIL_FROM: "sender@example.invalid",
  RECOVERY_RECIPIENT_MODE: "restricted",
  RECOVERY_ALLOWED_RECIPIENTS: "demo@example.invalid",
};
function handler(env: Readonly<Record<string, string | undefined>>, trustedClientKey: string | null = "synthetic-client") {
  return configuredRecovery({
    env, trustedClientKey,
    isVerifiedRecoveryAddress: async () => false,
    reportFailure: vi.fn(),
  });
}
describe("recovery configuration", () => {
  it.each(Object.keys(baseline))("fails closed without %s", async key => {
    const env = { ...baseline, [key]: undefined };
    const recovery = handler(env);
    expect((await recovery.request({})).status).toBe(503);
    expect((await recovery.complete({})).status).toBe(503);
  });
  it("requires trusted client identification", async () => {
    expect((await handler(baseline, null).request({})).status).toBe(503);
  });
  it("rejects an insecure origin", async () => {
    expect((await handler({ ...baseline, RECOVERY_PUBLIC_ORIGIN: "http://demo.example.invalid" }).request({})).status).toBe(503);
  });
  it("rejects a weak rate limit secret", async () => {
    expect((await handler({ ...baseline, RECOVERY_RATE_LIMIT_SECRET: "short" }).request({})).status).toBe(503);
  });
});
