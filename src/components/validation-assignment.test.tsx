import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach,beforeEach,describe,expect,it,vi } from "vitest";
import { ValidationAssignmentPanel } from "./validation-project-workspace";
import type { ValidationProjectDetail } from "../lib/laboratory/validation-workspace";

const project:ValidationProjectDetail={id:"project",projectNumber:"VAL-01",title:"Synthetic",status:"DRAFT",objective:"Synthetic objective",
  methodId:"method",methodCode:"M-1",methodName:"Method",methodStatus:"DRAFT",versionLabel:"1",criteria:[],history:[],assignmentHistory:[]};
const owners=[{id:"owner-id",firstName:"Active",lastName:"Owner"}];
const render=(detail=project,canManage=true)=>renderToStaticMarkup(<ValidationAssignmentPanel project={detail} canManage={canManage} owners={owners} locked={false} save={vi.fn()}/>);
describe("validation assignment panel",()=>{
  beforeEach(()=>vi.stubGlobal("React",React));
  afterEach(()=>vi.unstubAllGlobals());
  it("supports assignment only for authorized active projects",()=>{
    expect(render()).toContain("Assign project");
    expect(render()).toContain('name="dueOn"');
    expect(render()).toContain('name="reason"');
    expect(render()).toContain("Active Owner");
    expect(render(project,false)).not.toContain("Record project assignment");
    expect(render({...project,status:"COMPLETED"})).not.toContain("Record project assignment");
  });
  it("retains prior owner and target dates without opening terminal assignment controls",()=>{
    const html=render({...project,status:"CANCELLED",assignmentHistory:[{version:1,ownerUserId:"owner-id",ownerName:"Former Owner",ownerActive:false,dueOn:"2027-01-05",reason:"Original assignment",actorName:"Coordinator",recordedAt:"2026-12-30T20:00:00Z"}]});
    expect(html).toContain("Former Owner");
    expect(html).toContain("2027-01-05");
    expect(html).toContain("Original assignment");
    expect(html).toContain("Assignment history");
    expect(html).not.toContain("Record project assignment");
  });
});
