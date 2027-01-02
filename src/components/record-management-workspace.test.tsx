import React from "react";
import {renderToStaticMarkup} from "react-dom/server";
import {afterEach,beforeEach,describe,expect,it,vi} from "vitest";
import {RecordManagementWorkspace} from "./record-management-workspace";
const capabilities={canCreate:true,canArchive:true,canExport:true,canConfigureTypes:true,canManageRetention:true};
describe("record source workflow",()=>{
  beforeEach(()=>vi.stubGlobal("React",React));afterEach(()=>vi.unstubAllGlobals());
  it("starts report drilldowns in exact detail, not the filtered record library",()=>{
    const html=renderToStaticMarkup(<RecordManagementWorkspace {...capabilities} initialRecordId="11111111-1111-4111-8111-111111111111"/>);
    expect(html).toContain("Back to library");expect(html).toContain("Loading regulated records");
    for(const label of ["Search records","Archive record","Export exact file","Place legal hold"])expect(html).not.toContain(label);
  });
  it("starts ordinary read-only users in the library with filters and no mutations",()=>{
    const html=renderToStaticMarkup(<RecordManagementWorkspace canCreate={false} canArchive={false} canExport={false} canConfigureTypes={false}/>);
    expect(html).toContain("Search records");expect(html).toContain("Apply filters");
    expect(html).not.toContain("Create record");expect(html).not.toContain("Export matching register CSV");
  });
});
