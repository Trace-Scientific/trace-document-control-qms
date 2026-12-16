import { isIP } from "node:net";

// Enable only after confirming the ingress overwrites this header and
// prevents direct access to the application outside the trusted proxy.
export function recoveryClientKey(headers: Headers, trustedHeader: string | undefined): string | null {
  if (!trustedHeader || !/^[a-z0-9-]+$/.test(trustedHeader)) return null;
  const value = headers.get(trustedHeader)?.trim();
  if (!value || value.includes(",") || value.includes("%") || !isIP(value)) return null;
  return value.toLowerCase();
}
