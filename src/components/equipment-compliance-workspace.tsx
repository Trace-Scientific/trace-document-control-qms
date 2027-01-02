"use client";

import { type Ref, useState } from "react";
import { type EquipmentEvidenceType } from "@/lib/equipment/workspace-selection";
import {EquipmentPicker,useEquipmentSelection} from "./equipment-picker";
import { EquipmentCompliancePanel } from "./equipment-compliance-panel";


export function EquipmentComplianceWorkspace({ canManage, initialEquipmentId, initialHoldId, headingRef, onRecordEvidence }: {
  canManage: boolean;
  initialEquipmentId?: string;
  initialHoldId?: string;
  headingRef?: Ref<HTMLHeadingElement>;
  onRecordEvidence?: (equipmentId: string, holdId: string, evidenceType: EquipmentEvidenceType) => void;
}) {
  const [selected,setSelected]=useState(initialEquipmentId??"");
  const [requestedHoldId,setRequestedHoldId]=useState(initialHoldId);
  const [revision,setRevision]=useState(0);
  const selection=useEquipmentSelection(selected,canManage,false,revision);
  async function refreshRegister() {
    window.dispatchEvent(new CustomEvent("qms:equipment-changed", { detail: { equipmentId: selected } }));
  }

  return <section className="card form-stack equipment-register-style">
    <h3 ref={headingRef} tabIndex={-1}>Equipment compliance controls</h3>
    <p>Review system-created overdue compliance holds, record retrospective impact assessment, and clear holds only after current calibration or maintenance evidence supports release.</p>
    <div className="admin-form equipment-admin-form">
      <EquipmentPicker selected={selected} selection={selection} canManage={canManage} revision={revision} onRefresh={()=>setRevision(n=>n+1)}
        onSelect={id=>{setSelected(id);setRequestedHoldId(undefined);}}/>
      <div className="equipment-form-span">
        {selection.item && <EquipmentCompliancePanel key={selected} equipmentId={selected}
          initialHoldId={requestedHoldId} canManage={selection.canManage} onChanged={refreshRegister}
          onRecordEvidence={onRecordEvidence && selection.canManage && selection.item.status !== "RETIRED"
            ? (holdId, evidenceType) => onRecordEvidence(selected, holdId, evidenceType)
            : undefined}
        />}
      </div>
    </div>
  </section>;
}
