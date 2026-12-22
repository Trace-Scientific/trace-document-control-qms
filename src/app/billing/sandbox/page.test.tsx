import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach,afterEach,expect,it,vi } from "vitest";
import SandboxBillingPage from "./page";
const { cookie,access }=vi.hoisted(()=>({cookie:vi.fn(),access:vi.fn()}));
vi.mock("next/headers",()=>({cookies:async()=>({get:cookie})}));
vi.mock("next/navigation",()=>({redirect:(p:string)=>{throw new Error("Redirect to "+p);}}));
vi.mock("@/lib/billing/stripe-sandbox-workbench",()=>({getSandboxWorkbenchAccess:access}));
vi.mock("@/lib/billing/client-authorization",()=>({ClientBillingAccessDenied:class extends Error{}}));
vi.mock("@/lib/security/authenticated-request",()=>({AuthenticationRequiredError:class extends Error{}}));
vi.mock("@/components/sandbox-payment-workbench",()=>({SandboxPaymentWorkbench:()=>React.createElement("div",{"data-workbench":"allowed"})}));
beforeEach(()=>{vi.resetAllMocks();vi.stubGlobal("React",React);cookie.mockReturnValue({value:"synthetic-session"});});
afterEach(()=>vi.unstubAllGlobals());
it("redirects a missing laboratory session before checking sandbox access",async()=>{
  cookie.mockReturnValue(undefined);await expect(SandboxBillingPage()).rejects.toThrow("Redirect to /login");expect(access).not.toHaveBeenCalled();
});
it("does not render workbench controls for an unauthorized direct page visit",async()=>{
  access.mockResolvedValue(null);const html=renderToStaticMarkup(await SandboxBillingPage());
  expect(html).toContain("unavailable for this account");expect(html).not.toContain("data-workbench");
});
it("renders workbench only after server-side access succeeds",async()=>{
  access.mockResolvedValue({actorUserId:"synthetic"});
  expect(renderToStaticMarkup(await SandboxBillingPage())).toContain('data-workbench="allowed"');
  expect(access.mock.calls[0][0].cookies.get("qms_session")?.value).toBe("synthetic-session");
});
