import type { CapaWorkItem } from "./capa";

export type CapaWorklistFilters = { query: string; owner: "all" | "mine"; stage: "" | "OVERDUE" | "DUE_TODAY" | CapaWorkItem["stage"] };
export const defaultCapaWorklistFilters: CapaWorklistFilters = { query: "", owner: "all", stage: "" };

export function isCapaOverdue(item: CapaWorkItem, today: string) {
  return item.stage === "OPEN" && item.dueAt < today;
}

function priority(item: CapaWorkItem, today: string) {
  if (isCapaOverdue(item, today)) return 0;
  if (item.stage === "FAILED_CHECK") return 1;
  if (item.stage === "OPEN" && item.dueAt === today) return 2;
  if (item.stage === "NEEDS_CHECK") return 3;
  return 4;
}

// The next action is always drawn from the current owner/search/stage filters,
// never silently from another owner's queue.
export function filterCapaWorklist(items: readonly CapaWorkItem[], filters: CapaWorklistFilters, userId: string, today: string) {
  const words = filters.query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return items.filter(item => {
    if (filters.owner === "mine" && item.ownerUserId !== userId) return false;
    if (filters.stage === "OVERDUE" && !isCapaOverdue(item, today)) return false;
    if (filters.stage === "DUE_TODAY" && !(item.stage === "OPEN" && item.dueAt === today)) return false;
    if (filters.stage && filters.stage !== "OVERDUE" && filters.stage !== "DUE_TODAY" && item.stage !== filters.stage) return false;
    const searchable = `${item.eventNumber} ${item.eventSummary} ${item.description} ${item.ownerName}`.toLowerCase();
    return words.every(word => searchable.includes(word));
  }).sort((a,b) => priority(a,today)-priority(b,today) ||
    (a.stage==="OPEN" ? a.dueAt : a.completedAt??"9999").localeCompare(b.stage==="OPEN" ? b.dueAt : b.completedAt??"9999") ||
    a.id.localeCompare(b.id));
}
