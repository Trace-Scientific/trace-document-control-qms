import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach,beforeEach,describe,expect,it,vi } from "vitest";
import { LotAccountabilityRecord } from "./inventory-lot-accountability";
import type { LotAccountabilityDetail } from "@/lib/inventory/lot-accountability";
const detail:LotAccountabilityDetail={eligible:true,lotStatus:"QUARANTINED",stage:"Quarantine; linked signed closure pending",
  dueOn:"2027-01-15",openImpacts:2,qualityClosurePending:true,canManage:true,canOpenImpacts:true,
  impacts:[{id:"impact-1",reference:"Recall <synthetic>"}],history:[{version:1,ownerUserId:"old",ownerName:"Inactive reviewer",ownerActive:false,
    reason:"Private <reason>",actorName:"Synthetic actor",recordedAt:"2026-12-31T00:00:00.000Z"}],owners:[{id:"new",firstName:"New",lastName:"Reviewer"}]};
describe("exact lot review controls",()=>{
  beforeEach(()=>vi.stubGlobal("React",React));afterEach(()=>vi.unstubAllGlobals());
  const html=(data=detail,canManage=true)=>renderToStaticMarkup(<LotAccountabilityRecord detail={data} canManage={canManage} busy={false}
    onSave={vi.fn()} onReview={vi.fn()} onHistory={vi.fn()} onStock={vi.fn()}/>);
  it("reuses existing disposition, stock and exact recall workflows and preserves closure warning",()=>{
    const view=html();expect(view).toContain("Review disposition");expect(view).toContain("Disposition history");expect(view).toContain("View stock");
    expect(view).toContain("Acceptance remains blocked");expect(view).toContain("Recorded expiry date: 2027-01-15");
    expect(view).toContain("sourceId=impact-1");expect(view).toContain("Recall &lt;synthetic&gt;");expect(view).toContain("Showing the earliest");
    expect(view).toContain("Reassign lot owner");expect(view).toContain("Private &lt;reason&gt;");
  });
  it("withholds assignment controls and protected recall links from unauthorized or terminal views",()=>{
    const restricted=html({...detail,canManage:false,canOpenImpacts:false,impacts:[]});
    expect(restricted).not.toContain("sourceId=");expect(restricted).not.toContain("Reassign lot owner");expect(restricted).not.toContain("Review disposition");
    expect(restricted).toContain("separate Quality Event read access");
    expect(html({...detail,eligible:false,lotStatus:"RECALLED",openImpacts:0,impacts:[]},true)).not.toContain("Reassign lot owner");
    expect(html(detail,false)).not.toContain("Reassign lot owner");
  });
});
