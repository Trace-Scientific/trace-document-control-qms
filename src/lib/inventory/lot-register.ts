import type { MaterialLotRecord, MaterialLotStatus, MaterialRecord } from "./inventory";

export type CatalogMaterial = Pick<MaterialRecord, "id" | "materialNumber" | "name" | "manufacturer" | "catalogNumber" | "status">;
export type RegisterLot = Pick<MaterialLotRecord,
  "id" | "materialId" | "lotNumber" | "status" | "quantityReceived" | "unitOfMeasure" | "siteId" | "departmentId"
> & {
  evidenceFileId?: string | null;
  hasAcceptanceCertificate?: boolean;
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

export function filterLotRegister(
  lots: readonly RegisterLot[],
  materials: ReadonlyMap<string, CatalogMaterial>,
  filters: { query: string; status: MaterialLotStatus | ""; materialId: string; receiptSiteId: string | null },
) {
  const query = filters.query.trim().toLowerCase();
  return lots.filter(lot => {
    if (filters.status && lot.status !== filters.status) return false;
    if (filters.materialId && lot.materialId !== filters.materialId) return false;
    if (filters.receiptSiteId !== "" && lot.siteId !== filters.receiptSiteId) return false;
    const material = materials.get(lot.materialId);
    return [lot.lotNumber, material?.materialNumber, material?.name]
      .some(value => value?.toLowerCase().includes(query));
  });
}

export function receiptDispositionOptions(status: MaterialLotStatus, expirationDate: string | null, today: string): MaterialLotStatus[] {
  const options: MaterialLotStatus[] = status === "RECEIVED" ? ["ACCEPTED", "QUARANTINED", "REJECTED"] : status === "QUARANTINED" ? ["ACCEPTED", "REJECTED"] : status === "ACCEPTED" ? ["QUARANTINED"] : [];
  return options.filter(option => option !== "ACCEPTED" || !expirationDate || expirationDate.slice(0, 10) >= today);
}
