"use client";

import {useRef,useState} from "react";
import {EquipmentPicker,useEquipmentSelection} from "./equipment-picker";
import {submitWorkspaceChange} from "@/lib/workspace-submission";

const datePattern=/^\d{4}-\d{2}-\d{2}$/;
function normalizedDate(value:string|null|undefined){return value?.slice(0,10)??"";}
function validGovernedDate(value:string){
  if(!datePattern.test(value))return false;
  const year=Number(value.slice(0,4));
  if(year<1900||year>9999)return false;
  const parsed=new Date(`${value}T12:00:00.000Z`);
  return !Number.isNaN(parsed.getTime())&&parsed.toISOString().slice(0,10)===value;
}

export function EquipmentScheduleCorrectionWorkspace(){
  const [selected,setSelected]=useState("");
  const [message,setMessage]=useState("");
  const [saving,setSaving]=useState(false),[unconfirmed,setUnconfirmed]=useState(false),[revision,setRevision]=useState(0);
  const inFlight=useRef(false);
  const selection=useEquipmentSelection(selected,true,true,revision),selectedItem=selection.item;
  const busy=saving||unconfirmed;
  async function correctSchedule(event:React.FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(!selectedItem||!selection.canManage||busy||inFlight.current)return;
    const formData=new FormData(event.currentTarget);
    const nextCalibrationDueAt=String(formData.get("nextCalibrationDueAt")??"").trim();
    const nextMaintenanceDueAt=String(formData.get("nextMaintenanceDueAt")??"").trim();
    const reason=String(formData.get("reason")??"").trim();
    if(selectedItem.calibrationRequired&&!validGovernedDate(nextCalibrationDueAt)){setMessage("Enter the next calibration due date as YYYY-MM-DD using a year from 1900 through 9999.");return;}
    if(selectedItem.maintenanceRequired&&!validGovernedDate(nextMaintenanceDueAt)){setMessage("Enter the next maintenance due date as YYYY-MM-DD using a year from 1900 through 9999.");return;}
    if(!reason){setMessage("Enter the required correction reason before saving.");return;}
    setMessage("");
    inFlight.current=true;setSaving(true);
    try{
      const result=await submitWorkspaceChange(`/api/equipment/${selected}`,{
        operation:"CORRECT_SCHEDULE",nextCalibrationDueAt:selectedItem.calibrationRequired?nextCalibrationDueAt:null,
        nextMaintenanceDueAt:selectedItem.maintenanceRequired?nextMaintenanceDueAt:null,reason,
      },"Equipment schedule correction failed","PATCH");
      if(result.status==="rejected"){setMessage(result.message);return;}
      if(result.status==="unconfirmed"||result.id!==selected){setUnconfirmed(true);setMessage("Unable to confirm correction. Review operational history and reload before retrying.");return;}
      setMessage("Equipment compliance schedule corrected with governed audit history.");
      setRevision(n=>n+1);
      window.dispatchEvent(new CustomEvent("qms:equipment-changed",{detail:{equipmentId:selected}}));
    }finally{inFlight.current=false;setSaving(false);}
  }

  const calibrationValue=normalizedDate(selectedItem?.nextCalibrationDueAt);
  const maintenanceValue=normalizedDate(selectedItem?.nextMaintenanceDueAt);
  const calibrationUsesPicker=!calibrationValue||validGovernedDate(calibrationValue);
  const maintenanceUsesPicker=!maintenanceValue||validGovernedDate(maintenanceValue);

  return <section className="card form-stack equipment-register-style">
    <h3>Correct compliance schedule</h3>
    <p>Correct an equipment calibration or maintenance due date when a documented data-entry error is identified. A required reason and before/after values are preserved in the audit trail and Operational history.</p>
    <EquipmentPicker selected={selected} selection={selection} canManage nonRetired revision={revision} disabled={busy}
      onRefresh={()=>setRevision(n=>n+1)} onSelect={id=>{setSelected(id);setMessage("");}}/>
    <form key={selected+":"+revision+":"+Boolean(selectedItem)} className="admin-form equipment-admin-form" onSubmit={correctSchedule}>
      {selectedItem&&<p className="equipment-form-span"><strong>Current calibration due:</strong> {calibrationValue||"—"} · <strong>Current maintenance due:</strong> {maintenanceValue||"—"}</p>}
      <label className="equipment-schedule-date-field">Next calibration due<input name="nextCalibrationDueAt" type={calibrationUsesPicker?"date":"text"} inputMode={calibrationUsesPicker?undefined:"numeric"} placeholder={calibrationUsesPicker?undefined:"YYYY-MM-DD"} required={Boolean(selectedItem?.calibrationRequired)} disabled={busy||!selection.canManage||!selectedItem?.calibrationRequired} defaultValue={calibrationValue} maxLength={calibrationUsesPicker?undefined:10} pattern={calibrationUsesPicker?undefined:"[0-9]{4}-[0-9]{2}-[0-9]{2}"} aria-describedby="equipment-calibration-date-help"/><span id="equipment-calibration-date-help" className="field-help">{calibrationUsesPicker?"Select or enter the corrected calibration due date.":"Legacy date detected. Enter the corrected date as YYYY-MM-DD."}</span></label>
      <label className="equipment-schedule-date-field">Next maintenance due<input name="nextMaintenanceDueAt" type={maintenanceUsesPicker?"date":"text"} inputMode={maintenanceUsesPicker?undefined:"numeric"} placeholder={maintenanceUsesPicker?undefined:"YYYY-MM-DD"} required={Boolean(selectedItem?.maintenanceRequired)} disabled={busy||!selection.canManage||!selectedItem?.maintenanceRequired} defaultValue={maintenanceValue} maxLength={maintenanceUsesPicker?undefined:10} pattern={maintenanceUsesPicker?undefined:"[0-9]{4}-[0-9]{2}-[0-9]{2}"} aria-describedby="equipment-maintenance-date-help"/><span id="equipment-maintenance-date-help" className="field-help">{maintenanceUsesPicker?"Select or enter the corrected maintenance due date; this does not record completed maintenance.":"Legacy date detected. Enter the corrected date as YYYY-MM-DD; this does not record completed maintenance."}</span></label>
      <label className="equipment-form-wide">Required correction reason<textarea name="reason" disabled={busy||!selectedItem||!selection.canManage} required rows={3} maxLength={1000}/></label>
      <p className="equipment-form-span" role="status">Enter the complete governed correction, then save. The server revalidates dates, permissions, reason, and audit requirements.</p>
      <button type="submit" disabled={busy||!selectedItem||!selection.canManage}>Save governed schedule correction</button>
      {message&&<p className="equipment-form-span" role="status">{message}</p>}
      {unconfirmed&&<button type="button" onClick={()=>window.location.reload()}>Reload after reviewing history</button>}
    </form>
  </section>;
}
