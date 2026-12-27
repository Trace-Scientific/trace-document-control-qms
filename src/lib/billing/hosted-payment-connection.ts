import { z } from "zod";

// This is explicit sandbox policy, supplied by a trusted server composition root.
// No runtime registry, credentials, or environment switch is provided here.
export const paymentUuid = z.string().uuid().transform(value => value.toLowerCase());
export const providerIdentifier = z.string().min(1).max(200).refine(value => value.trim() === value && !/[\u0000-\u001f\u007f]/.test(value));
export const providerName = z.string().regex(/^[a-z][a-z0-9-]{0,63}$/);
export const paymentCurrency = z.string().regex(/^[A-Z]{3}$/);
export const paymentAmount = z.number().int().positive().max(2147483647);
export const isoInstant = z.string().refine(value => {
  const time = Date.parse(value);
  return Number.isFinite(time) && new Date(time).toISOString() === value;
}, "Expected a canonical UTC instant");

const httpsOrigin = z.string().max(253).refine(value => {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && url.origin === value && !url.username && !url.password;
  } catch { return false; }
}, "Expected an exact HTTPS origin");

export const hostedSandboxConnection = z.object({
  mode: z.literal("SANDBOX"),
  provider: providerName,
  providerAccountId: providerIdentifier,
  checkoutOrigins: z.array(httpsOrigin).min(1).max(10),
  currencies: z.array(paymentCurrency).min(1).max(20),
  maxAmountCents: paymentAmount,
  maxSessionSeconds: z.number().int().min(60).max(86400),
  maxWebhookAgeSeconds: z.number().int().min(30).max(900),
}).strict().refine(value => new Set(value.checkoutOrigins).size === value.checkoutOrigins.length && new Set(value.currencies).size === value.currencies.length);

export type HostedSandboxConnection = z.infer<typeof hostedSandboxConnection>;

export const stripeSandboxCheckoutOrigin = "https://checkout.stripe.com";
export const stripeSandboxSessionId = z.string().regex(/^cs_test_[A-Za-z0-9]{1,180}$/);

// Stripe's hosted URLs include an opaque fragment. Permit only its documented
// test-session URL shape and bind the exact path to the authenticated session ID.
// Other providers still reject every fragment.
export function stripeSandboxCheckoutAddressAllowed(address: string, sessionId?: string): boolean {
  const match = /^https:\/\/checkout\.stripe\.com\/c\/pay\/(cs_test_[A-Za-z0-9]{1,180})(?:#fid(?:[A-Za-z0-9._~+\-]|%[0-9A-Fa-f]{2}){1,3900})?$/.exec(address);
  return address === address.trim() && address.length <= 4096 && !!match && (!sessionId || match[1] === sessionId);
}

export function checkoutAddressAllowed(connection: HostedSandboxConnection, address: string, sessionId?: string): boolean {
  if (!address.startsWith("https://") || address.length > 4096 || address !== address.trim() || /[\u0000-\u001f\u007f\\]/.test(address)) return false;
  try {
    const url = new URL(address);
    if (connection.provider === "stripe") {
      if (url.origin !== stripeSandboxCheckoutOrigin || url.username || url.password) return false;
      return connection.checkoutOrigins.some(origin => origin === url.origin) && stripeSandboxCheckoutAddressAllowed(address,sessionId);
    }
    return url.protocol === "https:" && !url.username && !url.password && !url.hash && connection.checkoutOrigins.some(origin => origin === url.origin);
  } catch { return false; }
}
