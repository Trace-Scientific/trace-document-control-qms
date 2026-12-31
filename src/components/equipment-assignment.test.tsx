import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach,beforeEach,describe,expect,it,vi } from "vitest";
import { EquipmentAssignmentRecord } from "./equipment-assignment-panel";
import type { EquipmentAssignmentDetail } from "../lib/equipment/assignment";
const detail:EquipmentAssignmentDetail={eligible:true,owners:[{id:"owner",firstName:"Active",lastName:"Owner"}],history:[]};
const render=(record=detail,canManage=true)=>renderToStaticMarkup(<EquipmentAssignmentRecord detail={record} canManage={canManage} busy={false} onSave={vi.fn()}/>);
describe("equipment accountability panel",()=>{
  beforeEach(()=>vi.stubGlobal("React",React));afterEach(()=>vi.unstubAllGlobals());
  it("only shows assignment inputs to managers when work can be assigned",()=>{
    expect(render()).toContain("Assign equipment");expect(render()).toContain('name="ownerUserId"');expect(render()).toContain('name="reason"');
    expect(render(detail,false)).not.toContain("Record assignment");expect(render({...detail,eligible:false})).not.toContain("Record assignment");
  });
  it("retains immutable prior accountability when retired equipment has no remaining work",()=>{
    const html=render({...detail,eligible:false,history:[{version:1,ownerUserId:"owner",ownerName:"Former Owner",ownerActive:false,actorName:"Coordinator",reason:"Original assignment",recordedAt:"2026-12-30T20:00:00Z"}]});
    expect(html).toContain("Former Owner");expect(html).toContain("inactive");expect(html).toContain("Assignment history");expect(html).toContain("Original assignment");
    expect(html).not.toContain("Record assignment");
  });
});
