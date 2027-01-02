import {describe,it,expect} from "vitest";
import {folderFilingInput,folderPlacementInput} from "./filing";
const id="abcdef01-1234-4123-8123-abcdef012345";
const other="abcdef01-1234-4123-8123-abcdef012346";
const base={operation:"PLACE_DOCUMENTS",folderId:other,documents:[{documentId:id,expectedFolderId:null}],reason:"  initial filing  "};
describe("bounded filing inputs",()=>{
  it("normalizes UUIDs, trims literal search and requires a bounded page",()=>{
    expect(folderFilingInput.parse({query:"  100%_ ",folderId:id.toUpperCase(),page:"2"})).toEqual({query:"100%_",folderId:id,page:2});
    expect(folderFilingInput.parse({folderId:"unfiled"})).toEqual({query:"",folderId:"unfiled",page:1});
    for(const input of [{page:"0"},{page:"100001"},{page:"1e2"},{page:"01"},{folderId:"foreign"},{organizationId:id},{query:"a".repeat(201)}])
      expect(folderFilingInput.safeParse(input).success).toBe(false);
  });
  it("requires exact observed placement, distinct canonical IDs and an audit reason",()=>{
    expect(folderPlacementInput.parse({...base,documents:[{documentId:id.toUpperCase(),expectedFolderId:null}]})).toMatchObject({documents:base.documents,reason:"initial filing"});
    for(const input of [{...base,reason:" "},{...base,documents:[]},{...base,documents:[{documentId:id}]},
      {...base,documents:[...base.documents,{documentId:id.toUpperCase(),expectedFolderId:other}]},
      {...base,documents:Array.from({length:51},(_,n)=>({documentId:"00000000-0000-4000-8000-"+String(n).padStart(12,"0"),expectedFolderId:null}))},{...base,organizationId:id}])
      expect(folderPlacementInput.safeParse(input).success).toBe(false);
  });
});
