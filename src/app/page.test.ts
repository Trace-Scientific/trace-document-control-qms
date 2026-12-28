import React, { type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { hashOpaqueToken } from "@/lib/security/crypto";
import HomePage from "./page";

const { getCookie, findSession, findEmployee, billingQuery, transaction, resolveEntitlement } = vi.hoisted(() => ({
  getCookie: vi.fn(),
  findSession: vi.fn(),
  findEmployee: vi.fn(),
  billingQuery: vi.fn(),
  transaction: vi.fn(),
  resolveEntitlement: vi.fn(),
}));

vi.mock("next/headers", () => ({ cookies: async () => ({ get: getCookie }) }));
vi.mock("next/navigation", () => ({
  redirect: (path: string) => { throw new Error(`Redirect to ${path}`); },
  useRouter: () => ({ replace: vi.fn(), refresh: vi.fn() }),
}));
vi.mock("@/lib/db", () => ({ db: { session: { findUnique: findSession }, $queryRaw: findEmployee, $transaction: transaction } }));
vi.mock("@/lib/platform/subscriptions", () => ({ resolveCustomerEntitlement: resolveEntitlement }));
vi.mock("@/components/document-control-dashboard", () => ({
  DocumentControlDashboard: ({ trainingHome, operationalWorkspaces, personalActions, canOpenBilling, canOpenQa, initialAdministration }: {
    trainingHome?: boolean;
    operationalWorkspaces: ReactNode;
    personalActions: ReactNode;
    canOpenBilling?: boolean;
    canOpenQa?: boolean;
    initialAdministration?: string;
  }) => trainingHome ? operationalWorkspaces : React.createElement(React.Fragment, null,
    React.createElement("h1", { "data-admin-initial": initialAdministration }, "Documents"),
    canOpenQa && React.createElement("a", { href: "/qa" }, "Quality assurance"),
    canOpenBilling && React.createElement("a", { href: "/billing" }, "Billing & subscription"),
    personalActions && React.createElement("nav", { "aria-label": "Personal assignments" }, personalActions)),
}));
vi.mock("@/components/my-training-workspace", () => ({
  MyTrainingWorkspace: ({ primaryHeading }: { primaryHeading?: boolean }) =>
    React.createElement(primaryHeading ? "h1" : "h2", null, "My Training"),
}));

const token = "synthetic-training-home-session";
const organizationId = "b11d8713-5f75-4d98-a510-01b0d0547974";
const userId = "0e683beb-1fb0-4a80-b7b1-c955e45ba2ef";
const session = {
  organizationId,
  userId,
  scope: "LABORATORY",
  tokenHash: hashOpaqueToken(token),
  idleExpiresAt: new Date("2099-01-01"),
  absoluteExpiresAt: new Date("2099-01-01"),
  revokedAt: null,
  user: { status: "ACTIVE", roles: [] },
};

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal("React", React);
  getCookie.mockReturnValue({ value: token });
  findSession.mockResolvedValue(session);
  findEmployee.mockImplementation(async (sql: TemplateStringsArray) =>
    sql.join("").includes('"TrainingEmployeeUserLink"') ? [{ id: "active-employee" }] : []);
  transaction.mockImplementation(async run => run({ $queryRaw: billingQuery }));
});

afterEach(() => vi.unstubAllGlobals());

it("shows My Training first for an active tenant-linked learner without workspace permissions", async () => {
  expect(renderToStaticMarkup(await HomePage({ searchParams: Promise.resolve({}) }))).toContain("<h1>My Training</h1>");
  expect(findEmployee).toHaveBeenCalledWith(expect.any(Array), organizationId, userId);
});

it("keeps the usual workspace for a linked user with another workspace permission", async () => {
  findSession.mockResolvedValue({
    ...session,
    user: { ...session.user, roles: [{ role: { permissions: [{ permission: { key: "inventory.read" } }] } }] },
  });
  const markup = renderToStaticMarkup(await HomePage({ searchParams: Promise.resolve({}) }));
  expect(markup).toContain("<h1>Documents</h1>");
  expect(markup).toContain('aria-label="Personal assignments"');
  expect(markup).toContain('href="/my-training"');
  expect(markup).not.toContain("My acknowledgments");
});

it("keeps the usual workspace when there is no active employee link", async () => {
  findEmployee.mockResolvedValue([]);
  const markup = renderToStaticMarkup(await HomePage({ searchParams: Promise.resolve({}) }));
  expect(markup).toContain("<h1>Documents</h1>");
  expect(markup).not.toContain('href="/my-training"');
});

it("shows acknowledgments directly for authorized users without a training employee link", async () => {
  findEmployee.mockResolvedValue([]);
  findSession.mockResolvedValue({
    ...session,
    user: { ...session.user, roles: [{ role: { permissions: [{ permission: { key: "document.acknowledge" } }] } }] },
  });
  const markup = renderToStaticMarkup(await HomePage({ searchParams: Promise.resolve({}) }));
  expect(markup).toContain('aria-label="Personal assignments"');
  expect(markup).toContain("My acknowledgments");
  expect(markup).not.toContain('href="/my-training"');
});

it("redirects unauthenticated sessions before checking employee links", async () => {
  getCookie.mockReturnValue(undefined);
  await expect(HomePage({ searchParams: Promise.resolve({}) })).rejects.toThrow("Redirect to /login");
  expect(findEmployee).not.toHaveBeenCalled();
});

it("offers the billing link only for a laboratory session with a persisted, eligible billing grant", async () => {
  const biller = {
    ...session,
    user: { ...session.user, roles: [{ role: { permissions: [{ permission: { key: "billing.contacts.manage" } }] } }] },
  };
  findSession.mockResolvedValue(biller);
  billingQuery.mockResolvedValueOnce([{ key: "billing.contacts.manage" }])
    .mockResolvedValueOnce([{ id: "customer", status: "ACTIVE" }]);
  expect(renderToStaticMarkup(await HomePage({ searchParams: Promise.resolve({}) }))).toContain('href="/billing"');

  billingQuery.mockResolvedValueOnce([]);
  expect(renderToStaticMarkup(await HomePage({ searchParams: Promise.resolve({}) }))).not.toContain('href="/billing"');

  findSession.mockResolvedValue({ ...biller, scope: "PLATFORM" });
  transaction.mockClear();
  findEmployee.mockClear();
  await expect(HomePage({ searchParams: Promise.resolve({}) })).rejects.toThrow("Redirect to /platform");
  expect(transaction).not.toHaveBeenCalled();
  expect(findEmployee).not.toHaveBeenCalled();
});

it.each([
  { scope: "LABORATORY", licensed: true, organizationGrant: true, visible: true },
  { scope: "LABORATORY", licensed: false, organizationGrant: true, visible: false },
  { scope: "LABORATORY", licensed: true, organizationGrant: false, visible: false },
  { scope: "PLATFORM", licensed: true, organizationGrant: true, visible: false },
])("gates QA navigation for $scope sessions (licensed=$licensed, organization grant=$organizationGrant)", async ({
  scope, licensed, organizationGrant, visible,
}) => {
  findSession.mockResolvedValue({
    ...session, scope,
    user: { ...session.user, roles: [{ role: { permissions: [{ permission: { key: "qa.read" } }] } }] },
  });
  resolveEntitlement.mockImplementation(async (_organizationId, module) => ({
    entitled: module === "quality_events" && licensed,
  }));
  findEmployee.mockImplementation(async (sql: TemplateStringsArray) => {
    const query = sql.join("");
    if (query.includes('"CustomerAccount"')) return [{ id: "customer" }];
    if (query.includes("p.key='qa.read'") && organizationGrant) return [{ id: userId }];
    return [];
  });
  if (scope === "PLATFORM") {
    await expect(HomePage({ searchParams: Promise.resolve({}) })).rejects.toThrow("Redirect to /platform");
    expect(findEmployee).not.toHaveBeenCalled();
    expect(resolveEntitlement).not.toHaveBeenCalled();
    return;
  }
  const markup = renderToStaticMarkup(await HomePage({ searchParams: Promise.resolve({}) }));
  expect(markup.includes('href="/qa"')).toBe(visible);
});

it("renders training with account controls and excludes the document dashboard", async () => {
  const { DocumentControlDashboard } = await vi.importActual<typeof import("@/components/document-control-dashboard")>(
    "@/components/document-control-dashboard",
  );
  const markup = renderToStaticMarkup(React.createElement(DocumentControlDashboard, {
    trainingHome: true,
    operationalWorkspaces: React.createElement("h1", null, "My Training"),
  }));
  expect(markup).toContain("<h1>My Training</h1>");
  expect(markup).toContain("Sign out");
  expect(markup).toContain("unread notifications");
  expect(markup).toContain("/help?context=training");
  expect(markup).not.toContain("Controlled documents");
  expect(markup).not.toContain("Document workspace summary");
  expect(markup).not.toContain("Primary navigation");
});

it("places authorized personal work links in a collapsed dashboard header menu", async () => {
  const { DocumentControlDashboard } = await vi.importActual<typeof import("@/components/document-control-dashboard")>(
    "@/components/document-control-dashboard",
  );
  const markup = renderToStaticMarkup(React.createElement(DocumentControlDashboard, {
    personalActions: React.createElement("a", { href: "/my-training" }, "My Training"),
  }));
  const header = markup.slice(markup.indexOf('<header class="topbar">'), markup.indexOf("</header>"));
  expect(header).toContain('<details class="my-work-menu"><summary>My work</summary>');
  expect(header).toContain('aria-label="Personal assignments"');
  expect(header).toContain('href="/my-training"');
  expect(markup.indexOf('href="/my-training"')).toBe(markup.lastIndexOf('href="/my-training"'));
});

it("places the billing link once in the dashboard sidebar", async () => {
  const { DocumentControlDashboard } = await vi.importActual<typeof import("@/components/document-control-dashboard")>(
    "@/components/document-control-dashboard",
  );
  const markup = renderToStaticMarkup(React.createElement(DocumentControlDashboard, { canOpenBilling: true }));
  const sidebar = markup.slice(markup.indexOf("<aside"), markup.indexOf("</aside>"));
  expect(sidebar).toContain('href="/billing"');
  expect(markup.match(/href="\/billing"/g)).toHaveLength(1);
});

it("places the authorized QA link once in the main dashboard navigation", async () => {
  const { DocumentControlDashboard } = await vi.importActual<typeof import("@/components/document-control-dashboard")>(
    "@/components/document-control-dashboard",
  );
  const markup = renderToStaticMarkup(React.createElement(DocumentControlDashboard, { canOpenQa: true }));
  const navigation = markup.slice(markup.indexOf('<nav aria-label="Primary navigation">'), markup.indexOf("</nav>"));
  expect(navigation).toContain('href="/qa"');
  expect(markup.match(/href="\/qa"/g)).toHaveLength(1);
});


it.each([
  {grant:true,destination:"organization",expected:"organization"},
  {grant:true,destination:"access",expected:"access"},
  {grant:false,destination:"access",expected:undefined},
  {grant:true,destination:"unknown",expected:undefined},
])("opens the exact authorized administration subsection ($destination, grant=$grant)",async ({grant,destination,expected})=>{
  findSession.mockResolvedValue({...session,user:{...session.user,roles:[{role:{permissions:[{permission:{key:"administration.manage"}}]}}]}});
  findEmployee.mockImplementation(async (sql:TemplateStringsArray)=>
    sql.join("").includes("p.key IN ('administration.manage'")&&grant?[{key:"administration.manage"}]:[]);
  const markup=renderToStaticMarkup(await HomePage({searchParams:Promise.resolve({administration:destination})}));
  if(expected)expect(markup).toContain(`data-admin-initial="${expected}"`);
  else expect(markup).not.toContain("data-admin-initial");
});

it.each([true,false])("shows CAPA personal shortcut only with the organization-wide quality grant (%s)", async (organizationGrant) => {
  findSession.mockResolvedValue({...session,user:{...session.user,roles:[{role:{permissions:[{permission:{key:"quality_event.read"}}]}}]}});
  findEmployee.mockImplementation(async (sql: TemplateStringsArray) => {
    const query=sql.join("");
    return organizationGrant && query.includes("SELECT DISTINCT p.key") ? [{key:"quality_event.read"}] : [];
  });
  const page=await HomePage({searchParams:Promise.resolve({capaWork:"mine"})});
  expect(renderToStaticMarkup(page).includes("My CAPA actions")).toBe(organizationGrant);
});
