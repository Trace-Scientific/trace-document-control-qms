/** Folder counts refer to document identities, not individual revisions. */
export type FolderNode={id:string;parentFolderId:string|null;name:string;documentCount:number};
export type FolderTree={folders:FolderNode[];totalDocuments:number;unfiledDocuments:number};
export type FolderSelection={id:string;label:string};
export const allDocuments:FolderSelection={id:"",label:"All documents"};
export const unfiledDocuments:FolderSelection={id:"unfiled",label:"Unfiled"};
export const laboratoryFolderTemplate=[
  {name:"Administrative",children:[]},
  {name:"Technical",children:["Pre-analytical","Analytical","Post-analytical"]},
  {name:"Validations",children:[]},
  {name:"Quality Assurance",children:[]},
  {name:"Safety",children:[]},
  {name:"Regulatory and Accreditation",children:[]},
  {name:"Forms and Templates",children:[]},
] as const;

/** Flatten the hierarchy in sibling-name order without unbounded recursive calls.
 * Corrupt or orphaned nodes cannot disappear or cause an infinite render. */
export function orderedFolders(folders:readonly FolderNode[]){
  const children=new Map<string|null,FolderNode[]>();
  const ids=new Set(folders.map(f=>f.id));
  for(const f of folders){
    const parent=f.parentFolderId&&ids.has(f.parentFolderId)?f.parentFolderId:null;
    const group=children.get(parent)??[];group.push(f);children.set(parent,group);
  }
  for(const group of children.values())group.sort((a,b)=>a.name.localeCompare(b.name)||a.id.localeCompare(b.id));
  const visited=new Set<string>(),result:(FolderNode&{depth:number;path:string})[]=[];
  function walk(roots:FolderNode[]){
    const stack=roots.slice().reverse().map(f=>({f,depth:0,parentPath:""}));
    while(stack.length){
      const {f,depth,parentPath}=stack.pop()!;
      if(visited.has(f.id))continue;visited.add(f.id);
      const path=parentPath?parentPath+" / "+f.name:f.name;
      result.push({...f,depth,path});
      for(const child of (children.get(f.id)??[]).slice().reverse())stack.push({f:child,depth:depth+1,parentPath:path});
    }
  }
  walk(children.get(null)??[]);
  walk(folders.filter(f=>!visited.has(f.id)));
  return result;
}

export function hasLaboratoryFolderTemplate(folders:readonly FolderNode[]){
  const find=(name:string,parentFolderId:string|null)=>folders.find(f=>f.parentFolderId===parentFolderId&&f.name.trim().toLowerCase()===name.toLowerCase());
  return laboratoryFolderTemplate.every(node=>{
    const parent=find(node.name,null);
    return parent&&node.children.every(name=>find(name,parent.id));
  });
}

/** Exactly one tenant's selected root plus descendants; cycles cannot inflate counts. */
export function folderSubtreeIds(folders:readonly Pick<FolderNode,"id"|"parentFolderId">[],rootId:string){
  if(!folders.some(folder=>folder.id===rootId))return new Set<string>();
  const children=new Map<string,string[]>();
  for(const folder of folders){
    if(!folder.parentFolderId)continue;
    const list=children.get(folder.parentFolderId)??[];
    list.push(folder.id);children.set(folder.parentFolderId,list);
  }
  const visited=new Set<string>(),pending=[rootId];
  while(pending.length){
    const id=pending.pop()!;
    if(visited.has(id))continue;
    visited.add(id);
    for(const child of children.get(id)??[])pending.push(child);
  }
  return visited;
}
export function folderSubtreeCount(folders:readonly FolderNode[],rootId:string) {
  const ids=folderSubtreeIds(folders,rootId);
  return folders.reduce((count,folder)=>count+(ids.has(folder.id)?folder.documentCount:0),0);
}
