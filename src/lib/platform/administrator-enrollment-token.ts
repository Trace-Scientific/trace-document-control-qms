import { createHash, randomBytes } from "node:crypto";

export const ADMINISTRATOR_ENROLLMENT_TTL_MS = 24 * 60 * 60 * 1000;

export function hashAdministratorEnrollmentToken(token: string): string {
  return createHash("sha256").update("trace-qms:administrator-enrollment:v1:").update(token).digest("hex");
}

export function isAdministratorEnrollmentToken(token: string): boolean {
  return /^[A-Za-z0-9_-]{43}$/.test(token);
}

export function createAdministratorEnrollmentToken(now = new Date()) {
  const token = randomBytes(32).toString("base64url");
  return {
    token,
    tokenHash: hashAdministratorEnrollmentToken(token),
    expiresAt: new Date(now.getTime() + ADMINISTRATOR_ENROLLMENT_TTL_MS),
  };
}
