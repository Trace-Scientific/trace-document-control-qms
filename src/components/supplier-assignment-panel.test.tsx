import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach,beforeEach,describe,expect,it,vi } from "vitest";
import { SupplierAssignmentPanel } from "./supplier-assignment-panel";
import type { SupplierAssignmentDetail } from "@/lib/inventory/supplier-qualification-assignment";
const assignment:SupplierAssignmentDetail={history:[{version:2,ownerUserId:"former",ownerName:"Former owner",ownerActive:false,
  reason:"Synthetic <reason>",actorName:"Synthetic reviewer",recordedAt:"2026-12-31T00:00:00.000Z"}],
  owners:[{id:"current",firstName:"Current",lastName:"Reviewer"},{id:"former",firstName:"Former",lastName:"Owner"}]};
describe("supplier owner control",()=>{
  beforeEach(()=>vi.stubGlobal("React",React));afterEach(()=>vi.unstubAllGlobals());
  const html=(canManage:boolean,active=true,detail:SupplierAssignmentDetail|null=assignment)=>renderToStaticMarkup(
    <SupplierAssignmentPanel assignment={detail} active={active} canManage={canManage} disabled={false} onSubmit={vi.fn()}/>);
  it("offers reasoned reassignment to another active user and preserves escaped assignment history",()=>{
    const view=html(true);
    expect(view).toContain("unavailable; reassignment required");expect(view).toContain("Reassign owner");
    expect(view).toContain('value="current"');expect(view).not.toContain('value="former"');
    expect(view).toContain("Synthetic &lt;reason&gt;");expect(view).toContain("Recorded");
    expect(view).toContain("does not grant procurement authority");
  });
  it("does not offer mutation controls to a reader or for an inactive supplier",()=>{
    for(const view of [html(false),html(true,false)]){expect(view).not.toContain('name="ownerUserId"');expect(view).toContain("Owner assignment history");}
    const unassigned=html(true,true,{history:[],owners:[]});expect(unassigned).toContain("Unassigned");expect(unassigned).toContain("Assign owner");
  });
});
