"use client";

import {useEffect,useState} from "react";
import {equipmentFilters,loadEquipmentPage,readExactEquipment,lastEquipmentPage,type EquipmentPage} from "@/lib/equipment/register-scope";
import type {EquipmentWorklistItem} from "@/lib/equipment/worklist";

/** Read an explicit record, never silently substitute another instrument. */
export function useEquipmentSelection(selected:string,canManage:boolean,nonRetired:boolean,revision:number){
 const [externalRevision,setExternalRevision]=useState(0);
 useEffect(()=>{
  function changed(event:Event){if((event as CustomEvent<{equipmentId?:string}>).detail?.equipmentId===selected)setExternalRevision(n=>n+1);}
  window.addEventListener("qms:equipment-changed",changed);return()=>window.removeEventListener("qms:equipment-changed",changed);
 },[selected]);
 const key=JSON.stringify([selected,canManage,nonRetired,revision,externalRevision]);
 const [result,setResult]=useState<{key:string;item:EquipmentWorklistItem|null;canManage:boolean;error:string}|null>(null);
 useEffect(()=>{
  if(!selected)return;
  const controller=new AbortController();
  void readExactEquipment(selected,canManage,controller.signal).then(data=>{
   const item=nonRetired&&data.item?.status==="RETIRED"?null:data.item;
   if(!controller.signal.aborted)setResult({key,item,canManage:data.canManage,error:item?"":"The selected equipment is unavailable for this workflow."});
  }).catch(()=>{
   if(!controller.signal.aborted)setResult({key,item:null,canManage:false,error:"Unable to load the selected equipment."});
  });
  return()=>controller.abort();
 },[selected,canManage,nonRetired,key]);
 const current=result?.key===key?result:null;
 return {item:current?.item??null,canManage:current?.canManage===true,error:current?.error??"",loading:Boolean(selected&&!current),priorAuthorizedSelection:result?.item?.id===selected&&result.canManage};
}
export function EquipmentPicker({selected,selection,onSelect,onRefresh,canManage,nonRetired=false,disabled=false,revision=0}:{
 selected:string;selection:ReturnType<typeof useEquipmentSelection>;onSelect:(id:string)=>void;onRefresh:()=>void;canManage:boolean;nonRetired?:boolean;disabled?:boolean;revision?:number;
}){
 const [choosing,setChoosing]=useState(!selected),[draft,setDraft]=useState(""),[query,setQuery]=useState(""),[page,setPage]=useState(1),[attempt,setAttempt]=useState(0);
 const key=JSON.stringify([query,page,canManage,nonRetired,revision,attempt]);
 const [result,setResult]=useState<{key:string;data:EquipmentPage|null}|null>(null);
 useEffect(()=>{
  if(!choosing)return;
  const controller=new AbortController();
  void loadEquipmentPage(equipmentFilters.parse({query,status:nonRetired?"NON_RETIRED":""}),page,canManage,controller.signal).then(data=>{
   if(!controller.signal.aborted){if(page>lastEquipmentPage(data.total)){setPage(lastEquipmentPage(data.total));return;}setResult({key,data});}
  }).catch(()=>{if(!controller.signal.aborted)setResult({key,data:null});});
  return()=>controller.abort();
 },[choosing,query,page,canManage,nonRetired,key]);
 const current=result?.key===key?result:null,data=current?.data;
 return <div className="equipment-form-span form-stack">
  <strong>Equipment</strong>
  {selection.loading&&<p role="status">Loading selected equipment…</p>}
  {selection.error&&<p role="alert">{selection.error} <button type="button" disabled={disabled} onClick={onRefresh}>Retry selected equipment</button></p>}
  {selection.item&&<p>{selection.item.equipmentNumber} — {selection.item.name}</p>}
  {!choosing&&<button type="button" className="secondary-button" disabled={disabled} onClick={()=>{setChoosing(true);setAttempt(n=>n+1);}}>Choose equipment</button>}
  {choosing&&<>
   <div className="module-action-row"><label>Search equipment<input maxLength={200} value={draft} disabled={disabled} onChange={e=>setDraft(e.target.value)} onKeyDown={e=>{if(e.key==="Enter"){e.preventDefault();setQuery(draft.trim());setPage(1);setAttempt(n=>n+1);}}}/></label>
   <button type="button" disabled={disabled} onClick={()=>{setQuery(draft.trim());setPage(1);setAttempt(n=>n+1);}}>Search</button>
   {selected&&<button type="button" disabled={disabled} onClick={()=>setChoosing(false)}>Cancel selection</button>}</div>
   {!current&&<p role="status">Loading equipment choices…</p>}
   {current&&!data&&<p role="alert">Equipment choices unavailable. <button type="button" disabled={disabled} onClick={()=>setAttempt(n=>n+1)}>Retry</button></p>}
   {data&&<><label>Choose an instrument<select value="" disabled={disabled||!data.rows.length} onChange={e=>{if(e.target.value){onSelect(e.target.value);setChoosing(false);}}}>
    <option value="" disabled>{data.rows.length?"Select equipment":"No matching equipment"}</option>
    {data.rows.map(item=><option key={item.id} value={item.id}>{item.equipmentNumber} — {item.name}</option>)}
   </select></label><div className="module-action-row"><button type="button" disabled={disabled||page===1} onClick={()=>setPage(n=>n-1)}>Previous</button><span>Page {page} · {data.total} matching</span><button type="button" disabled={disabled||!data.hasMore||page>=lastEquipmentPage(data.total)} onClick={()=>setPage(n=>n+1)}>Next</button></div></>}
  </>}
 </div>;
}
