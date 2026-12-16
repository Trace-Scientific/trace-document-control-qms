import { isSameOriginBrowserMutation } from "./browser-mutation-origin";

// Sensitive account changes may arrive through a configured HTTPS ingress.
export function isSameOriginAccountMutation(
  request: { headers: Pick<Headers, "get">; nextUrl: Pick<URL, "origin"> },
  publicOrigin = process.env.QMS_PUBLIC_ORIGIN,
): boolean {
  if (!isSameOriginBrowserMutation(request, publicOrigin)) return false;
  try {
    const supplied = new URL(publicOrigin ?? request.nextUrl.origin);
    return supplied.protocol === "https:" ||
      (process.env.NODE_ENV !== "production" && supplied.protocol === "http:");
  } catch {
    return false;
  }
}
