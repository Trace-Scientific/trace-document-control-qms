import React from "react";
import {renderToStaticMarkup} from "react-dom/server";
import {afterEach,beforeEach,describe,it,expect,vi} from "vitest";
import {DraftFolderField} from "./draft-folder-field";
import {DraftAttachmentPicker,parseAttachmentDraftPage} from "./draft-attachment-picker";
import {ControlledFiles} from "./controlled-files";
const row={id:"draft-1",documentNumber:"SOP-1",title:"Synthetic draft",revisionLabel:"0.1",status:"DRAFT",lockVersion:0};
describe("initial filing and bounded file attachment workflow",()=>{
  beforeEach(()=>vi.stubGlobal("React",React));afterEach(()=>vi.unstubAllGlobals());
  it("preserves the selected folder on load without silently substituting another folder",()=>{
    const html=renderToStaticMarkup(<DraftFolderField organizationId="lab" selection={{id:"folder",label:"Technical / Analytical"}} onSelection={vi.fn()} onReady={vi.fn()} disabled={false}/>);
    expect(html).toContain('value="folder" selected=""');expect(html).toContain("Technical / Analytical (not yet verified)");
    expect(html).toContain("Loading available folders");expect(html).toContain("saved together");
  });
  it("requires an exact eligible revision and rejects malformed or duplicate candidates",()=>{
    expect(parseAttachmentDraftPage({items:[row],nextCursor:"cursor"})).toEqual({items:[row],nextCursor:"cursor"});
    for(const invalid of [{items:[{...row,status:"EFFECTIVE"}],nextCursor:null},{items:[row,row],nextCursor:null},{items:[{...row,lockVersion:-1}],nextCursor:null},
      {items:[row],nextCursor:1},{items:Array.from({length:26},(_,n)=>({...row,id:String(n)})),nextCursor:null},null])
      expect(()=>parseAttachmentDraftPage(invalid)).toThrow("Draft selection response unavailable");
    const html=renderToStaticMarkup(<DraftAttachmentPicker fileName="Synthetic file.pdf" busy={false} onAttach={vi.fn()} onCancel={vi.fn()}/>);
    expect(html).toContain("Loading eligible drafts");expect(html).toContain("Search drafts");expect(html).toContain("Synthetic file.pdf");
    expect(html).not.toContain("Attach to SOP");
  });
  it("keeps the focused exact-draft flow and read-only file permissions",()=>{
    const props={hidden:false,uploadInputRef:null,draftRevision:0,targetDraft:{id:"draft",documentNumber:"SOP-1",title:"Synthetic",revisionLabel:"0.1"},onReturnToDraft:vi.fn(),onAttachmentChanged:vi.fn()};
    const focused=renderToStaticMarkup(<ControlledFiles {...props} canCreate/>);
    expect(focused).toContain("SOP-1 v0.1");expect(focused).toContain("Return to draft");
    const reader=renderToStaticMarkup(<ControlledFiles {...props} targetDraft={null} canCreate={false}/>);
    expect(reader).not.toContain("Upload file");expect(reader).not.toContain("Choose draft");
  });
});
