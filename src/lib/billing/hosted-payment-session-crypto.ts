import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { type HostedSandboxSession } from "./hosted-payment-checkout";

export const legacyHostedSandboxKeyId = "legacy-v1";
export type HostedSandboxKeyRing = Readonly<{ activeKeyId: string; keys: Readonly<Record<string, Uint8Array>> }>;
export type HostedSandboxKeyInput = Uint8Array | HostedSandboxKeyRing;
export type EncryptedHostedSandboxSession = Omit<HostedSandboxSession, "checkoutUrl" | "expiresAt"> & {
  checkoutCiphertext: Uint8Array; checkoutNonce: Uint8Array; checkoutTag: Uint8Array; keyVersion: string; expiresAt: Date;
};
const validKeyId = (id: string) => /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/.test(id);

function aad(s: Omit<HostedSandboxSession, "checkoutUrl">, keyId: string): Buffer {
  const fields = [s.requestId, s.provider, s.providerAccountId, s.providerSessionId, s.providerPaymentId, s.amountCents, s.currency, s.expiresAt];
  // The initial sandbox checkpoint used unversioned AAD; maintain exact legacy compatibility.
  return Buffer.from(JSON.stringify(keyId === legacyHostedSandboxKeyId ? ["hosted-sandbox-url-v1", ...fields] : ["hosted-sandbox-url-v2", keyId, ...fields]));
}

/** Explicit, in-memory key custody only. Never consult environment, log material, or try other keys. */
export function hostedSandboxSessionCrypto(input: HostedSandboxKeyInput) {
  const supplied = input instanceof Uint8Array ? { activeKeyId: legacyHostedSandboxKeyId, keys: { [legacyHostedSandboxKeyId]: input } } : input;
  if (!supplied || !validKeyId(supplied.activeKeyId) || !supplied.keys || typeof supplied.keys !== "object") throw new Error("Invalid sandbox encryption key ring");
  const keys = new Map<string, Buffer>();
  const entries = Object.entries(supplied.keys);
  if (entries.length < 1 || entries.length > 16) throw new Error("Invalid sandbox encryption key ring");
  for (const [id, material] of entries) {
    if (!validKeyId(id) || !(material instanceof Uint8Array) || material.byteLength !== 32) throw new Error("Sandbox URL encryption requires explicitly supplied 256-bit keys");
    keys.set(id, Buffer.from(material));
  }
  const active = keys.get(supplied.activeKeyId);
  if (!active) throw new Error("Sandbox active encryption key missing");
  const activeKeyId = supplied.activeKeyId;
  return {
    seal(session: HostedSandboxSession) {
      const nonce = randomBytes(12), cipher = createCipheriv("aes-256-gcm", active, nonce);
      cipher.setAAD(aad(session, activeKeyId));
      return { ciphertext: Buffer.concat([cipher.update(session.checkoutUrl, "utf8"), cipher.final()]), nonce, tag: cipher.getAuthTag(), keyVersion: activeKeyId };
    },
    unseal(row: EncryptedHostedSandboxSession): HostedSandboxSession {
      const key = keys.get(row.keyVersion);
      if (!key) throw new Error("Sandbox session encryption key unavailable");
      const session = { requestId: row.requestId, provider: row.provider, providerAccountId: row.providerAccountId, providerSessionId: row.providerSessionId,
        providerPaymentId: row.providerPaymentId, amountCents: row.amountCents, currency: row.currency, expiresAt: row.expiresAt.toISOString() };
      const decipher = createDecipheriv("aes-256-gcm", key, row.checkoutNonce);
      decipher.setAAD(aad(session, row.keyVersion)); decipher.setAuthTag(row.checkoutTag);
      return { ...session, checkoutUrl: Buffer.concat([decipher.update(row.checkoutCiphertext), decipher.final()]).toString("utf8") };
    },
  };
}
