"use client";
import Link from "next/link";
import { type Ref,useEffect,useRef,useState } from "react";
import { type EquipmentEvidenceType } from "@/lib/equipment/workspace-selection";
import type { EquipmentStatus } from "@/lib/equipment/equipment";
import type { EquipmentWorklistItem } from "@/lib/equipment/worklist";
import {readExactEquipment,equipmentFilters,verifyEquipmentHistory,lastEquipmentPage,type EquipmentHistoryPage} from "@/lib/equipment/register-scope";
import { submitWorkspaceChange } from "@/lib/workspace-submission";
import { EquipmentAssignmentPanel } from "./equipment-assignment-panel";
import { EquipmentRecallPanel } from "./equipment-recall-panel";
import { EquipmentRegister } from "./equipment-register";
import { GovernedEvidenceFilePicker } from "./governed-evidence-file-picker";

const transitions:Record<EquipmentStatus,EquipmentStatus[]>={PLANNED:["ACTIVE","RETIRED"],ACTIVE:["OUT_OF_SERVICE","RETIRED"],OUT_OF_SERVICE:["ACTIVE","RETIRED"],RETIRED:[]};

export function EquipmentManagementWorkspace({ canManage, onReviewHolds, onRecordEvidence, registerHeadingRef,initialEquipmentId,focusRecord=true }: {
 registerHeadingRef?: Ref<HTMLHeadingElement>;
 initialEquipmentId?:string;
 focusRecord?:boolean;
 canManage: boolean;
 today: string;
 onReviewHolds: (id: string, holdId?: string) => void;
 onRecordEvidence?: (id: string, type: EquipmentEvidenceType) => void;
}){
 const [error,setError]=useState("");
 const [selected,setSelected]=useState(initialEquipmentId??""),[description,setDescription]=useState(""),[provider,setProvider]=useState(""),[outcome,setOutcome]=useState("COMPLETED"),[message,setMessage]=useState(""),[serviceEvidenceFileId,setServiceEvidenceFileId]=useState("");
 const [equipmentNumber,setEquipmentNumber]=useState(""),[name,setName]=useState(""),[manufacturer,setManufacturer]=useState(""),[model,setModel]=useState(""),[serialNumber,setSerialNumber]=useState(""),[receivedAt,setReceivedAt]=useState("");
 const [calibrationRequired,setCalibrationRequired]=useState(false),[calibrationIntervalDays,setCalibrationIntervalDays]=useState(""),[nextCalibrationDueAt,setNextCalibrationDueAt]=useState("");
 const [maintenanceRequired,setMaintenanceRequired]=useState(false),[maintenanceIntervalDays,setMaintenanceIntervalDays]=useState(""),[nextMaintenanceDueAt,setNextMaintenanceDueAt]=useState("");
 const [registrationMessage,setRegistrationMessage]=useState("");
 const [historyResult, setHistoryResult] = useState<{ id: string; revision:number; page:number; data:EquipmentHistoryPage|null } | null>(null);
 const [historyPage,setHistoryPage]=useState(1);
 const [historyRevision, setHistoryRevision] = useState(0);
 const [qualificationSummary,setQualificationSummary]=useState(""),[qualificationFileId,setQualificationFileId]=useState(""),[operationsMessage,setOperationsMessage]=useState("");
 const [targetStatus,setTargetStatus]=useState<EquipmentStatus|"">(""),[lifecycleReason,setLifecycleReason]=useState("");
 const [revision,setRevision]=useState(0),[detail,setDetail]=useState<{key:string;item:EquipmentWorklistItem|null;canManage:boolean;today:string}|null>(null);
 const [detailError,setDetailError]=useState<{key:string;message:string}|null>(null);
 const [historyOpen,setHistoryOpen]=useState(false);
 const [unconfirmed,setUnconfirmed]=useState(false);
 const [serviceSaving, setServiceSaving] = useState(false);
 const [serviceEvidencePending, setServiceEvidencePending] = useState(false);
 const [serviceEvidenceRevision, setServiceEvidenceRevision] = useState(0);
 const serviceInFlight = useRef(false);
 const key=JSON.stringify([selected,revision,canManage]);
 const current=detail?.key===key?detail:null;
 const selectedItem=current?.item??null,mayManage=canManage&&current?.canManage===true;
 const busy=serviceSaving||unconfirmed;
 function refresh(){
   setRevision(v=>v+1);setHistoryRevision(v=>v+1);
   // Exact detail remounts after refresh; never retain a hidden attachment selection.
   setServiceEvidenceFileId("");setServiceEvidencePending(false);setQualificationFileId("");setQualificationPending(false);
 }
 useEffect(()=>{
   if(!selected)return;
   const controller=new AbortController();
   void readExactEquipment(selected,canManage,controller.signal).then(value=>{
     if(!controller.signal.aborted)setDetail({key,...value});
   }).catch(problem=>{
     if(!controller.signal.aborted)setDetailError({key,message:problem instanceof Error?problem.message:"Unable to load equipment"});
   });
   return()=>controller.abort();
 },[selected,key,canManage]);
 const recordHeading = useRef<HTMLHeadingElement>(null);
 const recallHeading = useRef<HTMLHeadingElement>(null);
 const recallPanel = useRef<HTMLDetailsElement>(null);
 const lastFocused=useRef<{id:string;recalls:boolean}|null>(null);
 const [recordTarget, setRecordTarget] = useState<{ id: string; recalls: boolean } | null>(initialEquipmentId&&focusRecord?{id:initialEquipmentId,recalls:false}:null);
 useEffect(() => {
   if (recordTarget?.id !== selected || !selectedItem || lastFocused.current===recordTarget) return;
   lastFocused.current=recordTarget;
   if (recordTarget.recalls && recallPanel.current) {
     recallPanel.current.open = true;
     recallHeading.current?.focus();
   } else {
     recordHeading.current?.focus();
   }
 }, [recordTarget, selected, selectedItem]);
 function openEquipment(id: string, recalls = false) {
   if (serviceInFlight.current) return;
   selectEquipment(id);
   setRecordTarget({ id, recalls });
 }
 const history = historyResult?.id === selected && historyResult.revision===historyRevision&&historyResult.page===historyPage ? historyResult : null;
 function selectEquipment(equipmentId: string) {
   if (equipmentId === selected) return;
   setError("");setHistoryOpen(false);setHistoryPage(1);setHistoryRevision(v=>v+1);setRevision(v=>v+1);
   setSelected(equipmentId);
   setOperationsMessage("");
   setLifecycleReason("");
   setTargetStatus("");
   setQualificationSummary("");
   setQualificationFileId("");setQualificationPending(false);
   setDescription("");
   setProvider("");
   setOutcome("COMPLETED");
   setMessage("");
   setServiceEvidenceFileId("");
   setServiceEvidencePending(false);
 }
 useEffect(() => {
   if (!selected || !historyOpen) return;
   const controller = new AbortController();
   fetch(`/api/equipment/${selected}/history?page=${historyPage}`, { cache: "no-store", signal: controller.signal })
     .then(async response => {
       if (!response.ok) throw new Error("Equipment history unavailable");
       const data=verifyEquipmentHistory((await response.json()).data,selected,historyPage);
       if (!controller.signal.aborted){if(historyPage>lastEquipmentPage(data.total)){setHistoryPage(lastEquipmentPage(data.total));return;}setHistoryResult({id:selected,revision:historyRevision,page:historyPage,data});}
     }).catch(() => {
       if (!controller.signal.aborted) setHistoryResult({ id: selected,revision:historyRevision, page:historyPage,data: null });
     });
   return () => controller.abort();
 }, [selected, historyRevision,historyOpen,historyPage]);
 useEffect(() => {
   function onEquipmentChanged(event: Event) {
     const equipmentId = (event as CustomEvent<{ equipmentId?: string }>).detail?.equipmentId;
     if (!selected || equipmentId === selected) refresh();

   }
   window.addEventListener("qms:equipment-changed", onEquipmentChanged);
   return () => window.removeEventListener("qms:equipment-changed", onEquipmentChanged);
 }, [selected]);
 async function save(path:string,input:object,feedback:(text:string)=>void,success:string,after?:(id:string)=>void,method:"POST"|"PATCH"="POST",expectedId?:string){
   if(serviceInFlight.current||unconfirmed)return false;
   serviceInFlight.current=true;setServiceSaving(true);feedback("");
   try{
     const result=await submitWorkspaceChange(path,input,"Equipment change could not be saved.",method);
     if(result.status==="rejected"){feedback(result.message);return false;}
     if(result.status==="unconfirmed"||!equipmentFilters.safeParse({equipmentId:result.id}).success||expectedId&&result.id!==expectedId){
       setUnconfirmed(true);feedback("Unable to confirm the save. Reload and review the exact record/history before retrying.");refresh();return false;
     }
     after?.(result.id);refresh();feedback(success);return true;
   }finally{serviceInFlight.current=false;setServiceSaving(false);}
 }
 async function registerEquipment(e:React.FormEvent){
   e.preventDefault();if(!canManage||busy)return;
   const payload={equipmentNumber,name,manufacturer:manufacturer||null,model:model||null,serialNumber:serialNumber||null,receivedAt:receivedAt||null,calibrationRequired,calibrationIntervalDays:calibrationRequired&&calibrationIntervalDays?Number(calibrationIntervalDays):null,nextCalibrationDueAt:calibrationRequired&&nextCalibrationDueAt?nextCalibrationDueAt:null,maintenanceRequired,maintenanceIntervalDays:maintenanceRequired&&maintenanceIntervalDays?Number(maintenanceIntervalDays):null,nextMaintenanceDueAt:maintenanceRequired&&nextMaintenanceDueAt?nextMaintenanceDueAt:null};
   await save("/api/equipment",payload,setRegistrationMessage,"Equipment registered with governed audit history.",id=>{
     setEquipmentNumber("");setName("");setManufacturer("");setModel("");setSerialNumber("");setReceivedAt("");setCalibrationRequired(false);setCalibrationIntervalDays("");setNextCalibrationDueAt("");setMaintenanceRequired(false);setMaintenanceIntervalDays("");setNextMaintenanceDueAt("");selectEquipment(id);setRecordTarget({id,recalls:false});
   });
 }
 const [qualificationPending,setQualificationPending]=useState(false),[qualificationRevision,setQualificationRevision]=useState(0);
 async function recordQualification(e:React.FormEvent<HTMLFormElement>){
   e.preventDefault();if(!selectedItem||selectedItem.status==="RETIRED"||!mayManage||busy||!qualificationFileId||qualificationPending)return;
   if(new FormData(e.currentTarget).get("qualificationEvidenceFileId")!==qualificationFileId){setOperationsMessage("Select the supporting evidence again before recording.");return;}
   await save(`/api/equipment/${selected}/events`,{eventType:"QUALIFIED",occurredAt:new Date().toISOString(),summary:qualificationSummary,evidenceFileId:qualificationFileId},setOperationsMessage,"Qualification evidence recorded and audited.",()=>{setQualificationSummary("");setQualificationFileId("");setQualificationRevision(v=>v+1);});
 }
 async function changeLifecycle(e:React.FormEvent){
   e.preventDefault();if(!selectedItem||!mayManage||busy||!targetStatus||!transitions[selectedItem.status].includes(targetStatus))return;
   await save(`/api/equipment/${selected}`,{status:targetStatus,reason:lifecycleReason},setOperationsMessage,`Equipment lifecycle advanced to ${targetStatus}.`,()=>{setLifecycleReason("");setTargetStatus("");},"PATCH",selected);
 }
 async function recordService(e:React.FormEvent<HTMLFormElement>){
   e.preventDefault();if(!selectedItem||!mayManage||busy||selectedItem.status==="RETIRED"||!description.trim()||serviceEvidencePending)return;
   if(String(new FormData(e.currentTarget).get("serviceEvidenceFileId")??"")!==serviceEvidenceFileId){setMessage("Select the supporting evidence again before recording.");return;}
   await save(`/api/equipment/${selected}/service`,{servicedAt:new Date().toISOString(),provider,description,outcome,evidenceFileId:serviceEvidenceFileId||null},setMessage,"Service record saved and audited.",()=>{setDescription("");setProvider("");setServiceEvidenceFileId("");setServiceEvidenceRevision(v=>v+1);});
 }
 return <section className="workspace-section">
   <div className="workspace-heading"><div><p className="eyebrow">Laboratory operations</p><h2 tabIndex={-1} id="equipment-management-heading">Equipment management</h2></div></div>
   {error && <p className="status-error" role="alert">{error}</p>}
   {unconfirmed&&<div><p role="alert">A save was not confirmed. Review the exact record and reload before making another change.</p><button onClick={()=>window.location.reload()}>Reload workspace</button></div>}
   <EquipmentRegister enabled={!selected} canManage={canManage} revision={revision} headingRef={registerHeadingRef} selectionDisabled={busy}
     onSelect={openEquipment} onReviewHolds={onReviewHolds} onRecordEvidence={onRecordEvidence} onReviewRecalls={id=>openEquipment(id,true)}/>
   {selected&&<div className="module-action-row"><button type="button" disabled={serviceSaving||serviceEvidencePending||qualificationPending} onClick={()=>selectEquipment("")}>Back to equipment register</button>
     <button type="button" disabled={serviceSaving||serviceEvidencePending||qualificationPending} onClick={refresh}>Refresh exact equipment</button></div>}
   {selected&&!current&&<p role={detailError?.key===key?"alert":"status"}>{detailError?.key===key?detailError.message:"Loading exact equipment record…"}</p>}
   {selected&&current&&!selectedItem&&<p role="status">The selected equipment record is unavailable in this workspace.</p>}
   {registrationMessage&&<p role="status">{registrationMessage}</p>}
   {canManage&&!selected&&<details className="workspace-disclosure">
     <summary>Register equipment</summary>
     <div className="workspace-disclosure-content">
         <form className="card admin-form" onSubmit={registerEquipment}>
           <label>Equipment number<input required value={equipmentNumber} onChange={e=>setEquipmentNumber(e.target.value)} maxLength={80}/></label>
           <label>Equipment name<input required value={name} onChange={e=>setName(e.target.value)} maxLength={240}/></label>
           <label>Manufacturer<input value={manufacturer} onChange={e=>setManufacturer(e.target.value)} maxLength={240}/></label>
           <label>Model<input value={model} onChange={e=>setModel(e.target.value)} maxLength={240}/></label>
           <label>Serial number<input value={serialNumber} onChange={e=>setSerialNumber(e.target.value)} maxLength={240}/></label>
           <label>Received date<input type="date" value={receivedAt} onChange={e=>setReceivedAt(e.target.value)}/></label>
           <label><input type="checkbox" checked={calibrationRequired} onChange={e => setCalibrationRequired(e.target.checked)} /> Calibration required</label>
           {calibrationRequired && <>
             <label>Calibration interval (days)<input required type="number" min={1} value={calibrationIntervalDays} onChange={e => setCalibrationIntervalDays(e.target.value)} /></label>
             <label>Next calibration due<input type="date" value={nextCalibrationDueAt} onChange={e => setNextCalibrationDueAt(e.target.value)} /></label>
           </>}
           <label><input type="checkbox" checked={maintenanceRequired} onChange={e => setMaintenanceRequired(e.target.checked)} /> Maintenance required</label>
           {maintenanceRequired && <>
             <label>Maintenance interval (days)<input required type="number" min={1} value={maintenanceIntervalDays} onChange={e => setMaintenanceIntervalDays(e.target.value)} /></label>
             <label>Next maintenance due<input type="date" value={nextMaintenanceDueAt} onChange={e => setNextMaintenanceDueAt(e.target.value)} /></label>
           </>}
           <button type="submit" disabled={busy}>Register equipment</button>

         </form>
     </div>
   </details>}
   {selectedItem && <section className="card form-stack equipment-register-style" key={selectedItem.id}>
     <h3 ref={recordHeading} tabIndex={-1}>{selectedItem.equipmentNumber} — {selectedItem.name}</h3>
     <p>Observed {current?.today} UTC. Current eligibility is rechecked when saving.</p>
     <p><strong>Status</strong> {selectedItem.status.replaceAll("_", " ")} · <strong>{selectedItem.usable ? "Usable" : "Not usable"}</strong></p>
     <EquipmentAssignmentPanel key={selectedItem.id+":"+selectedItem.status} equipmentId={selectedItem.id} canManage={mayManage&&!busy} onChanged={()=>window.dispatchEvent(new CustomEvent("qms:equipment-changed",{detail:{equipmentId:selectedItem.id}}))}/>
     {(selectedItem.activeHoldCount>0||mayManage&&onRecordEvidence&&selectedItem.status==="ACTIVE"&&(selectedItem.calibrationRequired||selectedItem.maintenanceRequired))&&<div className="module-action-row">
       {selectedItem.activeHoldCount>0&&<button type="button" className="secondary-button" onClick={()=>onReviewHolds(selectedItem.id,selectedItem.firstReadyHoldId??undefined)}>Review active holds</button>}
       {mayManage&&onRecordEvidence&&selectedItem.status==="ACTIVE"&&selectedItem.calibrationRequired&&<button type="button" className="secondary-button" disabled={busy} onClick={()=>onRecordEvidence(selectedItem.id,"CALIBRATED")}>Record calibration evidence</button>}
       {mayManage&&onRecordEvidence&&selectedItem.status==="ACTIVE"&&selectedItem.maintenanceRequired&&<button type="button" className="secondary-button" disabled={busy} onClick={()=>onRecordEvidence(selectedItem.id,"MAINTENANCE")}>Record maintenance evidence</button>}
     </div>}
     {operationsMessage && <p role="status">{operationsMessage}</p>}
     {message && <p role="status">{message}</p>}

     <details className="workspace-disclosure" ref={recallPanel}>
       <summary>Recalls · {selectedItem.openRecallCount} open</summary>
       <div className="workspace-disclosure-content">
         <EquipmentRecallPanel
           equipmentId={selectedItem.id}
           equipmentNumber={selectedItem.equipmentNumber}
           canManage={mayManage&&!busy}
           retired={selectedItem.status === "RETIRED"}
           activeHoldCount={selectedItem.activeHoldCount}
           readyHoldCount={selectedItem.readyHoldCount}
           headingRef={recallHeading}
           onReviewHolds={() => onReviewHolds(selectedItem.id, selectedItem.firstReadyHoldId ?? undefined)}
           onChanged={() => window.dispatchEvent(new CustomEvent("qms:equipment-changed", { detail: { equipmentId: selectedItem.id } }))}
         />
       </div>
     </details>

     {mayManage && selectedItem.status!=="RETIRED" && <details className="workspace-disclosure">
       <summary>Record service or repair</summary>
       <div className="workspace-disclosure-content">
         <form className="admin-form equipment-admin-form" onSubmit={recordService}>
           <label>Provider<input disabled={busy} value={provider} onChange={e => setProvider(e.target.value)} maxLength={240} /></label>
           <label>Outcome<select disabled={busy} value={outcome} onChange={e => setOutcome(e.target.value)}>
             <option value="COMPLETED">Completed</option><option value="FAILED">Failed</option>
           </select></label>
           <label className="equipment-form-wide">Description<textarea disabled={busy} value={description} onChange={e => setDescription(e.target.value)} maxLength={5000} required /></label>
           <div className="equipment-form-span">
             <GovernedEvidenceFilePicker key={serviceEvidenceRevision} domain="equipment" name="serviceEvidenceFileId"
               disabled={busy} onSelectionChange={setServiceEvidenceFileId} onAttachmentPendingChange={setServiceEvidencePending} />
           </div>
           <button type="submit" disabled={busy || serviceEvidencePending || !description.trim()}>
             {serviceSaving ? "Saving service record…" : "Save audited service record"}
           </button>

         </form>
       </div>
     </details>}

     {mayManage && selectedItem.status !== "RETIRED" && <details className="workspace-disclosure">
       <summary>Record qualification evidence</summary>
       <div className="workspace-disclosure-content">
         <form className="admin-form equipment-admin-form" onSubmit={recordQualification}>
           <label className="equipment-form-wide">Qualification summary<textarea required maxLength={5000} value={qualificationSummary} onChange={e => setQualificationSummary(e.target.value)} /></label>
           <div className="equipment-form-span">
             <GovernedEvidenceFilePicker key={selected+":"+qualificationRevision} domain="equipment" name="qualificationEvidenceFileId" disabled={busy} onSelectionChange={setQualificationFileId} onAttachmentPendingChange={setQualificationPending} />
           </div>
           <button type="submit" disabled={busy||qualificationPending||!qualificationSummary.trim() || !qualificationFileId}>Record qualification</button>
         </form>
       </div>
     </details>}

     {mayManage && transitions[selectedItem.status].length > 0 && <details className="workspace-disclosure">
       <summary>Change equipment status</summary>
       <div className="workspace-disclosure-content">
         <form className="admin-form equipment-admin-form" onSubmit={changeLifecycle}>
           <label>Next status<select required value={targetStatus} onChange={e => setTargetStatus(e.target.value as EquipmentStatus)}>
             <option value="">Select status</option>
             {transitions[selectedItem.status].map(status => <option key={status} value={status}>{status.replaceAll("_", " ")}</option>)}
           </select></label>
           <label className="equipment-form-wide">Required reason<textarea required maxLength={1000} value={lifecycleReason} onChange={e => setLifecycleReason(e.target.value)} /></label>
           <button type="submit" disabled={busy||!targetStatus || !lifecycleReason.trim()}>Apply status change</button>
         </form>
       </div>
     </details>}

     <details className="workspace-disclosure" open={historyOpen} onToggle={e=>setHistoryOpen(e.currentTarget.open)}>
       <summary>Operational history</summary>
       <div className="workspace-disclosure-content">
         {!history ? <p role="status">Loading operational history…</p>
           : !history.data ? <p role="alert">Unable to load operational history. <button type="button" onClick={()=>setHistoryRevision(n=>n+1)}>Retry</button></p>
           : history.data.rows.length ? <><ul>{history.data.rows.map(entry => <li key={`${entry.kind}:${entry.id}`}>
             <strong>{entry.label}</strong> · {entry.occurredAt.slice(0, 10)} — {entry.summary}{entry.hasEvidence ? " · supporting file attached" : ""}
             {history.data?.canReviewQuality&&entry.kind==="SERVICE"&&entry.label==="SERVICE FAILED"&&<> · <Link href={`/?operationalSource=EQUIPMENT_SERVICE&sourceId=${encodeURIComponent(entry.id)}#operational-workspaces`}>Review quality follow-up</Link></>}
           </li>)}</ul><div className="module-action-row"><button disabled={historyPage===1} onClick={()=>setHistoryPage(n=>n-1)}>Previous</button><span>Page {historyPage} of {lastEquipmentPage(history.data.total)} · {history.data.total} entries</span><button disabled={!history.data.hasMore} onClick={()=>setHistoryPage(n=>n+1)}>Next</button></div></> : <p>No operational history recorded.</p>}
       </div>
     </details>
   </section>}
 </section>;
}
