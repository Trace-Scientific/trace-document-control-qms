import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AuthorizationContext, RoleGrant } from "@/lib/security/authorization";
import { GET, POST } from "./route";
import { GET as download } from "./[projectId]/evidence/[resultId]/route";

const mocks = vi.hoisted(() => ({
  authenticate: vi.fn(), list: vi.fn(), detail: vi.fn(), catalog: vi.fn(),
  record: vi.fn(), create: vi.fn(), owners: vi.fn(), revise: vi.fn(), evidence: vi.fn(), download: vi.fn(),
}));
vi.mock("@/lib/security/authenticated-request", () => ({
  authenticateRequest: mocks.authenticate,
  AuthenticationRequiredError: class extends Error {},
}));
vi.mock("@/lib/laboratory/test-methods", () => ({
  LaboratoryTestMethodService: class { catalog = mocks.catalog; },
}));
vi.mock("@/lib/laboratory/validation", () => ({
  LaboratoryValidationError: class extends Error {},
  LaboratoryValidationService: class {
    list = mocks.list;
    detail = mocks.detail;
    recordResult = mocks.record;
    createProject = mocks.create;
    assignmentOwners = mocks.owners;
    reviseAssignment = mocks.revise;
  },
}));
vi.mock("@/lib/laboratory/validation-evidence", () => ({ findValidationResultEvidence: mocks.evidence }));
vi.mock("@/lib/storage/audited-evidence-download", async importOriginal => ({
  ...await importOriginal<typeof import("@/lib/storage/audited-evidence-download")>(),
  downloadAuditedEvidence: mocks.download,
}));

const url = "https://qms.example.test/api/laboratory/validation";
const organizationId = "10000000-0000-4000-8000-000000000001";
const projectId = "10000000-0000-4000-8000-000000000002";
const resultId = "10000000-0000-4000-8000-000000000003";

function useGrant(permission: string, scopeType: RoleGrant["scopeType"] = "ORGANIZATION") {
  const context: AuthorizationContext = {
    organizationId,
    userId: "10000000-0000-4000-8000-000000000004",
    userState: "ACTIVE",
    grants: [{ permission, scopeType, scopeId: scopeType === "ORGANIZATION" ? null : projectId }],
  };
  mocks.authenticate.mockResolvedValue(context);
  return context;
}

function record(fields = {}, origin = "https://qms.example.test") {
  return POST(new NextRequest(url, {
    method: "POST",
    headers: { Origin: origin, "Content-Type": "application/json" },
    body: JSON.stringify({
      operation: "record-result", validationProjectId: projectId, validationCriterionId: resultId,
      outcome: "PASS", observedResult: "Synthetic result", organizationId: resultId, ...fields,
    }),
  }));
}

describe("laboratory validation workspace API", () => {
  beforeEach(() => vi.resetAllMocks());

  it("shows organization-scoped readers the project list without the managing catalog", async () => {
    const context = useGrant("lab_test.read");
    mocks.list.mockResolvedValue([]);
    const response = await GET(new NextRequest(url));
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(await response.json()).toEqual({ data: { projects: [], catalog: null, assignmentOwners: [] } });
    expect(mocks.list).toHaveBeenCalledWith(context);
    expect(mocks.catalog).not.toHaveBeenCalled();
  });

  it("rejects site-only and unrelated reads and hides unavailable project IDs", async () => {
    const request = new NextRequest(url + "?projectId=" + projectId);
    useGrant("lab_test.read", "SITE");
    expect((await GET(request)).status).toBe(403);
    useGrant("document.read");
    expect((await GET(request)).status).toBe(403);
    expect(mocks.detail).not.toHaveBeenCalled();
    const context = useGrant("lab_test.read");
    mocks.detail.mockResolvedValue(null);
    expect((await GET(request)).status).toBe(404);
    expect(mocks.detail).toHaveBeenCalledWith(context, projectId);
  });

  it("accepts only valid same-origin actions using the authenticated organization", async () => {
    useGrant("lab_test.read");
    expect((await record()).status).toBe(403);
    const context = useGrant("lab_test.manage");
    expect((await record({}, "https://elsewhere.example")).status).toBe(403);
    expect((await record({ outcome: "UNKNOWN" })).status).toBe(400);
    expect(mocks.record).not.toHaveBeenCalled();
    mocks.record.mockResolvedValue({ id: resultId });
    expect((await record()).status).toBe(200);
    expect(mocks.record).toHaveBeenCalledWith(context, expect.objectContaining({
      organizationId, validationProjectId: projectId, outcome: "PASS",
    }));
  });

  it("requires paired permission, same origin and a strict versioned assignment", async () => {
    vi.stubEnv("QMS_PUBLIC_ORIGIN",undefined);
    try {
      const first=useGrant("lab_test.manage");
      const input={operation:"revise-assignment",validationProjectId:projectId,ownerUserId:first.userId,dueOn:"2027-01-05",expectedVersion:1,reason:"Reassign"};
      function mutate(body:object,origin:string|null="https://qms.example.test"){
        return POST(new NextRequest(url,{method:"POST",headers:{"Content-Type":"application/json",...(origin?{Origin:origin}:{})},body:JSON.stringify(body)}));
      }
      expect((await mutate(input)).status).toBe(403);
      const context:AuthorizationContext={...first,grants:[...first.grants,{permission:"lab_test.read",scopeType:"ORGANIZATION",scopeId:null}]};
      mocks.authenticate.mockResolvedValue(context);
      expect((await mutate(input,null)).status).toBe(403);
      expect((await mutate(input,"https://elsewhere.example")).status).toBe(403);
      for(const bad of [{expectedVersion:-1},{dueOn:"2027-02-30"},{ownerUserId:"x"},{reason:" "},{organizationId:resultId}])expect((await mutate({...input,...bad})).status).toBe(400);
      expect(mocks.revise).not.toHaveBeenCalled();
      mocks.revise.mockResolvedValue({id:projectId});
      expect((await mutate(input)).status).toBe(200);
      expect(mocks.revise).toHaveBeenCalledWith(context,{...input,organizationId});
      const initial={operation:"create-project",projectNumber:"VAL-1",title:"Synthetic",objective:"Synthetic objective",laboratoryMethodId:projectId,laboratoryMethodVersionId:resultId,assignment:{ownerUserId:first.userId,dueOn:"2027-01-05"}};
      mocks.create.mockResolvedValue({id:projectId});
      expect((await mutate(initial)).status).toBe(200);
      expect(mocks.create).toHaveBeenCalledWith(context,{...initial,organizationId});
      expect((await mutate({...initial,assignment:{ownerUserId:first.userId}})).status).toBe(400);
      mocks.list.mockResolvedValue([]);mocks.catalog.mockResolvedValue({tests:[]});mocks.owners.mockResolvedValue([{id:first.userId,name:"Owner"}]);
      expect((await GET(new NextRequest(url))).status).toBe(200);
      expect(mocks.owners).toHaveBeenCalledWith(context);
    } finally {vi.unstubAllEnvs();}
  });

  it("restricts downloads to permitted evidence on the requested result and audits its association", async () => {
    const request = new NextRequest(url + "/" + projectId + "/evidence/" + resultId);
    const params = Promise.resolve({ projectId, resultId });
    useGrant("document.read");
    expect((await download(request, { params })).status).toBe(403);
    expect(mocks.evidence).not.toHaveBeenCalled();
    const context = useGrant("lab_test.read");
    mocks.evidence.mockResolvedValueOnce(null);
    expect((await download(request, { params })).status).toBe(404);
    expect(mocks.download).not.toHaveBeenCalled();
    const file = { id: resultId, originalName: "observations.pdf", storageKey: "private", sha256: "digest" };
    mocks.evidence.mockResolvedValue(file);
    mocks.download.mockResolvedValue(new Response("evidence"));
    expect((await download(request, { params })).status).toBe(200);
    expect(mocks.evidence).toHaveBeenCalledWith(context, projectId, resultId);
    expect(mocks.download).toHaveBeenCalledWith(context, file, {
      evidenceDomain: "VALIDATION", validationProjectId: projectId, validationResultId: resultId,
    }, "validation-evidence");
  });
});
