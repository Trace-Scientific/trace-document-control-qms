import type { MaterialLotRecord, MaterialLotStatus, MaterialRecord } from "./inventory";

export type CatalogMaterial = Pick<MaterialRecord, "id" | "materialNumber" | "name" | "manufacturer" | "catalogNumber" | "status">;
export type RegisterLot = Pick<MaterialLotRecord,
  "id" | "materialId" | "lotNumber" | "status" | "quantityReceived" | "unitOfMeasure" | "siteId" | "departmentId" | "barcodeValue"
> & {
  evidenceFileId?: string | null;
  hasAcceptanceCertificate?: boolean;
  qualityClosurePending?: boolean;
  receivedAt: string;
  expirationDate: string | null;
};

export const lotStatusLabels: Record<MaterialLotStatus, string> = {
  RECEIVED: "Received",
  ACCEPTED: "Accepted",
  QUARANTINED: "Quarantined",
  REJECTED: "Rejected",
  EXPIRED: "Expired",
  RECALLED: "Recalled",
  DEPLETED: "Depleted",
};

export type LotExpirationFilter = "past" | "next-30-days" | "missing";
export type LotBarcodeMatch = { lotId: string; barcodeValue: string };

export function filterLotRegister(
  lots: readonly RegisterLot[],
  materials: ReadonlyMap<string, CatalogMaterial>,
  filters: {
    query: string;
    status: MaterialLotStatus | "";
    materialId: string;
    receiptSiteId: string | null;
    receiptDepartmentId?: string | null;
    expiration?: { kind: LotExpirationFilter; today: string };
    barcodeMatch?: LotBarcodeMatch | null;
    exactLotId?: string | null;
  },
) {
  if (filters.barcodeMatch) {
    const { lotId, barcodeValue } = filters.barcodeMatch;
    return lots.filter(lot => lot.id === lotId && lot.barcodeValue === barcodeValue);
  }
  if (filters.exactLotId) return lots.filter(lot => lot.id === filters.exactLotId);
  const query = filters.query.trim().toLowerCase();
  const expiration = filters.expiration;
  let through = "";
  if (expiration?.kind === "next-30-days") {
    const end = new Date(`${expiration.today}T00:00:00Z`);
    end.setUTCDate(end.getUTCDate() + 30);
    through = end.toISOString().slice(0, 10);
  }
  return lots.filter(lot => {
    if (filters.status && lot.status !== filters.status) return false;
    if (filters.materialId && lot.materialId !== filters.materialId) return false;
    if (filters.receiptSiteId !== "" && lot.siteId !== filters.receiptSiteId) return false;
    if (filters.receiptDepartmentId !== undefined && lot.departmentId !== filters.receiptDepartmentId) return false;
    const date = lot.expirationDate?.slice(0, 10);
    if (expiration?.kind === "past" && (!date || date >= expiration.today)) return false;
    if (expiration?.kind === "next-30-days" && (!date || date < expiration.today || date > through)) return false;
    if (expiration?.kind === "missing" && date) return false;
    const material = materials.get(lot.materialId);
    return [lot.lotNumber, material?.materialNumber, material?.name]
      .some(value => value?.toLowerCase().includes(query));
  });
}

export function receiptDispositionOptions(status: MaterialLotStatus, expirationDate: string | null, today: string): MaterialLotStatus[] {
  const options: MaterialLotStatus[] = status === "RECEIVED" ? ["ACCEPTED", "QUARANTINED", "REJECTED"] : status === "QUARANTINED" ? ["ACCEPTED", "REJECTED"] : status === "ACCEPTED" ? ["QUARANTINED"] : [];
  return options.filter(option => option !== "ACCEPTED" || !expirationDate || expirationDate.slice(0, 10) >= today);
}
