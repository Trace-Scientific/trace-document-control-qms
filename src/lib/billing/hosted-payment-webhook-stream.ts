import { hostedSandboxConnection } from "./hosted-payment-connection";
import { intakeHostedSandboxWebhook, MAX_SANDBOX_WEBHOOK_BYTES, type HostedSandboxWebhookAdapter, type HostedSandboxWebhookStore, type WebhookIntakeResult } from "./hosted-payment-webhook";

// Ingress must provide unfurled raw header pairs. A Headers object or comma-split
// value cannot establish whether a provider signature header was duplicated.
// The required header names belong to trusted adapter configuration, not the request.
export type RawHeaders = readonly (readonly [name: string, value: string])[];

function signatureHeaders(raw: RawHeaders, required: readonly string[]): Readonly<Record<string, string>> | null {
  if (!Array.isArray(raw) || raw.length > 200 || !Array.isArray(required) || required.length === 0 || required.length > 20) return null;
  if (required.some(name => typeof name !== "string" || !/^[a-z0-9-]{1,80}$/.test(name))) return null;
  const names = new Set(required);
  if (names.size !== required.length) return null;
  const selected = new Map<string, string>();
  for (const pair of raw) {
    if (!Array.isArray(pair) || pair.length !== 2 || typeof pair[0] !== "string" || typeof pair[1] !== "string") return null;
    const name = pair[0].toLowerCase();
    if (!names.has(name)) continue;
    const value = pair[1];
    if (selected.has(name) || value.length === 0 || value.length > 4096 || /[\x00-\x08\x0a-\x1f\x7f]/.test(value)) return null;
    selected.set(name, value);
  }
  return selected.size === names.size ? Object.freeze(Object.fromEntries(selected)) : null;
}

// Isolated transport boundary only, not a registered HTTP endpoint. The ingress
// must enforce its own connection timeout/cancellation and raw-header availability.
// The caller must not decode, decompress, or otherwise transform the signed bytes.
export async function intakeHostedSandboxWebhookStream(configuration: unknown, delivery: {
  rawHeaders: RawHeaders;
  body: AsyncIterable<Uint8Array>;
}, dependencies: {
  requiredSignatureHeaders: readonly string[];
  clock: () => Date;
  adapter: HostedSandboxWebhookAdapter;
  store: HostedSandboxWebhookStore;
}): Promise<WebhookIntakeResult> {
  const policy = hostedSandboxConnection.safeParse(configuration);
  if (!policy.success) return { kind: "DISABLED" };
  const collected=await collectHostedSandboxWebhookStream(delivery,dependencies.requiredSignatureHeaders);
  if(collected.kind!=="COLLECTED")return collected;
  return intakeHostedSandboxWebhook(policy.data,collected.delivery,dependencies);
}

export async function collectHostedSandboxWebhookStream(delivery:{rawHeaders:RawHeaders;body:AsyncIterable<Uint8Array>},requiredSignatureHeaders:readonly string[]):Promise<
  {kind:"COLLECTED";delivery:{rawBody:Uint8Array;signatureHeaders:Readonly<Record<string,string>>}}|{kind:"INVALID_DELIVERY"|"RETRY_REQUIRED"}>{
  const headers = signatureHeaders(delivery.rawHeaders, requiredSignatureHeaders);
  if (!headers) return { kind: "INVALID_DELIVERY" };
  const bytes = new Uint8Array(MAX_SANDBOX_WEBHOOK_BYTES);
  let offset = 0;
  try {
    for await (const chunk of delivery.body) {
      if (!(chunk instanceof Uint8Array) || chunk.byteLength > bytes.byteLength - offset) return { kind: "INVALID_DELIVERY" };
      // Copy immediately: a stream is allowed to reuse its backing buffer.
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
  } catch {
    // An interrupted stream is not evidence of a complete signed body.
    return { kind: "RETRY_REQUIRED" };
  }
  if (offset === 0) return { kind: "INVALID_DELIVERY" };
  return {kind:"COLLECTED",delivery:{rawBody:bytes.subarray(0,offset),signatureHeaders:headers}};
}
