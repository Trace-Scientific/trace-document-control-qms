/** Register navigation only: never changes qualification, assignment or purchasing authority. */
export const supplierQualityQueues = [
  "ALL", "ATTENTION", "OVERDUE", "DUE_SOON", "UNASSESSED", "CONDITIONAL", "NOT_QUALIFIED", "OWNER_GAP", "MINE", "INACTIVE",
] as const;
export type SupplierQualityQueue = typeof supplierQualityQueues[number];

export const supplierQualityQueueLabels: Record<SupplierQualityQueue,string> = {
  ALL:"All suppliers", ATTENTION:"Needs attention", OVERDUE:"Overdue reviews",
  DUE_SOON:"Reviews due within 30 days", UNASSESSED:"Not assessed",
  CONDITIONAL:"Conditional", NOT_QUALIFIED:"Not qualified", OWNER_GAP:"Owner missing or unavailable",
  MINE:"My active suppliers", INACTIVE:"Inactive suppliers",
};
export type SupplierQualityCounts = Record<SupplierQualityQueue,number>;
export const SUPPLIER_QUALITY_PAGE_SIZE=50;
