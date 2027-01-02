import {describe,expect,it} from "vitest";
import {documentPlacementCommand,verifyDocumentPlacement} from "./document-folder-detail";
const documentId="11111111-1111-4111-8111-111111111111",folderId="22222222-2222-4222-8222-222222222222",otherId="33333333-3333-4333-8333-333333333333";
const observation={documentId,folderId,folders:[{id:folderId,label:"Technical / Analytical"},{id:otherId,label:"Administrative"}]};
describe("exact document folder detail",()=>{
  it("requires the exact identity and verifies the current folder path",()=>{
    expect(verifyDocumentPlacement(observation,documentId)).toEqual(observation);
    for(const data of [null,{...observation,documentId:otherId},{...observation,folderId:"missing"},{...observation,folderId:undefined},{...observation,folders:[...observation.folders,observation.folders[0]]}])
      expect(()=>verifyDocumentPlacement(data,documentId)).toThrow("could not be verified");
    expect(verifyDocumentPlacement({...observation,folderId:null},documentId).folderId).toBeNull();
  });
  it("submits the exact identity and observed previous placement with an audited reason",()=>{
    expect(documentPlacementCommand(observation,otherId,"  File technical workflow under administration  ")).toEqual({operation:"PLACE_DOCUMENTS",folderId:otherId,documents:[{documentId,expectedFolderId:folderId}],reason:"File technical workflow under administration"});
    expect(documentPlacementCommand(observation,"unfiled","Reclassify")?.folderId).toBeNull();
    expect(documentPlacementCommand({...observation,folderId:null},otherId,"Initial classification")?.documents[0].expectedFolderId).toBeNull();
  });
  it("does not submit an unchanged, unknown or unreviewed placement",()=>{
    for(const [destination,reason] of [[folderId,"Reason"],["missing","Reason"],["","Reason"],[otherId," "],[otherId,"a".repeat(501)]])
      expect(documentPlacementCommand(observation,destination,reason)).toBeNull();
  });
});
