import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach,beforeEach,describe,expect,it,vi } from "vitest";
import { RequirementAccountabilityRecord } from "./requirement-accountability";
import type { RequirementAccountabilityDetail } from "@/lib/audits/requirement-accountability";
const detail:RequirementAccountabilityDetail={active:true,canManage:true,stage:"Current evidence expiring within 30 days",currentEvidenceCount:2,latestOutcome:"COMPLIANT",nextExpiry:"2027-01-01T09:00:00.000Z",
  history:[{version:1,ownerUserId:"old",ownerName:"Inactive reviewer",ownerActive:false,reason:"Private <reason>",actorName:"Synthetic actor",recordedAt:"2026-12-31T00:00:00.000Z"}],
  owners:[{id:"new",firstName:"New",lastName:"Reviewer"}]};
describe("requirement evidence accountability controls",()=>{
  beforeEach(()=>vi.stubGlobal("React",React));afterEach(()=>vi.unstubAllGlobals());
  const html=(data=detail)=>renderToStaticMarkup(<RequirementAccountabilityRecord detail={data} locked={false} onSave={vi.fn()}/>);
  it("shows exact expiry, current owner and immutable reasoned history",()=>{
    const view=html();expect(view).toContain("Current evidence files: 2");expect(view).toContain("2027-01-01T09:00:00.000Z");
    expect(view).toContain("Inactive reviewer · unavailable");expect(view).toContain("Reassign requirement owner");expect(view).toContain("Private &lt;reason&gt;");
    expect(view).toContain("Assignments do not change evidence");
  });
  it("withholds write controls from read-only or inactive records without removing history",()=>{
    for(const view of [html({...detail,canManage:false,owners:[]}),html({...detail,active:false,owners:[]})]){
      expect(view).not.toContain("Reassign requirement owner");expect(view).toContain("Assignment history");
    }
    expect(html({...detail,active:false,owners:[]})).not.toContain("Current evidence files");
  });
});
