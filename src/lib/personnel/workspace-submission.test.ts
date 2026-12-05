import { afterEach, describe, expect, it, vi } from "vitest";
import { submitPersonnelChange } from "./workspace-submission";

const path = "/api/personnel/assignments";
const input = { employeeId: "test-employee" };
const fallback = "Job assignment could not be created.";

afterEach(() => vi.unstubAllGlobals());

describe("Personnel workspace submission", () => {
  it("confirms a save only from the API's record response", async () => {
    const fetch = vi.fn().mockResolvedValue(Response.json({ data: { id: "test-assignment" } }, { status: 201 }));
    vi.stubGlobal("fetch", fetch);

    await expect(submitPersonnelChange(path, input, fallback)).resolves.toEqual({ status: "saved" });
    expect(fetch).toHaveBeenCalledOnce();
    expect(fetch).toHaveBeenCalledWith(path, expect.objectContaining({
      method: "POST",
      credentials: "same-origin",
      body: JSON.stringify(input),
    }));
  });

  it("returns the API's rejection reason", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ error: "Employee is inactive." }, { status: 409 })));
    await expect(submitPersonnelChange(path, input, fallback)).resolves.toEqual({
      status: "rejected",
      message: "Employee is inactive.",
    });
  });

  it("provides a fallback for a rejection without a readable error", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("Forbidden", { status: 403 })));
    await expect(submitPersonnelChange(path, input, fallback)).resolves.toEqual({
      status: "rejected",
      message: fallback,
    });
  });

  it.each([200, 408, 500, 502])("treats an HTTP %i without a save receipt as unconfirmed", async (status) => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("No record receipt", { status })));
    await expect(submitPersonnelChange(path, input, fallback)).resolves.toEqual({ status: "unconfirmed" });
  });

  it("leaves the outcome unconfirmed after a lost connection", async () => {
    const fetch = vi.fn().mockRejectedValue(new TypeError("Network failure"));
    vi.stubGlobal("fetch", fetch);

    await expect(submitPersonnelChange(path, input, fallback)).resolves.toEqual({ status: "unconfirmed" });
    expect(fetch).toHaveBeenCalledOnce();
  });
});
