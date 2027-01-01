import React from "react";
import {renderToStaticMarkup} from "react-dom/server";
import {afterEach,beforeEach,describe,expect,it,vi} from "vitest";
import {DocumentRegisterDownload} from "./document-register-download";
describe("document register download control",()=>{
  beforeEach(()=>vi.stubGlobal("React",React));afterEach(()=>vi.unstubAllGlobals());
  it("describes the complete filtered revision register, not the displayed page or document content",()=>{
    const html=renderToStaticMarkup(<DocumentRegisterDownload params="folderId=unfiled" disabled={false}/>);
    expect(html).toContain("Download document register");expect(html).toContain("All revisions matching the current folder, search and status; metadata only.");
    expect(html).not.toContain("disabled");
  });
  it("disables downloading while the matching library observation is unavailable",()=>{
    expect(renderToStaticMarkup(<DocumentRegisterDownload params="status=EFFECTIVE" disabled/>)).toContain("disabled");
  });
});

it("explicitly describes subfolder scope in the download control",()=>{
  vi.stubGlobal("React",React);
  try{
    expect(renderToStaticMarkup(<DocumentRegisterDownload params="folderId=root&includeSubfolders=true&status=CURRENT" disabled={false}/>)).toContain("this folder and its subfolders");
  }finally{vi.unstubAllGlobals();}
});
