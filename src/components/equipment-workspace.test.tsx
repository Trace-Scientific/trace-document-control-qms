import React from "react";
import {renderToStaticMarkup} from "react-dom/server";
import {afterEach,beforeEach,describe,expect,it,vi} from "vitest";
import {EquipmentOperationsWorkspace} from "./equipment-operations-workspace";
import {EquipmentComplianceEvidenceWorkspace} from "./equipment-compliance-evidence-workspace";
import {EquipmentScheduleCorrectionWorkspace} from "./equipment-schedule-correction-workspace";
const id="11111111-1111-4111-8111-111111111111",hold="22222222-2222-4222-8222-222222222222",today="2027-01-02";
describe("equipment workspace initial rendering",()=>{
 beforeEach(()=>vi.stubGlobal("React",React));afterEach(()=>vi.unstubAllGlobals());
 it("mounts only the register initially and keeps supporting panels available on demand",()=>{
  const html=renderToStaticMarkup(<EquipmentOperationsWorkspace today={today} canManage/>);
  expect(html).toContain("Equipment register");
  expect(html).toContain("Compliance holds");
  expect(html).not.toContain("Equipment compliance controls");
  expect(html).not.toContain("Correct compliance schedule");
  expect(html).not.toContain("Record governed evidence");
 });
 it("loads exact report-originated records without mounting the library or choosing another instrument",()=>{
  const html=renderToStaticMarkup(<EquipmentOperationsWorkspace today={today} canManage={false} initialEquipmentId={id} initialHoldId={hold}/>);
  expect(html).toContain("Loading exact equipment record");
  expect(html).toContain("Loading selected equipment");
  expect(html).not.toContain("Search equipment");
  expect(html).not.toContain("Register equipment");
  expect(html).not.toContain("Schedule corrections");
 });
 it("requires explicit selection for evidence and corrections; exact shortcuts do not load the picker",()=>{
  const exact=renderToStaticMarkup(<EquipmentComplianceEvidenceWorkspace today={today} initialEquipmentId={id}/>);
  expect(exact).toContain("Loading selected equipment");
  expect(exact).not.toContain("Search equipment");
  expect(exact).not.toContain("equipmentComplianceEvidenceFileId");
  const browse=renderToStaticMarkup(<EquipmentScheduleCorrectionWorkspace/>);
  expect(browse).toContain("Search equipment");
  expect(browse).toContain("Loading equipment choices");
  expect(browse).toMatch(/<button type="submit" disabled="">Save governed schedule correction/);
 });
});
