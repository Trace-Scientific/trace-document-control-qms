import {describe,expect,it,vi} from "vitest";
import {createHash} from "node:crypto";
import type {AuthorizationContext} from "../security/authorization";
import {documentLibraryParams,documentLibraryScope} from "./library-scope";
import {documentRegisterLimit,DocumentRegisterError,exportDocumentRegister,renderDocumentRegister} from "./register-export";
const {transaction,queryRaw,audit}=vi.hoisted(()=>({transaction:vi.fn(),queryRaw:vi.fn(),audit:vi.fn()}));
vi.mock("../db",()=>({db:{$transaction:transaction}}));
const org="00000000-0000-4000-8000-000000000001",folder="00000000-0000-4000-8000-000000000002",parent="00000000-0000-4000-8000-000000000003";
const when=new Date("2026-12-31T12:00:00Z");
const folders=[{id:folder,parentFolderId:parent,name:"Analytical"},{id:parent,parentFolderId:null,name:"Technical"}];
const row={id:"revision",documentId:"identity",documentNumber:"SOP-001",title:'=HYPERLINK("example.invalid")',type:"Procedure",owner:"Synthetic Reviewer",versionNumber:2,revisionLabel:"2.0",status:"EFFECTIVE" as const,effectiveAt:when,reviewDueAt:null,createdAt:when,folderId:folder};
const context:AuthorizationContext={organizationId:org,userId:"user",userState:"ACTIVE",grants:["document.read","report.export"].map(permission=>({permission,scopeType:"ORGANIZATION",scopeId:null}))};

describe("document register scope",()=>{
  it("uses exact folder, linked identity, status and literal search; excludes cursor and limit",()=>{
    const params=documentLibraryParams({query:" 100%_ ",filter:"EFFECTIVE",folderId:folder,documentId:org});
    expect(documentLibraryScope.strict().parse(Object.fromEntries(params))).toEqual({query:"100%_",status:"EFFECTIVE",folderId:folder,documentId:org});
    expect(documentLibraryParams({query:" ",filter:"ALL",folderId:"",documentId:""}).toString()).toBe("");
    expect(documentLibraryScope.strict().safeParse({cursor:"unexpected"}).success).toBe(false);
  });
  it("preserves exact revision metadata, nested placement and neutralizes spreadsheet formula cells",()=>{
    const csv=renderDocumentRegister([row,{...row,id:"revision2",folderId:null}],folders,{},when);
    expect(csv).toContain('"Technical / Analytical"');expect(csv).toContain('"Unfiled"');
    expect(csv).toContain('"\'=HYPERLINK(""example.invalid"")"');
    expect(csv).toContain('"Revision count","2"');expect(csv).toContain('"2026-12-31T12:00:00.000Z"');
    expect(renderDocumentRegister([],folders,{folderId:folder},when)).toContain('"Folder scope (direct placement)","Technical / Analytical"');
  });
  it("refuses an incomplete, missing-folder, or over-limit report rather than silently truncating",()=>{
    expect(()=>renderDocumentRegister([],folders,{folderId:org},when)).toThrow(DocumentRegisterError);
    expect(()=>renderDocumentRegister([{...row,folderId:org}],folders,{},when)).toThrow(DocumentRegisterError);
    expect(()=>renderDocumentRegister([{...row,folderId:undefined}],folders,{},when)).toThrow(DocumentRegisterError);
    expect(()=>renderDocumentRegister(Array(documentRegisterLimit+1).fill(row),folders,{},when)).toThrow("5,000");
  });
  it("requires both organization-wide permissions and same tenant before opening a transaction",async()=>{
    transaction.mockClear();
    for(const grants of [[],context.grants.slice(0,1),context.grants.slice(1),context.grants.map(g=>({...g,scopeType:"SITE" as const,scopeId:folder}))]){
      await expect(exportDocumentRegister({...context,grants},{organizationId:org,scope:{}})).rejects.toThrow("Access denied");
    }
    await expect(exportDocumentRegister(context,{organizationId:folder,scope:{}})).rejects.toThrow("Access denied");
    expect(transaction).not.toHaveBeenCalled();
  });
  it("uses a consistent bounded database observation and audits the actual output hash",async()=>{
    queryRaw.mockReset().mockResolvedValueOnce([{observedAt:when}]).mockResolvedValueOnce(folders).mockResolvedValueOnce([row]);
    audit.mockReset().mockResolvedValue({});
    transaction.mockImplementation(callback=>callback({$queryRaw:queryRaw,auditEvent:{create:audit}}));
    const result=await exportDocumentRegister(context,{organizationId:org,scope:{folderId:folder,query:" SOP ",status:"EFFECTIVE"}});
    expect(transaction.mock.calls.at(-1)?.[1]).toEqual({isolationLevel:"RepeatableRead"});
    expect(queryRaw.mock.calls[2][0].values).toEqual([org,"EFFECTIVE",folder,"SOP","SOP","SOP",documentRegisterLimit+1]);
    expect(result.sha256).toBe(createHash("sha256").update(result.csv).digest("hex"));
    expect(audit).toHaveBeenCalledWith({data:expect.objectContaining({actorUserId:"user",organizationId:org,action:"DOCUMENT_REGISTER_EXPORTED",newHash:result.sha256,metadata:expect.objectContaining({folderId:folder,rowCount:1,query:"SOP",status:"EFFECTIVE",sha256:result.sha256})})});
  });
  it("does not return bytes if append-only audit fails",async()=>{
    queryRaw.mockReset().mockResolvedValueOnce([{observedAt:when}]).mockResolvedValueOnce(folders).mockResolvedValueOnce([row]);
    audit.mockReset().mockRejectedValue(new Error("Audit failed"));
    await expect(exportDocumentRegister(context,{organizationId:org,scope:{}})).rejects.toThrow("Audit failed");
  });
});
