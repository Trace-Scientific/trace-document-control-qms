import React from "react";
import {renderToStaticMarkup} from "react-dom/server";
import {afterEach,beforeEach,describe,expect,it,vi} from "vitest";
import {RiskRegisterWorkspace} from "./risk-register-workspace";
describe("risk register navigation",()=>{
  beforeEach(()=>vi.stubGlobal("React",React));afterEach(()=>vi.unstubAllGlobals());
  it("shows usable applied scope controls even while fetching the register",()=>{
    const html=renderToStaticMarkup(<RiskRegisterWorkspace/>);
    expect(html).toContain("Search risks");expect(html).toContain("Assigned to me");expect(html).toContain("Review due in the next 30 days");
    expect(html).toContain("Retired risks");expect(html).toContain("Apply search");expect(html).not.toContain("Assessment history");
  });
  it("opens an exact linked risk without rendering unrelated register controls",()=>{
    const html=renderToStaticMarkup(<RiskRegisterWorkspace initialRiskId="10000000-0000-4000-8000-000000000001"/>);
    expect(html).toContain("Back to risk register");expect(html).not.toContain("Search risks");expect(html).not.toContain("Record risk");
  });
});
