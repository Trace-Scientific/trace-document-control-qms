// Next can derive its request URL from the listener address behind the ingress.
export function isSameOriginBrowserMutation(
  request: { headers: Pick<Headers, "get">; nextUrl: Pick<URL, "origin"> },
  publicOrigin = process.env.QMS_PUBLIC_ORIGIN,
): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return false;
  if (publicOrigin === undefined) return origin === request.nextUrl.origin;

  try {
    const configured = new URL(publicOrigin);
    return configured.protocol === "https:" && configured.origin === publicOrigin && origin === publicOrigin;
  } catch {
    return false;
  }
}
