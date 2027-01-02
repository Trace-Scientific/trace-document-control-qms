import React from "react";
import {renderToStaticMarkup} from "react-dom/server";
import {afterEach,beforeEach,describe,expect,it,vi} from "vitest";
import {PersonnelManagementWorkspace} from "./personnel-management-workspace";
describe("personnel workspace navigation",()=>{
  beforeEach(()=>vi.stubGlobal("React",React));afterEach(()=>vi.unstubAllGlobals());
  it("offers register filters and direct assignment entry to managers",()=>{
    const html=renderToStaticMarkup(<PersonnelManagementWorkspace canManage/>);
    expect(html).toContain("Search personnel");expect(html).toContain("No active primary assignment");expect(html).toContain("Apply filters");expect(html).toContain("Select an active employee");
    expect(html).not.toContain("Job assignment history");expect(html).not.toContain("Export filtered register");
  });
  it("opens exact linked employee and no unrelated register or management links for readers",()=>{
    const html=renderToStaticMarkup(<PersonnelManagementWorkspace canManage={false} initialEmployeeId="10000000-0000-4000-8000-000000000001"/>);
    expect(html).toContain("Back to personnel library");expect(html).not.toContain("Search personnel");expect(html).not.toContain("Add employee");expect(html).not.toContain("Job descriptions");
  });
});
