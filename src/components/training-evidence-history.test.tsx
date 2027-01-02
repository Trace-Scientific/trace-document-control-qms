import React from "react";
import {renderToStaticMarkup} from "react-dom/server";
import {afterEach,beforeEach,describe,it,expect,vi} from "vitest";
import {TrainingEvidenceHistory,TrainingEvidenceTable} from "./training-evidence-history";
import type {TrainingEvidenceRow} from "@/lib/training/evidence-history";
const row:Omit<TrainingEvidenceRow,"eventAt">&{eventAt:string}={id:"record",assignmentId:"assignment",employeeId:"employee",employeeLabel:null,courseId:"course",courseCode:"QA",courseTitle:"Training",eventAt:"2026-12-31T12:00:00.000Z",
  assignmentStatus:"COMPLETED",assignedVersion:2,attemptVersion:null,bindingStatus:"EXACT",result:"Completed training",fileName:"evidence.pdf",attachmentState:"UNAVAILABLE",passed:null,scorePercent:null,passingScorePercent:null,correctCount:null,questionCount:null};
describe("training evidence history UI",()=>{
  beforeEach(()=>vi.stubGlobal("React",React));afterEach(()=>vi.unstubAllGlobals());
  it("distinguishes recorded completion evidence, unavailable file and exact assignment",()=>{
    const html=renderToStaticMarkup(<TrainingEvidenceTable kind="COMPLETIONS" rows={[row]} onOpenAssignment={vi.fn()}/>);
    expect(html).toContain("Unavailable");expect(html).toContain("Open assignment");expect(html).toContain("Assigned version 2");expect(html).toContain("employee");
    expect(html).not.toContain("Passed");
  });
  it("distinguishes a passing attempt with a different publication, and does not expose assessment controls to viewers",()=>{
    const html=renderToStaticMarkup(<TrainingEvidenceTable kind="ASSESSMENTS" rows={[{...row,attemptVersion:1,bindingStatus:"OTHER_VERSION",passed:true,scorePercent:100,passingScorePercent:80,correctCount:10,questionCount:10}]} onOpenAssignment={vi.fn()}/>);
    expect(html).toContain("Passed");expect(html).toContain("Different or unpinned assigned version");expect(html).not.toContain("evidence.pdf");
    const props={courses:[],target:{id:"assignment",label:"Selected course",kind:"ASSESSMENTS" as const},onClearTarget:vi.fn(),onReturn:vi.fn(),onOpenAssignment:vi.fn()};
    expect(renderToStaticMarkup(<TrainingEvidenceHistory {...props} canManage={false}/>)).not.toContain("Assessment attempts</button>");
    const manager=renderToStaticMarkup(<TrainingEvidenceHistory {...props} canManage={true}/>);
    expect(manager).toContain("Exact assignment: Selected course");expect(manager).toContain("Back to training assignments");expect(manager).toContain("A pass is not an official training completion");
  });
});
