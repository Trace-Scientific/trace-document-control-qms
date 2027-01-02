import React from "react";
import {renderToStaticMarkup} from "react-dom/server";
import {afterEach,beforeEach,describe,expect,it,vi} from "vitest";
import {PersonnelCredentialWorkspace} from "./personnel-credential-workspace";
import {PersonnelQualificationWorkspace} from "./personnel-qualification-workspace";
describe("shared personnel evidence navigation",()=>{
  beforeEach(()=>vi.stubGlobal("React",React));afterEach(()=>vi.unstubAllGlobals());
  it("starts with the credential register without downloading the employee or file picker",()=>{
    const html=renderToStaticMarkup(<PersonnelCredentialWorkspace today="2027-01-01" canManage/>);
    expect(html).toContain("Search credentials");expect(html).toContain("due within 30 days or expired");expect(html).toContain("All history");
    expect(html).not.toContain("Find eligible employee");expect(html).not.toContain("Issuing authority");
  });
  it("opens an exact linked qualification without unrelated controls",()=>{
    const html=renderToStaticMarkup(<PersonnelQualificationWorkspace today="2027-01-01" canManage={false} initialRecordId="10000000-0000-4000-8000-000000000001"/>);
    expect(html).toContain("Back to qualification register");expect(html).not.toContain("Search qualifications");expect(html).not.toContain("Record qualification");expect(html).not.toContain("Export filtered register");
  });
});
