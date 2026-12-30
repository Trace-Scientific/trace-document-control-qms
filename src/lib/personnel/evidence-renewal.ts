// Shared UTC-calendar classification for the two evidence registers.
// Explicit links, not similar names or numbers, supersede historical records.
export type EvidenceRecord = {
  id: string; employeeId: string; renewsId: string | null; expiresAt: string | null;
};
export const evidenceRenewalWindowDays = 30;
export function evidenceSuccessors(records: readonly EvidenceRecord[]) {
  return new Map(records.flatMap(record => record.renewsId ? [[record.renewsId, record.id] as const] : []));
}
export function evidenceStatus(record: EvidenceRecord, effectiveAt: string | null, today: string, successors: ReadonlyMap<string,string>) {
  if (successors.has(record.id)) return "RENEWED";
  if (effectiveAt && effectiveAt.slice(0,10)>today) return "NOT YET EFFECTIVE";
  if (!record.expiresAt) return "NO EXPIRATION RECORDED";
  const expires=record.expiresAt.slice(0,10);
  if (expires<today) return "EXPIRED";
  const cutoff=new Date(today+"T00:00:00Z");
  cutoff.setUTCDate(cutoff.getUTCDate()+evidenceRenewalWindowDays);
  return expires<=cutoff.toISOString().slice(0,10) ? "DUE WITHIN 30 DAYS" : "IN DATE";
}
