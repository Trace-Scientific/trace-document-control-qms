import { afterEach, describe, expect, it, vi } from "vitest";
import { loadWorkspaceRecords, submitWorkspaceChange } from "./workspace-submission";

const path = "/api/personnel/assignments";
const input = { employeeId: "test-employee" };
const fallback = "Job assignment could not be created.";

afterEach(() => vi.unstubAllGlobals());

describe("Workspace submission", () => {
  it("confirms a save only from the API's record response", async () => {
    const fetch = vi.fn().mockResolvedValue(Response.json({ data: { id: "test-assignment" } }, { status: 201 }));
    vi.stubGlobal("fetch", fetch);

    await expect(submitWorkspaceChange(path, input, fallback)).resolves.toEqual({ status: "saved", id: "test-assignment" });
    expect(fetch).toHaveBeenCalledOnce();
    expect(fetch).toHaveBeenCalledWith(path, expect.objectContaining({
      method: "POST",
      credentials: "same-origin",
      body: JSON.stringify(input),
    }));
  });

  it("returns the API's rejection reason", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ error: "Employee is inactive." }, { status: 409 })));
    await expect(submitWorkspaceChange(path, input, fallback)).resolves.toEqual({
      status: "rejected",
      message: "Employee is inactive.",
    });
  });

  it("uses PATCH for a status update and requires the same save receipt", async () => {
    const fetch = vi.fn().mockResolvedValue(Response.json({ data: { id: "test-status-record" } }));
    vi.stubGlobal("fetch", fetch);

    await expect(submitWorkspaceChange(path, input, fallback, "PATCH")).resolves.toEqual({ status: "saved", id: "test-status-record" });
    expect(fetch).toHaveBeenCalledWith(path, expect.objectContaining({
      method: "PATCH",
      body: JSON.stringify(input),
    }));
  });

  it("provides a fallback for a rejection without a readable error", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("Forbidden", { status: 403 })));
    await expect(submitWorkspaceChange(path, input, fallback)).resolves.toEqual({
      status: "rejected",
      message: fallback,
    });
  });

  it.each([200, 408, 500, 502])("treats an HTTP %i without a save receipt as unconfirmed", async (status) => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("No record receipt", { status })));
    await expect(submitWorkspaceChange(path, input, fallback)).resolves.toEqual({ status: "unconfirmed" });
  });

  it("leaves the outcome unconfirmed after a lost connection", async () => {
    const fetch = vi.fn().mockRejectedValue(new TypeError("Network failure"));
    vi.stubGlobal("fetch", fetch);

    await expect(submitWorkspaceChange(path, input, fallback)).resolves.toEqual({ status: "unconfirmed" });
    expect(fetch).toHaveBeenCalledOnce();
  });
});

describe("Workspace refresh", () => {
  const listPath = "/api/personnel/credentials";

  it("returns the confirmed record list, including an empty list", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ data: [] })));
    await expect(loadWorkspaceRecords(listPath)).resolves.toEqual([]);
  });

  it("distinguishes a missing record list from a confirmed empty list", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({})));
    await expect(loadWorkspaceRecords(listPath)).rejects.toThrow("Workspace data unavailable.");
  });

  it("rejects unsuccessful refresh responses", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(null, { status: 503 })));
    await expect(loadWorkspaceRecords(listPath)).rejects.toThrow("Workspace records unavailable.");
  });
});
