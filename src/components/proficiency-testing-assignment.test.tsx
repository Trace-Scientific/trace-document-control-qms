import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach,beforeEach,expect,it,vi } from "vitest";
import { PtAssignmentPanel } from "./proficiency-testing-workspace";
import type { PtEventRecord } from "@/lib/laboratory/proficiency-testing-workspace";
const owner={id:"11111111-1111-4111-8111-111111111111",firstName:"Synthetic",lastName:"Reviewer"};
const record:PtEventRecord={status:"SCHEDULED",submission:null,score:null,followUps:[],actions:[],assignmentHistory:[]};
beforeEach(()=>vi.stubGlobal("React",React));
afterEach(()=>vi.unstubAllGlobals());
it("shows an unassigned event and permitted combined assignment/deadline revision",()=>{
  const markup=renderToStaticMarkup(<PtAssignmentPanel eventId={owner.id} record={record} owners={[owner]} canAssign busy={false} save={async()=>{}}/>);
  expect(markup).toContain("assignment required");expect(markup).toContain("Change submission deadline");expect(markup).toContain("Record assignment");expect(markup).toContain("Synthetic Reviewer");
});
it("retains history without editing controls for read-only or terminal records",()=>{
  const history=[{version:1,ownerUserId:owner.id,ownerName:"Previous owner",ownerActive:false,actorName:"Manager",reason:"Scheduled",recordedAt:"2026-12-30T00:00:00Z",dueAt:null}];
  for(const [status,canAssign] of [["CLOSED",true],["OPEN",false]] as const){
    const markup=renderToStaticMarkup(<PtAssignmentPanel eventId={owner.id} record={{...record,status,assignmentHistory:history}} owners={[owner]} canAssign={canAssign} busy={false} save={async()=>{}}/>);
    expect(markup).toContain("Previous owner");expect(markup).toContain("Assignment history");expect(markup).not.toContain("Record assignment");
  }
});
