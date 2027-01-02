import {describe,expect,it} from "vitest";
import {folderSubtreeCount,folderSubtreeIds,hasLaboratoryFolderTemplate,laboratoryFolderTemplate,orderedFolders,type FolderNode} from "./library-tree";
const node=(id:string,name:string,parentFolderId:string|null=null,documentCount=0):FolderNode=>({id,name,parentFolderId,documentCount});
describe("library folder hierarchy",()=>{
  it("keeps roots and nested sibling order stable, with direct identity counts and full paths",()=>{
    const folders=[node("child2","Post-analytical","tech",2),node("tech","Technical",null,1),node("admin","Administrative"),node("child1","Analytical","tech",4)];
    expect(orderedFolders(folders).map(({id,depth,path,documentCount})=>({id,depth,path,documentCount}))).toEqual([
      {id:"admin",depth:0,path:"Administrative",documentCount:0},{id:"tech",depth:0,path:"Technical",documentCount:1},
      {id:"child1",depth:1,path:"Technical / Analytical",documentCount:4},{id:"child2",depth:1,path:"Technical / Post-analytical",documentCount:2},
    ]);
  });
  it("renders orphaned and cyclic nodes at most once without recursion failure",()=>{
    const folders=[node("a","A","b"),node("b","B","a"),node("c","C","missing")];
    expect(orderedFolders(folders).map(f=>f.id).sort()).toEqual(["a","b","c"]);
  });
  it("offers the additive template only until its exact hierarchy exists",()=>{
    const folders=laboratoryFolderTemplate.flatMap(({name,children})=>[node(name,name.toLowerCase()),...children.map(child=>node(child,child,name))]);
    expect(folders).toHaveLength(10);expect(hasLaboratoryFolderTemplate(folders)).toBe(true);
    expect(hasLaboratoryFolderTemplate(folders.filter(f=>f.id!=="Analytical"))).toBe(false);
    expect(hasLaboratoryFolderTemplate(folders.map(f=>f.id==="Analytical"?{...f,parentFolderId:null}:f))).toBe(false);
  });
});

it("counts direct and nested identities once, even with corrupt cycles",()=>{
  const folders=[node("root","Technical",null,1),node("child","Analytical","root",2),node("grand","PCR","child",3),node("other","Admin",null,10)];
  expect([...folderSubtreeIds(folders,"root")].sort()).toEqual(["child","grand","root"]);
  expect(folderSubtreeCount(folders,"root")).toBe(6);
  expect(folderSubtreeCount(folders,"child")).toBe(5);
  expect(folderSubtreeCount(folders,"missing")).toBe(0);
  expect(folderSubtreeCount([node("a","A","b",1),node("b","B","a",2)],"a")).toBe(3);
});
