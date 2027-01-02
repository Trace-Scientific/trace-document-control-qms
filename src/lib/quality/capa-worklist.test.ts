import { expect,it } from "vitest";
import type { CapaWorkItem } from "./capa";
import { defaultCapaWorklistFilters, filterCapaWorklist } from "./capa-worklist";
const today="2026-12-29";
const item=(id:string,stage:CapaWorkItem["stage"],dueAt:string,ownerUserId="mine",completedAt:string|null=null):CapaWorkItem=>({
  id,eventId:"event",eventNumber:"QE-01",eventSummary:"Synthetic workflow",eventStatus:"VERIFICATION",description:id,
  ownerUserId,ownerName:ownerUserId,dueAt,completedAt,stage,
});
const rows=[item("future","OPEN","2027-01-01"),item("check","NEEDS_CHECK","2026-12-01","mine","2026-12-20"),item("failed","FAILED_CHECK","2026-12-05","mine","2026-12-23"),item("today","OPEN",today),item("overdue","OPEN","2026-12-25"),item("other","OPEN","2026-12-01","other")];
it("orders overdue, failed, due today, pending checks then future work",()=>{
  expect(filterCapaWorklist(rows,defaultCapaWorklistFilters,"mine",today).map(r=>r.id)).toEqual(["other","overdue","failed","today","check","future"]);
});
it("keeps next work within the selected owner, search and stage",()=>{
  const filters={...defaultCapaWorklistFilters,owner:"mine" as const};
  expect(filterCapaWorklist(rows,filters,"mine",today)[0]?.id).toBe("overdue");
  expect(filterCapaWorklist(rows,{...filters,stage:"DUE_TODAY"},"mine",today).map(r=>r.id)).toEqual(["today"]);
  expect(filterCapaWorklist(rows,{...filters,stage:"FAILED_CHECK",query:"QE-01 failed"},"mine",today).map(r=>r.id)).toEqual(["failed"]);
  expect(filterCapaWorklist(rows,{...filters,query:"other"},"mine",today)).toEqual([]);
});
