import { afterEach, describe, expect, it, vi } from "vitest";
import { distributionDueAt, submitAcknowledgmentDistribution } from "./distribution-submission";

const endpoint = "/api/documents/acknowledgment-role-audience";
const input = { roleId: "synthetic-role", versionId: "synthetic-version", dueAt: "2026-12-15T20:30:00.000Z" };

afterEach(() => vi.unstubAllGlobals());

describe("Acknowledgment distribution feedback", () => {
  it.each([[2, 1], [0, 3]])("confirms a receipt with %i new and %i existing assignments", async (created, skippedExisting) => {
    const fetch = vi.fn().mockResolvedValue(Response.json({ data: { created, skippedExisting } }));
    vi.stubGlobal("fetch", fetch);

    await expect(submitAcknowledgmentDistribution(endpoint, input))
      .resolves.toEqual({ status: "confirmed", created, skippedExisting });
    expect(fetch).toHaveBeenCalledOnce();
    expect(fetch).toHaveBeenCalledWith(endpoint, expect.objectContaining({ method: "POST", body: JSON.stringify(input) }));
  });

  it("returns a confirmed API rejection for correction", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ error: "Select an active audience." }, { status: 422 })));
    await expect(submitAcknowledgmentDistribution(endpoint, input))
      .resolves.toEqual({ status: "rejected", message: "Select an active audience." });
  });

  it.each([200, 408, 503])("leaves an HTTP %i response without a receipt unconfirmed", async (status) => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("No receipt", { status })));
    await expect(submitAcknowledgmentDistribution(endpoint, input)).resolves.toEqual({ status: "unconfirmed" });
  });

  it("does not automatically retry when the connection drops", async () => {
    const fetch = vi.fn().mockRejectedValue(new TypeError("Network failure"));
    vi.stubGlobal("fetch", fetch);
    await expect(submitAcknowledgmentDistribution(endpoint, input)).resolves.toEqual({ status: "unconfirmed" });
    expect(fetch).toHaveBeenCalledOnce();
  });

  it("converts the browser-local deadline to an explicit instant", () => {
    expect(distributionDueAt("2026-12-15T12:30")).toBe(new Date(2026, 11, 15, 12, 30).toISOString());
    expect(distributionDueAt("")).toBeNull();
  });
});
