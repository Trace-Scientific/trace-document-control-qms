import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { GET } from "./route";

const db = vi.hoisted(() => ({
  session: { findUnique: vi.fn() },
  $queryRaw: vi.fn(),
}));
vi.mock("@/lib/db", () => ({ db }));

const url = "https://example.test/api/platform/me";

describe("platform context authentication", () => {
  beforeEach(() => vi.resetAllMocks());

  it("returns 401 without consulting the database when signed out", async () => {
    const response = await GET(new NextRequest(url));

    expect(response.status).toBe(401);
    await expect(response.json()).resolves.toEqual({ error: "Platform authentication required" });
    expect(db.session.findUnique).not.toHaveBeenCalled();
    expect(db.$queryRaw).not.toHaveBeenCalled();
  });

  it("returns 401 for a laboratory session before looking up platform grants", async () => {
    db.session.findUnique.mockResolvedValue({ scope: "LABORATORY" });
    const request = new NextRequest(url, { headers: { cookie: "qms_session=synthetic-session" } });

    const response = await GET(request);

    expect(response.status).toBe(401);
    expect(db.$queryRaw).not.toHaveBeenCalled();
  });

  it("returns a generic 500 if session storage fails", async () => {
    db.session.findUnique.mockRejectedValue(new Error("Synthetic database failure"));
    const request = new NextRequest(url, { headers: { cookie: "qms_session=synthetic-session" } });

    const response = await GET(request);

    expect(response.status).toBe(500);
    await expect(response.json()).resolves.toEqual({ error: "Platform context unavailable" });
  });
});
