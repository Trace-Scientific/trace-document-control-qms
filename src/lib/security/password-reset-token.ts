import { generateOpaqueToken, hashOpaqueToken } from "./crypto";

export const PASSWORD_RESET_TTL_MS = 30 * 60 * 1000;

export function issuePasswordResetToken(now: Date) {
  if (!Number.isFinite(now.getTime())) throw new Error("Invalid reset time");
  const token = generateOpaqueToken();
  return { token, tokenHash: hashOpaqueToken(token), expiresAt: new Date(now.getTime() + PASSWORD_RESET_TTL_MS) };
}

export function passwordResetTokenHash(token: string): string | null {
  return /^[A-Za-z0-9_-]{43}$/.test(token) ? hashOpaqueToken(token) : null;
}
