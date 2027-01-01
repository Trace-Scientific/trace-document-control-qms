import { describe, expect, it } from "vitest";
import { FolderHierarchyService, FolderValidationError, type FolderStore } from "./service";
import type { AuthorizationContext } from "../security/authorization";

const context: AuthorizationContext = {
  userId: "22222222-2222-4222-8222-222222222222",
  organizationId: "11111111-1111-4111-8111-111111111111",
  userState: "ACTIVE",
  grants: [
    { permission: "document.read", scopeType: "ORGANIZATION", scopeId: null },
    { permission: "document.create", scopeType: "ORGANIZATION", scopeId: null },
  ],
};

function store(): FolderStore {
  return {
    async list() { return { folders: [], documents: [] }; },
    async placement(){return null;},
    async filingPage(){return {rows:[],total:0,page:1,pageSize:50,hasMore:false,observedAt:"2026-12-31T00:00:00Z"};},
    async placeDocuments(){return {changed:1,unchanged:0};},
    async tree(){return {folders:[],totalDocuments:0,unfiledDocuments:0};},
    async ensureLaboratoryFolders(){return {created:10,reused:0};},
    async createFolder() { return { id: "33333333-3333-4333-8333-333333333333" }; },
    async renameFolder() {},
    async moveFolder() {},
    async deleteFolder() {},
    async placeDocument() {},
  };
}

describe("FolderHierarchyService", () => {
  it("binds creation to the authorized tenant and actor", async () => {
    let captured: unknown;
    const custom: FolderStore = { ...store(), async createFolder(input) { captured = input; return { id: "33333333-3333-4333-8333-333333333333" }; } };
    const service = new FolderHierarchyService(custom, () => new Date("2026-09-07T01:00:00Z"));
    await service.create(context, { organizationId: context.organizationId, parentFolderId: null, name: " Policies " });
    expect(captured).toMatchObject({ organizationId: context.organizationId, actorUserId: context.userId, name: "Policies" });
  });

  it("binds folder moves to the authenticated actor", async () => {
    let captured: unknown;
    const custom: FolderStore = { ...store(), async moveFolder(input) { captured = input; } };
    const service = new FolderHierarchyService(custom, () => new Date("2026-09-07T01:00:00Z"));
    await service.move(context, { organizationId: context.organizationId, folderId: "33333333-3333-4333-8333-333333333333", parentFolderId: null });
    expect(captured).toMatchObject({ organizationId: context.organizationId, actorUserId: context.userId, parentFolderId: null });
  });

  it("requires document.create for mutations", async () => {
    const service = new FolderHierarchyService(store());
    const noCreate: AuthorizationContext = { ...context, grants: [{ permission: "document.read", scopeType: "ORGANIZATION", scopeId: null }] };
    await expect(service.create(noCreate, { organizationId: context.organizationId, parentFolderId: null, name: "Policies" })).rejects.toThrow("Access denied");
    await expect(service.delete(noCreate, { organizationId: context.organizationId, folderId: "33333333-3333-4333-8333-333333333333" })).rejects.toThrow("Access denied");
  });

  it("rejects blank folder names", async () => {
    const service = new FolderHierarchyService(store());
    await expect(service.create(context, { organizationId: context.organizationId, parentFolderId: null, name: "   " })).rejects.toBeInstanceOf(FolderValidationError);
  });
  it("authorizes the minimized tree separately and binds starter setup to the authorized tenant and actor",async()=>{
    let captured:unknown;
    const svc=new FolderHierarchyService({...store(),async ensureLaboratoryFolders(input){captured=input;return {created:3,reused:7};}},()=>new Date("2026-12-31T00:00:00Z"));
    const reader={...context,grants:context.grants.filter(g=>g.permission==="document.read")};
    expect(await svc.tree(reader,context.organizationId)).toMatchObject({totalDocuments:0});
    await expect(svc.tree(reader,"other")).rejects.toThrow("Access denied");
    await expect(svc.ensureLaboratoryFolders(reader,context.organizationId)).rejects.toThrow("Access denied");
    await expect(svc.ensureLaboratoryFolders(context,"other")).rejects.toThrow("Access denied");
    expect(await svc.ensureLaboratoryFolders(context,context.organizationId)).toEqual({created:3,reused:7});
    expect(captured).toMatchObject({organizationId:context.organizationId,actorUserId:context.userId,occurredAt:new Date("2026-12-31T00:00:00Z")});
  });
  it("allows explicit unfiling only with document-create authority",async()=>{
    let captured:unknown;
    const svc=new FolderHierarchyService({...store(),async placeDocument(input){captured=input;}});
    const input={organizationId:context.organizationId,documentId:"33333333-3333-4333-8333-333333333333",folderId:null};
    await expect(svc.place({...context,grants:context.grants.slice(0,1)},input)).rejects.toThrow("Access denied");
    await svc.place(context,input);expect(captured).toMatchObject({...input,actorUserId:context.userId});
  });

  it("requires both organization grants, binds bulk actor and prevents invalid service-level selections",async()=>{
    let called:unknown;
    const svc=new FolderHierarchyService({...store(),async placeDocuments(input){called=input;return {changed:1,unchanged:0};}},()=>new Date("2026-12-31T00:00:00Z"));
    const input={organizationId:context.organizationId,documents:[{documentId:"33333333-3333-4333-8333-333333333333",expectedFolderId:null}],folderId:null,reason:"  filing review "};
    for(const grants of [context.grants.slice(0,1),context.grants.slice(1),[]])
      await expect(svc.placeDocuments({...context,grants},input)).rejects.toThrow("Access denied");
    await expect(svc.placeDocuments(context,{...input,organizationId:"other"})).rejects.toThrow("Access denied");
    await expect(svc.placeDocuments(context,{...input,documents:[...input.documents,...input.documents]})).rejects.toBeInstanceOf(FolderValidationError);
    await expect(svc.placeDocuments(context,{...input,reason:" "})).rejects.toBeInstanceOf(FolderValidationError);
    await expect(svc.filingPage({...context,grants:[]},context.organizationId,{query:"",page:1})).rejects.toThrow("Access denied");
    expect(called).toBeUndefined();
    await svc.placeDocuments(context,input);
    expect(called).toMatchObject({...input,reason:"filing review",actorUserId:context.userId,occurredAt:new Date("2026-12-31T00:00:00Z")});
  });
});


it("reads only the exact authorized document placement and does not require create permission",async()=>{
  const documentId="33333333-3333-4333-8333-333333333333";
  const calls:unknown[][]=[];
  const service=new FolderHierarchyService({...store(),async placement(organizationId,id){
    calls.push([organizationId,id]);return id===documentId?{documentId,folderId:null,folders:[]}:null;
  }});
  const reader={...context,grants:context.grants.slice(0,1)};
  expect(await service.placement(reader,context.organizationId,documentId)).toEqual({documentId,folderId:null,folders:[]});
  await expect(service.placement({...reader,grants:[]},context.organizationId,documentId)).rejects.toThrow("Access denied");
  await expect(service.placement(reader,"other",documentId)).rejects.toThrow("Access denied");
  expect(calls).toEqual([[context.organizationId,documentId]]);
  await expect(service.placement(reader,context.organizationId,"missing")).rejects.toThrow("Access denied");
});
