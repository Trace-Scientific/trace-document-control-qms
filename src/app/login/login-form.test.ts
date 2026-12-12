import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { LoginForm } from "./login-form";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn(), refresh: vi.fn() }),
}));

describe("sign-in before browser hydration", () => {
  it.each([false, true])("does not submit credentials through a native GET (platform=%s)", platformLogin => {
    const markup = renderToStaticMarkup(createElement(LoginForm, { platformLogin }));

    expect(markup).toMatch(/<form\b[^>]*\bmethod="post"[^>]*>/);
    expect(markup).toMatch(/<button type="submit" disabled="">Log in securely<\/button>/);
  });
});
