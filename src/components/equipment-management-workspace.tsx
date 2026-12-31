"use client";
import Link from "next/link";
import { type Ref,useEffect,useMemo,useRef,useState } from "react";
import { initialEquipmentSelection,type EquipmentEvidenceType } from "@/lib/equipment/workspace-selection";
import type { EquipmentStatus } from "@/lib/equipment/equipment";
import type { EquipmentWorklistItem } from "@/lib/equipment/worklist";
import { submitWorkspaceChange } from "@/lib/workspace-submission";
import { EquipmentAssignmentPanel } from "./equipment-assignment-panel";
import { EquipmentRecallPanel } from "./equipment-recall-panel";
import { EquipmentRegister } from "./equipment-register";
import { GovernedEvidenceFilePicker } from "./governed-evidence-file-picker";

type Analytics={total:number;active:number;outOfService:number;retired:number;activeHolds:number;calibrationDue30:number;maintenanceDue30:number;serviceFailures90:number};
type HistoryEntry={id:string;kind:"EVENT"|"LIFECYCLE"|"SERVICE";occurredAt:string;label:string;summary:string;evidenceFileId:string|null};
const transitions:Record<EquipmentStatus,EquipmentStatus[]>={PLANNED:["ACTIVE","RETIRED"],ACTIVE:["OUT_OF_SERVICE","RETIRED"],OUT_OF_SERVICE:["ACTIVE","RETIRED"],RETIRED:[]};

export function EquipmentManagementWorkspace({ canManage, today, onReviewHolds, onRecordEvidence, registerHeadingRef,initialEquipmentId,focusRecord=true }: {
 registerHeadingRef?: Ref<HTMLHeadingElement>;
 initialEquipmentId?:string;
 focusRecord?:boolean;
 canManage: boolean;
 today: string;
 onReviewHolds: (id: string, holdId?: string) => void;
 onRecordEvidence?: (id: string, type: EquipmentEvidenceType) => void;
}){
 const [analytics,setAnalytics]=useState<Analytics|null>(null),[equipment,setEquipment]=useState<EquipmentWorklistItem[]>([]),[error,setError]=useState("");
 const [selected,setSelected]=useState(""),[description,setDescription]=useState(""),[provider,setProvider]=useState(""),[outcome,setOutcome]=useState("COMPLETED"),[message,setMessage]=useState(""),[serviceEvidenceFileId,setServiceEvidenceFileId]=useState("");
 const [equipmentNumber,setEquipmentNumber]=useState(""),[name,setName]=useState(""),[manufacturer,setManufacturer]=useState(""),[model,setModel]=useState(""),[serialNumber,setSerialNumber]=useState(""),[receivedAt,setReceivedAt]=useState("");
 const [calibrationRequired,setCalibrationRequired]=useState(false),[calibrationIntervalDays,setCalibrationIntervalDays]=useState(""),[nextCalibrationDueAt,setNextCalibrationDueAt]=useState("");
 const [maintenanceRequired,setMaintenanceRequired]=useState(false),[maintenanceIntervalDays,setMaintenanceIntervalDays]=useState(""),[nextMaintenanceDueAt,setNextMaintenanceDueAt]=useState("");
 const [registrationMessage,setRegistrationMessage]=useState("");
 const [historyResult, setHistoryResult] = useState<{ id: string; entries: HistoryEntry[] | null; canReviewQuality?:boolean } | null>(null);
 const [historyRevision, setHistoryRevision] = useState(0);
 const [qualificationSummary,setQualificationSummary]=useState(""),[qualificationFileId,setQualificationFileId]=useState(""),[operationsMessage,setOperationsMessage]=useState("");
 const [targetStatus,setTargetStatus]=useState<EquipmentStatus|"">(""),[lifecycleReason,setLifecycleReason]=useState("");
 const preferredEquipment=useRef(initialEquipmentId);
 const [selectionUnavailable,setSelectionUnavailable]=useState(false);
 const [registerLoaded, setRegisterLoaded] = useState(false);
 const [serviceSaving, setServiceSaving] = useState(false);
 const [serviceEvidencePending, setServiceEvidencePending] = useState(false);
 const [serviceEvidenceRevision, setServiceEvidenceRevision] = useState(0);
 const serviceInFlight = useRef(false);
 const selectedItem=useMemo(()=>equipment.find(x=>x.id===selected)??null,[equipment,selected]);

 async function refresh() {
   setError("");
   try {
     const response = await fetch("/api/equipment/operations", { cache: "no-store" });
     if (!response.ok) throw new Error("Equipment operations unavailable");
     const { data }: { data: { analytics: Analytics; equipment: EquipmentWorklistItem[] } } = await response.json();
     setAnalytics(data.analytics);
     setEquipment(data.equipment);
     setRegisterLoaded(true);
     const next=initialEquipmentSelection(data.equipment,preferredEquipment.current);
     setSelectionUnavailable(Boolean(preferredEquipment.current&&!next));
     if(!preferredEquipment.current&&next)preferredEquipment.current=next;
     setSelected(next);
   } catch {
     setError("Unable to load equipment operations");
   }
 }
 const recordHeading = useRef<HTMLHeadingElement>(null);
 const recallHeading = useRef<HTMLHeadingElement>(null);
 const recallPanel = useRef<HTMLDetailsElement>(null);
 const [recordTarget, setRecordTarget] = useState<{ id: string; recalls: boolean } | null>(initialEquipmentId&&focusRecord?{id:initialEquipmentId,recalls:false}:null);
 useEffect(() => {
   if (recordTarget?.id !== selected) return;
   if (recordTarget.recalls && recallPanel.current) {
     recallPanel.current.open = true;
     recallHeading.current?.focus();
   } else {
     recordHeading.current?.focus();
   }
 }, [recordTarget, selected]);
 function openEquipment(id: string, recalls = false) {
   if (serviceInFlight.current) return;
   selectEquipment(id);
   setRecordTarget({ id, recalls });
 }
 const history = historyResult?.id === selected ? historyResult : null;
 function selectEquipment(equipmentId: string) {
   if (equipmentId === selected) return;
   preferredEquipment.current=equipmentId||undefined;
   setSelectionUnavailable(false);
   setSelected(equipmentId);
   setOperationsMessage("");
   setLifecycleReason("");
   setTargetStatus("");
   setQualificationSummary("");
   setQualificationFileId("");
   setDescription("");
   setProvider("");
   setOutcome("COMPLETED");
   setMessage("");
   setServiceEvidenceFileId("");
   setServiceEvidencePending(false);
 }
 useEffect(() => {
   let cancelled = false;
   async function initialLoad() {
     try {
       const response = await fetch("/api/equipment/operations", { cache: "no-store" });
       if (!response.ok) throw new Error("Equipment register unavailable");
       const { data } = await response.json();
       if (cancelled) return;
       setAnalytics(data.analytics);
       setEquipment(data.equipment);
       setRegisterLoaded(true);
       const next=initialEquipmentSelection(data.equipment,initialEquipmentId);
       setSelectionUnavailable(Boolean(initialEquipmentId&&!next));
       if(next)preferredEquipment.current=next;
       setSelected(next);
     } catch {
       if (!cancelled) setError("Unable to load equipment operations");
     }
   }
   void initialLoad();
   return () => { cancelled = true; };
 }, [initialEquipmentId]);
 useEffect(() => {
   if (!selected) return;
   const controller = new AbortController();
   fetch(`/api/equipment/${selected}/history`, { cache: "no-store", signal: controller.signal })
     .then(async response => {
       if (!response.ok) throw new Error("Equipment history unavailable");
       const { data,canReviewQuality }: { data: HistoryEntry[];canReviewQuality?:boolean } = await response.json();
       if (!controller.signal.aborted) setHistoryResult({ id: selected, entries: data,canReviewQuality });
     }).catch(() => {
       if (!controller.signal.aborted) setHistoryResult({ id: selected, entries: null });
     });
   return () => controller.abort();
 }, [selected, historyRevision]);
 useEffect(() => {
   function onEquipmentChanged(event: Event) {
     const equipmentId = (event as CustomEvent<{ equipmentId?: string }>).detail?.equipmentId;
     void refresh();
     if (equipmentId === selected) setHistoryRevision(revision => revision + 1);
   }
   window.addEventListener("qms:equipment-changed", onEquipmentChanged);
   return () => window.removeEventListener("qms:equipment-changed", onEquipmentChanged);
 }, [selected]);
 async function registerEquipment(e:React.FormEvent){e.preventDefault();setRegistrationMessage("");const payload={equipmentNumber,name,manufacturer:manufacturer||null,model:model||null,serialNumber:serialNumber||null,receivedAt:receivedAt||null,calibrationRequired,calibrationIntervalDays:calibrationRequired&&calibrationIntervalDays?Number(calibrationIntervalDays):null,nextCalibrationDueAt:calibrationRequired&&nextCalibrationDueAt?nextCalibrationDueAt:null,maintenanceRequired,maintenanceIntervalDays:maintenanceRequired&&maintenanceIntervalDays?Number(maintenanceIntervalDays):null,nextMaintenanceDueAt:maintenanceRequired&&nextMaintenanceDueAt?nextMaintenanceDueAt:null};const r=await fetch("/api/equipment",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(payload)});const j=await r.json().catch(()=>null);setRegistrationMessage(r.ok?"Equipment registered with governed audit history.":j?.error??"Equipment registration failed");if(r.ok){setEquipmentNumber("");setName("");setManufacturer("");setModel("");setSerialNumber("");setReceivedAt("");setCalibrationRequired(false);setCalibrationIntervalDays("");setNextCalibrationDueAt("");setMaintenanceRequired(false);setMaintenanceIntervalDays("");setNextMaintenanceDueAt("");await refresh();}}
 async function recordQualification(e:React.FormEvent){e.preventDefault();if(!selected||!qualificationFileId)return;setOperationsMessage("");const r=await fetch(`/api/equipment/${selected}/events`,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({eventType:"QUALIFIED",occurredAt:new Date().toISOString(),summary:qualificationSummary,evidenceFileId:qualificationFileId})});const j=await r.json().catch(()=>null);setOperationsMessage(r.ok?"Qualification evidence recorded and audited.":j?.error??"Qualification evidence could not be recorded");if(r.ok){setQualificationSummary("");setQualificationFileId("");setHistoryRevision(revision => revision + 1);await refresh();}}
 async function changeLifecycle(e:React.FormEvent){e.preventDefault();if(!selected||!targetStatus)return;setOperationsMessage("");const r=await fetch(`/api/equipment/${selected}`,{method:"PATCH",headers:{"content-type":"application/json"},body:JSON.stringify({status:targetStatus,reason:lifecycleReason})});const j=await r.json().catch(()=>null);setOperationsMessage(r.ok?`Equipment lifecycle advanced to ${targetStatus}.`:j?.error??"Equipment lifecycle update failed");if(r.ok){setLifecycleReason("");setTargetStatus("");await refresh();setHistoryRevision(revision => revision + 1);}}
 async function recordService(event: React.FormEvent<HTMLFormElement>) {
   event.preventDefault();
   if (!canManage || !selected || !description.trim() || serviceInFlight.current || serviceEvidencePending) return;
   serviceInFlight.current = true;
   setServiceSaving(true);
   setMessage("");
   try {
     const result = await submitWorkspaceChange(`/api/equipment/${selected}/service`, {
       servicedAt: new Date().toISOString(),
       provider,
       description,
       outcome,
       evidenceFileId: serviceEvidenceFileId || null,
     }, "Service record could not be saved.");
     if (result.status === "rejected") {
       setMessage(result.message);
       return;
     }
     if (result.status === "unconfirmed") {
       setMessage("Unable to confirm the save. Review operational history before retrying.");
       setHistoryRevision(revision => revision + 1);
       return;
     }
     setMessage("Service record saved and audited.");
     setDescription("");
     setProvider("");
     setServiceEvidenceFileId("");
     setServiceEvidenceRevision(revision => revision + 1);
     setHistoryRevision(revision => revision + 1);
     await refresh();
   } finally {
     serviceInFlight.current = false;
     setServiceSaving(false);
   }
 }
 return <section className="workspace-section">
   <div className="workspace-heading"><div><p className="eyebrow">Laboratory operations</p><h2>Equipment management</h2></div></div>
   {error && <p className="status-error" role="alert">{error}</p>}
   {registerLoaded && <EquipmentRegister headingRef={registerHeadingRef} equipment={equipment} today={today} selected={selected}
     onSelect={openEquipment} selectionDisabled={serviceSaving} onReviewHolds={onReviewHolds} onRecordEvidence={onRecordEvidence}
     onReviewRecalls={id => openEquipment(id, true)} />}
   {!registerLoaded && !error && <p role="status">Loading equipment register…</p>}
   {registerLoaded&&selectionUnavailable&&!selected&&<p role="status">The selected equipment record is unavailable. Choose another instrument explicitly.</p>}

   {canManage && <details className="workspace-disclosure">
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
           <button type="submit">Register equipment</button>
           {registrationMessage&&<p className="equipment-form-span" role="status">{registrationMessage}</p>}
         </form>
     </div>
   </details>}
   {analytics && <details className="workspace-disclosure">
     <summary>Equipment metrics</summary>
     <div className="workspace-disclosure-content">
       <div className="stat-grid">
         <article><strong>{analytics.total}</strong><span>Total equipment</span></article>
         <article><strong>{analytics.active}</strong><span>Active</span></article>
         <article><strong>{analytics.activeHolds}</strong><span>Active compliance holds</span></article>
         <article><strong>{analytics.calibrationDue30}</strong><span>Calibration due within 30 days</span></article>
         <article><strong>{analytics.maintenanceDue30}</strong><span>Maintenance due within 30 days</span></article>
         <article><strong>{analytics.serviceFailures90}</strong><span>Service failures in the last 90 days</span></article>
       </div>
     </div>
   </details>}

   {selectedItem && <section className="card form-stack equipment-register-style" key={selectedItem.id}>
     <h3 ref={recordHeading} tabIndex={-1}>{selectedItem.equipmentNumber} — {selectedItem.name}</h3>
     <p><strong>Status</strong> {selectedItem.status.replaceAll("_", " ")} · <strong>{selectedItem.usable ? "Usable" : "Not usable"}</strong></p>
     <EquipmentAssignmentPanel key={selectedItem.id+":"+selectedItem.status} equipmentId={selectedItem.id} canManage={canManage} onChanged={()=>window.dispatchEvent(new CustomEvent("qms:equipment-changed",{detail:{equipmentId:selectedItem.id}}))}/>
     {(selectedItem.activeHoldCount>0||onRecordEvidence&&selectedItem.status==="ACTIVE"&&(selectedItem.calibrationRequired||selectedItem.maintenanceRequired))&&<div className="module-action-row">
       {selectedItem.activeHoldCount>0&&<button type="button" className="secondary-button" onClick={()=>onReviewHolds(selectedItem.id,selectedItem.firstReadyHoldId??undefined)}>Review active holds</button>}
       {onRecordEvidence&&selectedItem.status==="ACTIVE"&&selectedItem.calibrationRequired&&<button type="button" className="secondary-button" onClick={()=>onRecordEvidence(selectedItem.id,"CALIBRATED")}>Record calibration evidence</button>}
       {onRecordEvidence&&selectedItem.status==="ACTIVE"&&selectedItem.maintenanceRequired&&<button type="button" className="secondary-button" onClick={()=>onRecordEvidence(selectedItem.id,"MAINTENANCE")}>Record maintenance evidence</button>}
     </div>}
     {operationsMessage && <p role="status">{operationsMessage}</p>}

     <details className="workspace-disclosure" ref={recallPanel}>
       <summary>Recalls · {selectedItem.openRecallCount} open</summary>
       <div className="workspace-disclosure-content">
         <EquipmentRecallPanel
           equipmentId={selectedItem.id}
           equipmentNumber={selectedItem.equipmentNumber}
           canManage={canManage}
           retired={selectedItem.status === "RETIRED"}
           activeHoldCount={selectedItem.activeHoldCount}
           readyHoldCount={selectedItem.readyHoldCount}
           headingRef={recallHeading}
           onReviewHolds={() => onReviewHolds(selectedItem.id, selectedItem.firstReadyHoldId ?? undefined)}
           onChanged={() => window.dispatchEvent(new CustomEvent("qms:equipment-changed", { detail: { equipmentId: selectedItem.id } }))}
         />
       </div>
     </details>

     {canManage && <details className="workspace-disclosure">
       <summary>Record service or repair</summary>
       <div className="workspace-disclosure-content">
         <form className="admin-form equipment-admin-form" onSubmit={recordService}>
           <label>Provider<input disabled={serviceSaving} value={provider} onChange={e => setProvider(e.target.value)} maxLength={240} /></label>
           <label>Outcome<select disabled={serviceSaving} value={outcome} onChange={e => setOutcome(e.target.value)}>
             <option value="COMPLETED">Completed</option><option value="FAILED">Failed</option>
           </select></label>
           <label className="equipment-form-wide">Description<textarea disabled={serviceSaving} value={description} onChange={e => setDescription(e.target.value)} maxLength={5000} required /></label>
           <div className="equipment-form-span">
             <GovernedEvidenceFilePicker key={serviceEvidenceRevision} domain="equipment" name="serviceEvidenceFileId"
               disabled={serviceSaving} onSelectionChange={setServiceEvidenceFileId} onAttachmentPendingChange={setServiceEvidencePending} />
           </div>
           <button type="submit" disabled={serviceSaving || serviceEvidencePending || !description.trim()}>
             {serviceSaving ? "Saving service record…" : "Save audited service record"}
           </button>
           {message && <p className="equipment-form-span" role="status">{message}</p>}
         </form>
       </div>
     </details>}

     {canManage && selectedItem.status !== "RETIRED" && <details className="workspace-disclosure">
       <summary>Record qualification evidence</summary>
       <div className="workspace-disclosure-content">
         <form className="admin-form equipment-admin-form" onSubmit={recordQualification}>
           <label className="equipment-form-wide">Qualification summary<textarea required maxLength={5000} value={qualificationSummary} onChange={e => setQualificationSummary(e.target.value)} /></label>
           <div className="equipment-form-span">
             <GovernedEvidenceFilePicker key={selected} domain="equipment" name="qualificationEvidenceFileId" onSelectionChange={setQualificationFileId} />
           </div>
           <button type="submit" disabled={!qualificationSummary.trim() || !qualificationFileId}>Record qualification</button>
         </form>
       </div>
     </details>}

     {canManage && transitions[selectedItem.status].length > 0 && <details className="workspace-disclosure">
       <summary>Change equipment status</summary>
       <div className="workspace-disclosure-content">
         <form className="admin-form equipment-admin-form" onSubmit={changeLifecycle}>
           <label>Next status<select required value={targetStatus} onChange={e => setTargetStatus(e.target.value as EquipmentStatus)}>
             <option value="">Select status</option>
             {transitions[selectedItem.status].map(status => <option key={status} value={status}>{status.replaceAll("_", " ")}</option>)}
           </select></label>
           <label className="equipment-form-wide">Required reason<textarea required maxLength={1000} value={lifecycleReason} onChange={e => setLifecycleReason(e.target.value)} /></label>
           <button type="submit" disabled={!targetStatus || !lifecycleReason.trim()}>Apply status change</button>
         </form>
       </div>
     </details>}

     <details className="workspace-disclosure">
       <summary>Operational history</summary>
       <div className="workspace-disclosure-content">
         {!history ? <p role="status">Loading operational history…</p>
           : !history.entries ? <p role="alert">Unable to load operational history.</p>
           : history.entries.length ? <ul>{history.entries.map(entry => <li key={`${entry.kind}:${entry.id}`}>
             <strong>{entry.label}</strong> · {entry.occurredAt.slice(0, 10)} — {entry.summary}{entry.evidenceFileId ? " · supporting file attached" : ""}
             {history.canReviewQuality&&entry.kind==="SERVICE"&&entry.label==="SERVICE FAILED"&&<> · <Link href={`/?operationalSource=EQUIPMENT_SERVICE&sourceId=${encodeURIComponent(entry.id)}#operational-workspaces`}>Review quality follow-up</Link></>}
           </li>)}</ul> : <p>No operational history recorded.</p>}
       </div>
     </details>
   </section>}
 </section>;
}
