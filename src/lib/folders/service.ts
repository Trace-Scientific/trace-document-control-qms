import { requireAuthorization, type AuthorizationContext } from "../security/authorization";

import {folderFilingPageSize,type FolderFilingInput,type FolderFilingPage,type FolderPlacementItem,type DocumentPlacementObservation} from "./filing";
import type {FolderNode,FolderTree} from "./library-tree";
export type {FolderNode} from "./library-tree";
export interface FolderDocument { documentId: string; documentNumber: string; title: string; folderId: string | null; }
export interface FolderStore {
  list(organizationId: string): Promise<{ folders: FolderNode[]; documents: FolderDocument[] }>;
  tree(organizationId:string):Promise<FolderTree>;
  placement(organizationId:string,documentId:string):Promise<DocumentPlacementObservation|null>;
  filingPage(organizationId:string,input:FolderFilingInput):Promise<FolderFilingPage>;
  placeDocuments(input:{organizationId:string;documents:FolderPlacementItem[];folderId:string|null;reason:string;actorUserId:string;occurredAt:Date}):Promise<{changed:number;unchanged:number}>;
  ensureLaboratoryFolders(input:{organizationId:string;actorUserId:string;occurredAt:Date}):Promise<{created:number;reused:number}>;
  createFolder(input: { organizationId: string; parentFolderId: string | null; name: string; actorUserId: string; occurredAt: Date }): Promise<{ id: string }>;
  renameFolder(input: { organizationId: string; folderId: string; name: string; actorUserId: string; occurredAt: Date }): Promise<void>;
  moveFolder(input: { organizationId: string; folderId: string; parentFolderId: string | null; actorUserId: string; occurredAt: Date }): Promise<void>;
  deleteFolder(input: { organizationId: string; folderId: string; actorUserId: string; occurredAt: Date }): Promise<void>;
  placeDocument(input: { organizationId: string; documentId: string; folderId: string | null; actorUserId: string; occurredAt: Date }): Promise<void>;
}

export class FolderHierarchyService {
  constructor(private readonly store: FolderStore, private readonly clock: () => Date = () => new Date()) {}

  async list(context: AuthorizationContext, organizationId: string) {
    requireAuthorization(context, { organizationId, permission: "document.read" });
    return this.store.list(organizationId);
  }

  async tree(context:AuthorizationContext,organizationId:string){
    requireAuthorization(context,{organizationId,permission:"document.read"});
    return this.store.tree(organizationId);
  }

  async placement(context:AuthorizationContext,organizationId:string,documentId:string){
    requireAuthorization(context,{organizationId,permission:"document.read"});
    const observation=await this.store.placement(organizationId,documentId);
    if(!observation)throw new Error("Access denied");
    return observation;
  }

  async filingPage(context:AuthorizationContext,organizationId:string,input:FolderFilingInput){
    requireAuthorization(context,{organizationId,permission:"document.read"});
    return this.store.filingPage(organizationId,input);
  }

  async placeDocuments(context:AuthorizationContext,input:{organizationId:string;documents:FolderPlacementItem[];folderId:string|null;reason:string}){
    requireAuthorization(context,{organizationId:input.organizationId,permission:"document.read"});
    requireAuthorization(context,{organizationId:input.organizationId,permission:"document.create"});
    if(input.documents.length<1||input.documents.length>folderFilingPageSize||new Set(input.documents.map(row=>row.documentId.toLowerCase())).size!==input.documents.length)
      throw new FolderValidationError("Select between 1 and 50 distinct documents");
    const reason=input.reason.trim();
    if(!reason||reason.length>500)throw new FolderValidationError("Enter a reason for this filing change");
    return this.store.placeDocuments({...input,reason,actorUserId:context.userId,occurredAt:this.clock()});
  }

  async ensureLaboratoryFolders(context:AuthorizationContext,organizationId:string){
    requireAuthorization(context,{organizationId,permission:"document.read"});
    requireAuthorization(context,{organizationId,permission:"document.create"});
    return this.store.ensureLaboratoryFolders({organizationId,actorUserId:context.userId,occurredAt:this.clock()});
  }

  async create(context: AuthorizationContext, input: { organizationId: string; parentFolderId: string | null; name: string }) {
    requireAuthorization(context, { organizationId: input.organizationId, permission: "document.create" });
    const name = validateName(input.name);
    return this.store.createFolder({ ...input, name, actorUserId: context.userId, occurredAt: this.clock() });
  }

  async rename(context: AuthorizationContext, input: { organizationId: string; folderId: string; name: string }) {
    requireAuthorization(context, { organizationId: input.organizationId, permission: "document.create" });
    await this.store.renameFolder({ ...input, name: validateName(input.name), actorUserId: context.userId, occurredAt: this.clock() });
  }

  async move(context: AuthorizationContext, input: { organizationId: string; folderId: string; parentFolderId: string | null }) {
    requireAuthorization(context, { organizationId: input.organizationId, permission: "document.create" });
    await this.store.moveFolder({ ...input, actorUserId: context.userId, occurredAt: this.clock() });
  }

  async delete(context: AuthorizationContext, input: { organizationId: string; folderId: string }) {
    requireAuthorization(context, { organizationId: input.organizationId, permission: "document.create" });
    await this.store.deleteFolder({ ...input, actorUserId: context.userId, occurredAt: this.clock() });
  }

  async place(context: AuthorizationContext, input: { organizationId: string; documentId: string; folderId: string | null }) {
    requireAuthorization(context, { organizationId: input.organizationId, permission: "document.create" });
    await this.store.placeDocument({ ...input, actorUserId: context.userId, occurredAt: this.clock() });
  }
}

function validateName(value: string) {
  const name = value.trim();
  if (!name || name.length > 120) throw new FolderValidationError("Folder name must contain 1 to 120 characters");
  return name;
}

export class FolderValidationError extends Error {}