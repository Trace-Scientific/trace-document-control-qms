import { describe, expect, it } from "vitest";
import { type CatalogMaterial, type RegisterLot, filterLotRegister, receiptDispositionOptions } from "./lot-register";

const materials = new Map<string, CatalogMaterial>([
  ["material-1", { id: "material-1", materialNumber: "MAT-101", name: "Sample tubes", manufacturer: null, catalogNumber: null, status: "ACTIVE" }],
  ["material-2", { id: "material-2", materialNumber: "MAT-102", name: "Pipette tips", manufacturer: null, catalogNumber: null, status: "INACTIVE" }],
]);
const received: RegisterLot = {
  id: "lot-1", materialId: "material-1", lotNumber: "TUBES-01", status: "RECEIVED",
  siteId: "site-1", departmentId: "department-1",
  receivedAt: "2026-11-26", expirationDate: null, quantityReceived: "0", unitOfMeasure: "case",
};
const quarantined: RegisterLot = {
  ...received, id: "lot-2", materialId: "material-2", lotNumber: "TIPS-01", status: "QUARANTINED", siteId: null, departmentId: null,
};
const lots = [received, quarantined];
const filters = { query: "", status: "", materialId: "", receiptSiteId: "" } as const;

describe("inventory lot register", () => {
  it("opens the saved receipt by lot ID even when another material has the same lot number", () => {
    const sameNumber = { ...quarantined, lotNumber: received.lotNumber };
    const view = { ...filters, exactLotId: received.id, query: "unrelated search" };
    expect(filterLotRegister([sameNumber, received], materials, view)).toEqual([received]);
    expect(filterLotRegister([sameNumber], materials, view)).toEqual([]);
  });

  it("shows only the exact lot whose current barcode matches the lookup", () => {
    const matched = { ...received, barcodeValue: "B-001" };
    const similar = { ...quarantined, barcodeValue: "B-0010" };
    const view = { ...filters, query: "tips", barcodeMatch: { lotId: received.id, barcodeValue: "B-001" } };
    expect(filterLotRegister([matched, similar], materials, view)).toEqual([matched]);
    expect(filterLotRegister([{ ...matched, barcodeValue: "b-001" }, similar], materials, view)).toEqual([]);
    expect(filterLotRegister([{ ...matched, id: "different-lot" }, similar], materials, view)).toEqual([]);
  });

  it.each(["  tUbEs-01  ", "mat-101", "sample tubes"])("finds a lot by %s", query => {
    expect(filterLotRegister(lots, materials, { ...filters, query })).toEqual([received]);
  });

  it("combines status, material, and search while retaining records for inactive materials", () => {
    expect(filterLotRegister(lots, materials, filters)).toEqual(lots);
    const view = { ...filters, query: "tips", status: "QUARANTINED", materialId: "material-2" } as const;
    expect(filterLotRegister(lots, materials, view)).toEqual([quarantined]);
    expect(filterLotRegister(lots, materials, { ...view, status: "RECEIVED" })).toEqual([]);
    expect(filterLotRegister(lots, materials, { ...view, materialId: "material-1" })).toEqual([]);
  });

  it("filters by the recorded site and can show lots with no assigned site", () => {
    expect(filterLotRegister(lots, materials, { ...filters, receiptSiteId: "site-1" })).toEqual([received]);
    expect(filterLotRegister(lots, materials, { ...filters, receiptSiteId: null })).toEqual([quarantined]);
    expect(filterLotRegister(lots, materials, { ...filters, receiptSiteId: "site-1", status: "QUARANTINED" })).toEqual([]);
  });

  it("combines the recorded department with the recorded site and finds lots without a department", () => {
    const otherSite = { ...received, id: "lot-3", siteId: "site-2" };
    const siteOnly = { ...received, id: "lot-4", departmentId: null };
    const records = [...lots, otherSite, siteOnly];

    expect(filterLotRegister(records, materials, { ...filters, receiptDepartmentId: "department-1" })).toEqual([received, otherSite]);
    expect(filterLotRegister(records, materials, { ...filters, receiptSiteId: "site-1", receiptDepartmentId: "department-1" })).toEqual([received]);
    expect(filterLotRegister(records, materials, { ...filters, receiptSiteId: "site-1", receiptDepartmentId: null })).toEqual([siteOnly]);
  });

  it("filters recorded expiration dates across a year boundary and combines them with lot filters", () => {
    const past = { ...received, id: "past", expirationDate: "2026-12-02T00:00:00.000Z" };
    const today = { ...received, id: "today", expirationDate: "2026-12-03" };
    const lastDay = { ...received, id: "last-day", expirationDate: "2027-01-02T00:00:00.000Z" };
    const later = { ...received, id: "later", expirationDate: "2027-01-03" };
    const mixedLots = [...lots, past, today, lastDay, later];
    const currentDate = "2026-12-03";

    expect(filterLotRegister(mixedLots, materials, { ...filters, expiration: { kind: "past", today: currentDate } })).toEqual([past]);
    expect(filterLotRegister(mixedLots, materials, { ...filters, expiration: { kind: "next-30-days", today: currentDate } })).toEqual([today, lastDay]);
    expect(filterLotRegister(mixedLots, materials, { ...filters, receiptSiteId: null, expiration: { kind: "missing", today: currentDate } })).toEqual([quarantined]);
    expect(filterLotRegister(mixedLots, materials, { ...filters, status: "EXPIRED", expiration: { kind: "past", today: currentDate } })).toEqual([]);
  });
});

describe("receipt disposition options", () => {
  it("offers only valid receiving dispositions", () => {
    expect(receiptDispositionOptions("RECEIVED", null, "2026-11-30")).toEqual(["ACCEPTED", "QUARANTINED", "REJECTED"]);
    expect(receiptDispositionOptions("QUARANTINED", null, "2026-11-30")).toEqual(["ACCEPTED", "REJECTED"]);
    expect(receiptDispositionOptions("REJECTED", null, "2026-11-30")).toEqual([]);
  });
  it("excludes acceptance for expired lots", () => {
    expect(receiptDispositionOptions("RECEIVED", "2026-11-29", "2026-11-30")).toEqual(["QUARANTINED", "REJECTED"]);
    expect(receiptDispositionOptions("RECEIVED", "2026-11-30", "2026-11-30")).toContain("ACCEPTED");
  });
});
