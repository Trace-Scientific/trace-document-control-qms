import { beforeEach, describe, expect, it, vi } from "vitest";
import type { NextRequest } from "next/server";

vi.mock("../db", () => ({ db: { user: { findUnique: vi.fn() }, authenticationEvent: { count: vi.fn(), create: vi.fn() } } }));
vi.mock("./authenticated-request", async importOriginal => ({
  ...await importOriginal<typeof import("./authenticated-request")>(),
  authenticateRequest: vi.fn(),
}));
vi.mock("../platform/authenticated-request", async importOriginal => ({
  ...await importOriginal<typeof import("../platform/authenticated-request")>(),
  requireActivePlatformPrincipal: vi.fn(),
}));
vi.mock("./crypto", () => ({ verifyPassword: vi.fn() }));
import { db } from "../db";
import { authenticateRequest, AuthenticationRequiredError } from "./authenticated-request";
import { PlatformAuthenticationRequiredError, requireActivePlatformPrincipal } from "../platform/authenticated-request";
import { verifyPassword } from "./crypto";
import { reauthenticateForMfaEnrollment } from "./mfa-enrollment-reauth";

const request = {} as NextRequest;
const user = {
  id: "user-a", organizationId: "org-a", status: "ACTIVE",
  mfaEnabled: false, organization: { active: true },
  credential: { passwordHash: "stored-hash", disabledAt: null },
};

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(authenticateRequest).mockResolvedValue({
    userId: "user-a", organizationId: "org-a", userState: "ACTIVE", grants: [],
  });
  vi.mocked(db.user.findUnique).mockResolvedValue(user as never);
  vi.mocked(db.authenticationEvent.count).mockResolvedValue(0);
  vi.mocked(db.authenticationEvent.create).mockResolvedValue({} as never);
  vi.mocked(verifyPassword).mockReturnValue(true);
});

describe("MFA enrollment reauthentication", () => {
  it("accepts a valid session and freshly verified password", async () => {
    await expect(reauthenticateForMfaEnrollment(request, "correct-password")).resolves.toEqual({
      userId: "user-a", organizationId: "org-a",
    });
    expect(verifyPassword).toHaveBeenCalledWith("correct-password", "stored-hash");
  });
  it("checks active platform membership before accepting a platform password credential", async () => {
    await expect(reauthenticateForMfaEnrollment(request, "correct-password", "PLATFORM")).resolves.toEqual({
      userId: "user-a", organizationId: "org-a",
    });
    expect(authenticateRequest).toHaveBeenCalledWith(request, "PLATFORM");
    expect(requireActivePlatformPrincipal).toHaveBeenCalledWith("user-a");
  });
  it("requires an active platform membership", async () => {
    vi.mocked(requireActivePlatformPrincipal).mockRejectedValueOnce(new PlatformAuthenticationRequiredError());
    await expect(reauthenticateForMfaEnrollment(request, "correct-password", "PLATFORM")).resolves.toBeNull();
    expect(verifyPassword).not.toHaveBeenCalled();
  });
  it("rejects a session from the other workspace before checking membership", async () => {
    vi.mocked(authenticateRequest).mockRejectedValueOnce(new AuthenticationRequiredError());
    await expect(reauthenticateForMfaEnrollment(request, "correct-password", "PLATFORM")).resolves.toBeNull();
    expect(requireActivePlatformPrincipal).not.toHaveBeenCalled();
    expect(verifyPassword).not.toHaveBeenCalled();
  });
  it("rejects a wrong password", async () => {
    vi.mocked(verifyPassword).mockReturnValue(false);
    await expect(reauthenticateForMfaEnrollment(request, "wrong")).resolves.toBeNull();
  });
  it("rejects tenant mismatches", async () => {
    vi.mocked(db.user.findUnique).mockResolvedValue({ ...user, organizationId: "org-b" } as never);
    await expect(reauthenticateForMfaEnrollment(request, "password")).resolves.toBeNull();
    expect(verifyPassword).not.toHaveBeenCalled();
  });
  it("rejects inactive and already-MFA-enabled users", async () => {
    vi.mocked(db.user.findUnique).mockResolvedValueOnce({ ...user, status: "INACTIVE" } as never);
    expect(await reauthenticateForMfaEnrollment(request, "password")).toBeNull();
    vi.mocked(db.user.findUnique).mockResolvedValueOnce({ ...user, mfaEnabled: true } as never);
    expect(await reauthenticateForMfaEnrollment(request, "password")).toBeNull();
  });
  it("rejects disabled credentials and malformed passwords", async () => {
    vi.mocked(db.user.findUnique).mockResolvedValueOnce({
      ...user, credential: { ...user.credential, disabledAt: new Date() },
    } as never);
    expect(await reauthenticateForMfaEnrollment(request, "password")).toBeNull();
    expect(await reauthenticateForMfaEnrollment(request, "")).toBeNull();
  });
  it("blocks enrollment after five recent failures", async () => {
    vi.mocked(db.authenticationEvent.count).mockResolvedValueOnce(5);
    await expect(reauthenticateForMfaEnrollment(request, "correct-password")).resolves.toBeNull();
    expect(verifyPassword).not.toHaveBeenCalled();
    expect(db.authenticationEvent.create).not.toHaveBeenCalled();
  });
  it("records failed password reauthentication", async () => {
    vi.mocked(verifyPassword).mockReturnValue(false);
    await expect(reauthenticateForMfaEnrollment(request, "wrong")).resolves.toBeNull();
    expect(db.authenticationEvent.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        organizationId: "org-a", userId: "user-a",
        eventType: "REAUTHENTICATION", outcome: "FAILURE",
        method: "PASSWORD", metadata: { purpose: "mfa_enrollment" },
      }),
    });
  });
  it("does not bypass session authentication", async () => {
    vi.mocked(authenticateRequest).mockRejectedValueOnce(new Error("Authentication required"));
    await expect(reauthenticateForMfaEnrollment(request, "password")).rejects.toThrow("Authentication required");
    expect(db.user.findUnique).not.toHaveBeenCalled();
  });
});
