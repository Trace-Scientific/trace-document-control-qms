"use client";

import { type Ref,useRef,useState } from "react";
import { type EquipmentEvidenceType } from "@/lib/equipment/workspace-selection";
import { GovernedEvidenceFilePicker } from "./governed-evidence-file-picker";

import {EquipmentPicker,useEquipmentSelection} from "./equipment-picker";
import {submitWorkspaceChange} from "@/lib/workspace-submission";
import {equipmentFilters} from "@/lib/equipment/register-scope";

export function EquipmentComplianceEvidenceWorkspace({ today, initialEquipmentId, initialEvidenceType, headingRef, onReturnToHold, onReturnToRegister }: {
  today: string;
  initialEquipmentId?: string;
  initialEvidenceType?: EquipmentEvidenceType;
  headingRef?: Ref<HTMLHeadingElement>;
  onReturnToHold?: () => void;
  onReturnToRegister?: () => void;
}){
  const [selected,setSelected]=useState(initialEquipmentId??"");
  const [eventType,setEventType]=useState<EquipmentEvidenceType>(initialEvidenceType ?? "CALIBRATED");
  const [eventDate,setEventDate]=useState(today);
  const [summary,setSummary]=useState("");
  const [evidenceFileId,setEvidenceFileId]=useState("");
  const [evidencePending,setEvidencePending]=useState(false);
  const [evidenceRevision,setEvidenceRevision]=useState(0);
  const [message,setMessage]=useState("");
  const [saving,setSaving]=useState(false),[unconfirmed,setUnconfirmed]=useState(false),[revision,setRevision]=useState(0);
  const inFlight=useRef(false);
  const selection=useEquipmentSelection(selected,true,true,revision),selectedItem=selection.item;
  const busy=saving||unconfirmed;
  async function recordEvidence(event:React.FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(!selectedItem||!selection.canManage||!evidenceFileId||evidencePending||busy||inFlight.current)return;
    if(new FormData(event.currentTarget).get("equipmentComplianceEvidenceFileId")!==evidenceFileId){setMessage("Select the supporting evidence again before recording.");return;}
    inFlight.current=true;
    setMessage("");
    const label=eventType==="CALIBRATED"?"Calibration":"Maintenance";
    setSaving(true);
    try {
      const occurredAt=new Date(`${eventDate}T12:00:00.000Z`).toISOString();
      const result=await submitWorkspaceChange(`/api/equipment/${selected}/events`,{eventType,occurredAt,summary,evidenceFileId},`${label} evidence could not be recorded`);
      if(result.status==="rejected"){setMessage(result.message);return;}
      if(result.status==="unconfirmed"||!equipmentFilters.safeParse({equipmentId:result.id}).success){
        setUnconfirmed(true);setMessage("Unable to confirm evidence save. Review operational history and reload before retrying.");return;
      }
      setMessage(`${label} evidence recorded.`);
      setSummary("");
      setEvidenceFileId("");
      setEvidenceRevision(revision => revision + 1);
      window.dispatchEvent(new CustomEvent("qms:equipment-changed",{detail:{equipmentId:selected}}));
      setRevision(n=>n+1);
    } catch {
      setUnconfirmed(true);
      setMessage(`Unable to confirm that ${label.toLowerCase()} evidence was recorded. Review operational history before retrying.`);
    } finally {
      inFlight.current=false;setSaving(false);
    }
  }

  return <section className="card form-stack equipment-register-style">
    <h3 ref={headingRef} tabIndex={-1}>Calibration &amp; maintenance evidence</h3>
    <p>Record completed calibration or preventive maintenance with governed supporting evidence. The next due date is calculated from the recorded event date and the equipment&apos;s configured interval.</p>
    <form className="admin-form equipment-admin-form" onSubmit={recordEvidence}>
      <EquipmentPicker selected={selected} selection={selection} canManage nonRetired revision={revision} disabled={busy||evidencePending}
        onRefresh={()=>setRevision(n=>n+1)} onSelect={id=>{if((summary.trim()||evidenceFileId)&&!window.confirm("Discard the unrecorded evidence draft?"))return;setSelected(id);setMessage("");setSummary("");setEventDate(today);setEvidenceFileId("");setEvidencePending(false);}}/>
      {selectedItem&&<p className="equipment-form-span"><strong>Current calibration due:</strong> {selectedItem.nextCalibrationDueAt?.slice(0,10)??"—"} · <strong>Current maintenance due:</strong> {selectedItem.nextMaintenanceDueAt?.slice(0,10)??"—"}</p>}
      <label className="equipment-schedule-date-field">Completed date<input required type="date" disabled={busy||!selectedItem||!selection.canManage} value={eventDate} onChange={event=>setEventDate(event.target.value)} aria-describedby="equipment-completed-date-help"/><span id="equipment-completed-date-help" className="field-help">Select or enter the completed calibration or maintenance date.</span></label>
      <label className="equipment-schedule-date-field">Evidence type<select disabled={busy||!selectedItem||!selection.canManage} value={eventType} onChange={event=>{setEventType(event.target.value as EquipmentEvidenceType);setMessage("");setEvidenceFileId("");setEvidencePending(false);}}><option value="CALIBRATED">Calibration completed</option><option value="MAINTENANCE">Preventive maintenance completed</option></select><span className="field-help" aria-hidden="true">&nbsp;</span></label>
      <label className="equipment-form-wide">Evidence summary<textarea required disabled={busy||!selectedItem||!selection.canManage} rows={3} maxLength={5000} value={summary} onChange={event=>setSummary(event.target.value)}/></label>
      <div className="equipment-form-span">
        {(selectedItem&&selection.canManage||selection.loading&&selection.priorAuthorizedSelection)&&<GovernedEvidenceFilePicker key={`${selected}:${eventType}:${evidenceRevision}`} domain="equipment"
          name="equipmentComplianceEvidenceFileId" required disabled={busy||!selectedItem||!selection.canManage}
          onSelectionChange={setEvidenceFileId} onAttachmentPendingChange={setEvidencePending} />}
      </div>
      <button type="submit" disabled={busy||!selectedItem||!selection.canManage||!eventDate||!summary.trim()||!evidenceFileId||evidencePending}>Record governed evidence</button>
      {message&&<p className="equipment-form-span" role="status">{message}</p>}
      {unconfirmed&&<button type="button" onClick={()=>window.location.reload()}>Reload after reviewing history</button>}
    </form>
    {(onReturnToHold || onReturnToRegister) && <div>
      <button type="button" className="secondary-button" disabled={busy || evidencePending} onClick={() => {
        if ((summary.trim() || evidenceFileId) && !window.confirm("Discard this unrecorded evidence draft and return?")) return;
        setSummary(""); setEvidenceFileId(""); setEvidenceRevision(revision => revision + 1);
        (onReturnToHold ?? onReturnToRegister)?.();
      }}>{onReturnToHold ? "Return to originating hold" : "Return to equipment register"}</button>
    </div>}
  </section>;
}
