import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QaObjectiveReviews, type QaObjectiveWithReview } from "./qa-objective-reviews";
const base = {
  description:"Synthetic evidence",phase:"SYSTEM",ownerUserId:"owner",
  firstName:"Synthetic",lastName:"Owner",reviewDueOn:"2024-01-01",review:null,reviewStatus:"OVERDUE" as const,
};
const objectives:QaObjectiveWithReview[]=[{...base,id:"first",title:"First objective"},{...base,id:"second",title:"Second objective"}];
beforeEach(()=>vi.stubGlobal("React",React));
afterEach(()=>vi.unstubAllGlobals());
describe("QA readiness deep links",()=>{
  it("opens just the requested objective review without substituting another",()=>{
    const html=renderToStaticMarkup(<QaObjectiveReviews planId="plan" initialObjectiveId="second" objectives={objectives} canRecord onSaved={()=>{}}/>);
    expect(html).toContain("Second objective");
    expect(html).not.toContain("First objective");
    expect(html).toContain("Show all objectives");
    expect(html).toContain("open=");
    expect(html).toContain("Save objective review");
  });
  it("shows an unavailable target rather than a different record",()=>{
    const html=renderToStaticMarkup(<QaObjectiveReviews planId="plan" initialObjectiveId="foreign" objectives={objectives} canRecord onSaved={()=>{}}/>);
    expect(html).toContain("Selected objective is unavailable");
    expect(html).not.toContain("First objective");
    expect(html).not.toContain("Save objective review");
  });
  it("keeps historical reviewed objectives read-only in focused view",()=>{
    const html=renderToStaticMarkup(<QaObjectiveReviews planId="plan" initialObjectiveId="second" objectives={[{...objectives[1],reviewStatus:"REVIEWED",review:{reviewedAt:"2024-01-01T00:00:00Z",reviewer:"Synthetic owner",notes:"Historical review"}}]} canRecord={false} onSaved={()=>{}}/>);
    expect(html).toContain("Historical review");
    expect(html).not.toContain("Save objective review");
  });
});
