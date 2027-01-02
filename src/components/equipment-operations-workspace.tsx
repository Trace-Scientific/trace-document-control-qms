"use client";

import { useEffect, useRef, useState } from "react";
import type { EquipmentEvidenceType } from "@/lib/equipment/workspace-selection";
import { EquipmentManagementWorkspace } from "./equipment-management-workspace";
import { EquipmentComplianceEvidenceWorkspace } from "./equipment-compliance-evidence-workspace";
import { EquipmentScheduleCorrectionWorkspace } from "./equipment-schedule-correction-workspace";
import { EquipmentComplianceWorkspace } from "./equipment-compliance-workspace";

type HoldShortcut = { id: string; holdId?: string; revision: number };
type EvidenceShortcut = { id: string; evidenceType: EquipmentEvidenceType; holdId?: string; revision: number };

export function EquipmentOperationsWorkspace({ today, canManage,initialEquipmentId,initialHoldId }: { today: string; canManage: boolean;initialEquipmentId?:string;initialHoldId?:string }) {
  const [holdTarget, setHoldTarget] = useState<HoldShortcut | null>(initialEquipmentId&&initialHoldId?{id:initialEquipmentId,holdId:initialHoldId,revision:1}:null);
  const [evidenceTarget, setEvidenceTarget] = useState<EvidenceShortcut | null>(null);
  const [holdsLoaded,setHoldsLoaded]=useState(Boolean(initialEquipmentId&&initialHoldId));
  const [evidenceLoaded,setEvidenceLoaded]=useState(false);
  const [correctionLoaded,setCorrectionLoaded]=useState(false);
  const registerHeading = useRef<HTMLHeadingElement>(null);
  const holdHeading = useRef<HTMLHeadingElement>(null);
  const evidenceHeading = useRef<HTMLHeadingElement>(null);
  const holdPanel = useRef<HTMLDetailsElement>(null);
  const evidencePanel = useRef<HTMLDetailsElement>(null);

  useEffect(() => {
    if (holdTarget && holdPanel.current) {
      holdPanel.current.open = true;
      holdHeading.current?.focus();
    }
  }, [holdTarget]);
  useEffect(() => {
    if (evidenceTarget && evidencePanel.current) {
      evidencePanel.current.open = true;
      evidenceHeading.current?.focus();
    }
  }, [evidenceTarget]);

  function reviewHolds(id: string, holdId?: string) {
    setHoldsLoaded(true);
    setHoldTarget(current => ({ id, holdId, revision: (current?.revision ?? 0) + 1 }));
  }

  function recordEvidence(id: string, evidenceType: EquipmentEvidenceType, holdId?: string) {
    setEvidenceLoaded(true);
    setEvidenceTarget(current => ({ id, evidenceType, holdId, revision: (current?.revision ?? 0) + 1 }));
  }

  return <>
    <EquipmentManagementWorkspace
      today={today}
      initialEquipmentId={initialEquipmentId}
      focusRecord={!initialHoldId}
      registerHeadingRef={registerHeading}
      canManage={canManage}
      onReviewHolds={reviewHolds}
      onRecordEvidence={canManage ? recordEvidence : undefined}
    />
    <details className="workspace-disclosure" ref={holdPanel} onToggle={e=>{if(e.currentTarget.open)setHoldsLoaded(true);}}>
      <summary>Compliance holds</summary>
      <div className="workspace-disclosure-content">
        {holdsLoaded&&<EquipmentComplianceWorkspace
          key={holdTarget?.revision ?? 0}
          canManage={canManage}
          headingRef={holdHeading}
          initialEquipmentId={holdTarget?.id}
          initialHoldId={holdTarget?.holdId}
          onRecordEvidence={canManage ? (id, holdId, type) => recordEvidence(id, type, holdId) : undefined}
        />}
      </div>
    </details>
    {canManage && <>
      <details className="workspace-disclosure" ref={evidencePanel} onToggle={e=>{if(e.currentTarget.open)setEvidenceLoaded(true);}}>
        <summary>Calibration and maintenance evidence</summary>
        <div className="workspace-disclosure-content">
          {evidenceLoaded&&<EquipmentComplianceEvidenceWorkspace
            key={evidenceTarget?.revision ?? 0}
            today={today}
            headingRef={evidenceHeading}
            initialEquipmentId={evidenceTarget?.id}
            initialEvidenceType={evidenceTarget?.evidenceType}
            onReturnToHold={evidenceTarget?.holdId ? () => {
              if (evidencePanel.current) evidencePanel.current.open = false;
              reviewHolds(evidenceTarget.id, evidenceTarget.holdId);
            } : undefined}
            onReturnToRegister={evidenceTarget && !evidenceTarget.holdId ? () => {
              if (evidencePanel.current) evidencePanel.current.open = false;
              (registerHeading.current??document.getElementById("equipment-management-heading"))?.focus();
            } : undefined}
          />}
        </div>
      </details>
      <details className="workspace-disclosure" onToggle={e=>{if(e.currentTarget.open)setCorrectionLoaded(true);}}>
        <summary>Schedule corrections</summary>
        <div className="workspace-disclosure-content">{correctionLoaded&&<EquipmentScheduleCorrectionWorkspace />}</div>
      </details>
    </>}
  </>;
}
