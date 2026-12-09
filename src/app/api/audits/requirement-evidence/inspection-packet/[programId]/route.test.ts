import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "./route";

const mocks = vi.hoisted(() => ({ authenticate: vi.fn(), exportPacket: vi.fn() }));
vi.mock("@/lib/security/authenticated-request", () => ({
  authenticateRequest: mocks.authenticate,
  AuthenticationRequiredError: class extends Error {},
}));
vi.mock("@/lib/audits/accreditation-inspection-packet", () => ({
  exportAccreditationInspectionPacket: mocks.exportPacket,
  InspectionPacketError: class extends Error {
    constructor(message: string, readonly status: number) { super(message); }
  },
}));
import { InspectionPacketError } from "@/lib/audits/accreditation-inspection-packet";

const programId = "70000000-0000-4000-8000-000000000001";
const origin = "https://qms.example.test";
const path = origin + "/api/audits/requirement-evidence/inspection-packet/" + programId;
const context = { userId: "synthetic-user", organizationId: "synthetic-tenant", grants: [] };

function download(requestOrigin = origin) {
  return POST(new NextRequest(path, { method: "POST", headers: { Origin: requestOrigin } }),
    { params: Promise.resolve({ programId }) });
}

describe("inspection package download", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.authenticate.mockResolvedValue(context);
  });

  it("rejects cross-origin exports before touching authentication or evidence", async () => {
    expect((await download("https://another.example.test")).status).toBe(403);
    expect(mocks.authenticate).not.toHaveBeenCalled();
    expect(mocks.exportPacket).not.toHaveBeenCalled();
  });

  it("returns private ZIP attachments for successfully audited exports", async () => {
    const bytes = Buffer.from([0x50, 0x4b, 0x03, 0x04]);
    mocks.exportPacket.mockResolvedValue({ bytes, filename: "inspection.zip" });
    const response = await download();
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    expect(response.headers.get("Content-Type")).toBe("application/zip");
    expect(response.headers.get("Content-Disposition")).toBe('attachment; filename="inspection.zip"');
    expect(Buffer.from(await response.arrayBuffer())).toEqual(bytes);
    expect(mocks.exportPacket).toHaveBeenCalledWith(context, programId, expect.any(AbortSignal));
  });

  it("keeps unavailable or oversized exports as errors", async () => {
    mocks.exportPacket.mockResolvedValueOnce(null);
    expect((await download()).status).toBe(404);
    mocks.exportPacket.mockRejectedValueOnce(new InspectionPacketError("Packet too large.", 413));
    const response = await download();
    expect(response.status).toBe(413);
    expect(await response.json()).toEqual({ error: "Packet too large." });
  });
});
