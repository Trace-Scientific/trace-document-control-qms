import { describe, expect, it } from "vitest";
import { isSameOriginBrowserMutation } from "./browser-mutation-origin";

const publicOrigin = "https://qms.example.invalid";
const localOrigin = "http://localhost:3197";

function request(origin: string | null) {
  const headers = new Headers({ "X-Forwarded-Host": "other.example.invalid" });
  if (origin !== null) headers.set("Origin", origin);
  return { headers, nextUrl: { origin: localOrigin } };
}

describe("browser mutation origin", () => {
  it("accepts the configured HTTPS origin behind a listener with a different host", () => {
    expect(isSameOriginBrowserMutation(request(publicOrigin), publicOrigin)).toBe(true);
  });

  it.each([null, localOrigin, "https://other.example.invalid", "https://qms.example.invalid:8443"])(
    "rejects unexpected origins when configured (%s)", origin => {
      expect(isSameOriginBrowserMutation(request(origin), publicOrigin)).toBe(false);
    },
  );

  it.each(["", "invalid", "http://qms.example.invalid", publicOrigin + "/", publicOrigin + "/qa"])(
    "fails closed for invalid configuration (%s)", configured => {
      expect(isSameOriginBrowserMutation(request(localOrigin), configured)).toBe(false);
    },
  );

  it("uses the request origin when a public origin is absent", () => {
    expect(isSameOriginBrowserMutation(request(localOrigin))).toBe(true);
    expect(isSameOriginBrowserMutation(request(publicOrigin))).toBe(false);
  });
});
