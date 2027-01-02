import React from "react";
import {renderToStaticMarkup} from "react-dom/server";
import {afterEach,beforeEach,describe,expect,it,vi} from "vitest";
import {FolderScopeSelector,FolderTreeList,DocumentFolderNavigation} from "./document-folder-navigation";
import {DocumentsContentTabs} from "./documents-content-tabs";
import {allDocuments} from "@/lib/folders/library-tree";
describe("document library folder navigation",()=>{
  beforeEach(()=>vi.stubGlobal("React",React));afterEach(()=>vi.unstubAllGlobals());
  it("renders all, unfiled and nested folders with the exact selected identity and counts",()=>{
    const tree={totalDocuments:7,unfiledDocuments:4,folders:[{id:"technical",name:"Technical",parentFolderId:null,documentCount:1},{id:"analytical",name:"Analytical",parentFolderId:"technical",documentCount:2}]};
    const html=renderToStaticMarkup(<FolderTreeList tree={tree} selection={{id:"analytical",label:"Technical / Analytical"}} onSelect={vi.fn()}/>);
    expect(html).toContain("All documents");expect(html).toContain("Unfiled");expect(html).toContain('aria-label="7 document identities"');
    expect(html).toContain('aria-label="2 document identities"');expect(html).toContain('aria-pressed="true" title="Technical / Analytical"');
  });
  it("never exposes setup or manager mutation controls to read-only users",()=>{
    const props={organizationId:"org",selection:allDocuments,revision:0,onSelect:vi.fn(),onChanged:vi.fn()};
    const reader=renderToStaticMarkup(<DocumentFolderNavigation {...props} canManage={false}/>);
    expect(reader).toContain("Loading folders");expect(reader).not.toContain("Manage folders");expect(reader).not.toContain("Add laboratory folders");
    const manager=renderToStaticMarkup(<DocumentFolderNavigation {...props} canManage/>);
    expect(manager).toContain("Manage folders");expect(manager).toContain("Add laboratory folders");
  });
  it("preserves the original two document content sections in the compact navigation",()=>{
    const html=renderToStaticMarkup(<DocumentsContentTabs section="library" onSelect={vi.fn()}/>);
    expect(html).toContain('class="document-library-tabs"');expect(html).toContain("Library");expect(html).toContain("Files");expect(html).toContain('aria-current="page"');
  });
});

describe("folder scope selector",()=>{
  beforeEach(()=>vi.stubGlobal("React",React));afterEach(()=>vi.unstubAllGlobals());
  const tree={totalDocuments:7,unfiledDocuments:1,folders:[{id:"technical",name:"Technical",parentFolderId:null,documentCount:1},{id:"analytical",name:"Analytical",parentFolderId:"technical",documentCount:2},{id:"pcr",name:"PCR",parentFolderId:"analytical",documentCount:3}]};
  const selection={id:"technical",label:"Technical"};
  it("distinguishes direct and subtree identity counts without changing folder badges",()=>{
    const direct=renderToStaticMarkup(<FolderScopeSelector tree={tree} selection={selection} includeSubfolders={false} onChange={vi.fn()}/>);
    expect(direct).toContain("1 document identity in scope");expect(direct).not.toContain("checked");
    const recursive=renderToStaticMarkup(<FolderScopeSelector tree={tree} selection={selection} includeSubfolders onChange={vi.fn()}/>);
    expect(recursive).toContain("6 document identities in scope");expect(recursive).toContain("checked");
    expect(renderToStaticMarkup(<FolderScopeSelector tree={tree} selection={allDocuments} includeSubfolders={false} onChange={vi.fn()}/>)).toBe("");
  });
});
