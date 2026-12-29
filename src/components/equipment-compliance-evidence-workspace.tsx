"use client";

import { type Ref, useEffect,useMemo,useState } from "react";
import { initialEquipmentSelection, type EquipmentEvidenceType } from "@/lib/equipment/workspace-selection";
import { GovernedEvidenceFilePicker } from "./governed-evidence-file-picker";

type EquipmentItem={
  id:string;
  equipmentNumber:string;
  name:string;
  status:"PLANNED"|"ACTIVE"|"OUT_OF_SERVICE"|"RETIRED";
  nextCalibrationDueAt:string|null;
  nextMaintenanceDueAt:string|null;
};

export function EquipmentComplianceEvidenceWorkspace({ today, initialEquipmentId, initialEvidenceType, headingRef, onReturnToHold, onReturnToRegister }: {
  today: string;
  initialEquipmentId?: string;
  initialEvidenceType?: EquipmentEvidenceType;
  headingRef?: Ref<HTMLHeadingElement>;
  onReturnToHold?: () => void;
  onReturnToRegister?: () => void;
}){
  const [equipment,setEquipment]=useState<EquipmentItem[]>([]);
  const [selected,setSelected]=useState("");
  const [eventType,setEventType]=useState<EquipmentEvidenceType>(initialEvidenceType ?? "CALIBRATED");
  const [eventDate,setEventDate]=useState(today);
  const [summary,setSummary]=useState("");
  const [evidenceFileId,setEvidenceFileId]=useState("");
  const [evidencePending,setEvidencePending]=useState(false);
  const [evidenceRevision,setEvidenceRevision]=useState(0);
  const [message,setMessage]=useState("");
  const [error,setError]=useState("");
  const [saving,setSaving]=useState(false);
  const selectedItem=useMemo(()=>equipment.find(item=>item.id===selected)??null,[equipment,selected]);

  async function loadEquipment(){
    const response=await fetch("/api/equipment/operations",{cache:"no-store"});
    const body=await response.json().catch(()=>null);
    if(!response.ok){setError(body?.error??"Unable to load equipment");return;}
    const activeItems=(body?.data?.equipment??[]).filter((item:EquipmentItem)=>item.status!=="RETIRED");
    setEquipment(activeItems);
    const selection = initialEquipmentSelection(activeItems, selected);
    setSelected(selection);
    if (selected && !selection) setError("The selected instrument is unavailable for recording evidence.");
    else setError("");
  }

  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/equipment/operations", { cache: "no-store", signal: controller.signal })
      .then(async response => {
        if (!response.ok) throw new Error("Equipment evidence workspace unavailable");
        const { data }: { data: { equipment: EquipmentItem[] } } = await response.json();
        if (controller.signal.aborted) return;
        const items = data.equipment.filter(item => item.status !== "RETIRED");
        const selection = initialEquipmentSelection(items, initialEquipmentId);
        setEquipment(items);
        setSelected(selection);
        if (initialEquipmentId && !selection) setError("The selected instrument is unavailable for recording evidence.");
      }).catch(() => {
        if (!controller.signal.aborted) setError("Unable to load equipment.");
      });
    return () => controller.abort();
  }, [initialEquipmentId]);

  async function recordEvidence(event:React.FormEvent){
    event.preventDefault();
    if(!selected||!evidenceFileId||evidencePending||saving)return;
    setMessage("");
    const label=eventType==="CALIBRATED"?"Calibration":"Maintenance";
    setSaving(true);
    try {
      const occurredAt=new Date(`${eventDate}T12:00:00.000Z`).toISOString();
      const response=await fetch(`/api/equipment/${selected}/events`,{
        method:"POST",
        headers:{"content-type":"application/json"},
        body:JSON.stringify({eventType,occurredAt,summary,evidenceFileId}),
      });
      if(!response.ok){
        const body=await response.json().catch(()=>null);
        setMessage(body?.error??`${label} evidence could not be recorded`);
        return;
      }
      setMessage(`${label} evidence recorded.`);
      setSummary("");
      setEvidenceFileId("");
      setEvidenceRevision(revision => revision + 1);
      window.dispatchEvent(new CustomEvent("qms:equipment-changed",{detail:{equipmentId:selected}}));
      await loadEquipment().catch(() => setError("Unable to refresh the equipment dates."));
    } catch {
      setMessage(`Unable to confirm that ${label.toLowerCase()} evidence was recorded. Review operational history before retrying.`);
    } finally {
      setSaving(false);
    }
  }

  return <section className="card form-stack equipment-register-style">
    <h3 ref={headingRef} tabIndex={-1}>Calibration &amp; maintenance evidence</h3>
    <p>Record completed calibration or preventive maintenance with governed supporting evidence. The next due date is calculated from the recorded event date and the equipment&apos;s configured interval.</p>
    <form className="admin-form equipment-admin-form" onSubmit={recordEvidence}>
      <label>Equipment<select required value={selected} onChange={event=>{setSelected(event.target.value);setMessage("");setError("");setSummary("");setEventDate(today);setEvidenceFileId("");setEvidencePending(false);}} disabled={saving||!equipment.length}><option value="" disabled>{equipment.length ? "Select equipment" : "No equipment available"}</option>{equipment.map(item=><option key={item.id} value={item.id}>{item.equipmentNumber} — {item.name}</option>)}</select></label>
      {selectedItem&&<p className="equipment-form-span"><strong>Current calibration due:</strong> {selectedItem.nextCalibrationDueAt?.slice(0,10)??"—"} · <strong>Current maintenance due:</strong> {selectedItem.nextMaintenanceDueAt?.slice(0,10)??"—"}</p>}
      <label className="equipment-schedule-date-field">Completed date<input required type="date" disabled={saving} value={eventDate} onChange={event=>setEventDate(event.target.value)} aria-describedby="equipment-completed-date-help"/><span id="equipment-completed-date-help" className="field-help">Select or enter the completed calibration or maintenance date.</span></label>
      <label className="equipment-schedule-date-field">Evidence type<select disabled={saving} value={eventType} onChange={event=>{setEventType(event.target.value as EquipmentEvidenceType);setMessage("");setEvidenceFileId("");setEvidencePending(false);}}><option value="CALIBRATED">Calibration completed</option><option value="MAINTENANCE">Preventive maintenance completed</option></select><span className="field-help" aria-hidden="true">&nbsp;</span></label>
      <label className="equipment-form-wide">Evidence summary<textarea required disabled={saving} rows={3} maxLength={5000} value={summary} onChange={event=>setSummary(event.target.value)}/></label>
      <div className="equipment-form-span">
        <GovernedEvidenceFilePicker key={`${selected}:${eventType}:${evidenceRevision}`} domain="equipment"
          name="equipmentComplianceEvidenceFileId" required disabled={saving}
          onSelectionChange={setEvidenceFileId} onAttachmentPendingChange={setEvidencePending} />
      </div>
      <button type="submit" disabled={saving||!selected||!eventDate||!summary.trim()||!evidenceFileId||evidencePending}>Record governed evidence</button>
      {message&&<p className="equipment-form-span" role="status">{message}</p>}
      {error&&<p className="status-error equipment-form-span">{error}</p>}
    </form>
    {(onReturnToHold || onReturnToRegister) && <div>
      <button type="button" className="secondary-button" disabled={saving || evidencePending} onClick={() => {
        if ((summary.trim() || evidenceFileId) && !window.confirm("Discard this unrecorded evidence draft and return?")) return;
        setSummary(""); setEvidenceFileId(""); setEvidenceRevision(revision => revision + 1);
        (onReturnToHold ?? onReturnToRegister)?.();
      }}>{onReturnToHold ? "Return to originating hold" : "Return to equipment register"}</button>
    </div>}
  </section>;
}
