import type { AuthorizationContext } from "../security/authorization";
import { evaluateAuthorization, requireAuthorization } from "../security/authorization";
import type { QualityEventIntake, QualityEventLifecycleChange, QualityEventOwnerOption, QualityEventRegisterEntry } from "./events";
import type { CapaAssignmentChange, CapaEffectivenessHistoryEntry, CapaRecord } from "./capa";
import type { QualityInvestigationHistoryEntry } from "./investigations";
import { canReadQualityFollowUp,qualityFollowUpSources,type QualityFollowUpSource } from "./source-follow-up";
import type { QualitySourceOrigin } from "./source-origins";
import type { QualityClosureReadiness, QualityClosureRecord } from "./closure";

export type QualityEventWorkspaceSnapshot = {
  event: QualityEventRegisterEntry;
  intake: QualityEventIntake;
  lifecycle: QualityEventLifecycleChange[];
  lifecycleRevision: number;
  investigations: QualityInvestigationHistoryEntry[];
  actions: (CapaRecord & { ownerName?: string })[];
  effectivenessChecks: CapaEffectivenessHistoryEntry[];
  assignmentChanges: CapaAssignmentChange[];
  readiness: QualityClosureReadiness;
  closure: QualityClosureRecord | null;
  owners: QualityEventOwnerOption[];
  canManage: boolean;
  sources?:QualitySourceOrigin[];
};

export type JsonDates<T> = T extends Date ? string : T extends object ? { [K in keyof T]: JsonDates<T[K]> } : T;
export type QualityEventWorkspaceData = JsonDates<QualityEventWorkspaceSnapshot>;
export interface QualityEventWorkspaceStore {
  load(organizationId: string, eventId: string, canManage: boolean, readableSources:readonly QualityFollowUpSource[]): Promise<QualityEventWorkspaceSnapshot | null>;
}

export class QualityEventWorkspaceService {
  constructor(private readonly store: QualityEventWorkspaceStore) {}
  read(context: AuthorizationContext, eventId: string) {
    requireAuthorization(context, { organizationId: context.organizationId, permission: "quality_event.read" });
    const canManage = evaluateAuthorization(context, { organizationId: context.organizationId, permission: "quality_event.manage" }).allowed;
    return this.store.load(context.organizationId, eventId, canManage,qualityFollowUpSources.filter(source=>canReadQualityFollowUp(context,source)));
  }
}

export type QualityEventStep = "lifecycle" | "investigation" | "capa" | "closure";
export type QualityNextStep = { step: QualityEventStep; label: string; actionId?: string; createAction?: boolean; advance?: boolean };

// Guidance only. Every transition, evidence record and signature still requires
// an explicit authorized submission through its existing governed endpoint.
export function nextQualityStep(readiness: QualityClosureReadiness): QualityNextStep {
  if (readiness.status === "CLOSED") return { step: "closure", label: "Review signed closure" };
  if (readiness.status === "OPEN") return { step: "lifecycle", label: "Start investigation", advance: true };
  if (!readiness.hasInvestigation) return { step: "investigation", label: "Record investigation and root cause" };
  if (readiness.status === "INVESTIGATING") return { step: "lifecycle", label: "Advance to action required", advance: true };
  if (!readiness.totalActions) return { step: "capa", label: "Add CAPA action", createAction: true };
  if (readiness.openActions > 0) return { step: "capa", label: "Complete next open CAPA", actionId: readiness.nextOpenActionId ?? undefined };
  if (readiness.completedWithoutPass > 0) return { step: "capa", label: "Record next effectiveness check", actionId: readiness.nextEffectivenessActionId ?? undefined };
  if (readiness.status === "ACTION_REQUIRED") return { step: "lifecycle", label: "Advance to verification", advance: true };
  return { step: "closure", label: "Review closure prerequisites and sign" };
}

export function closurePrerequisitesMet(readiness: QualityClosureReadiness) {
  return readiness.status === "VERIFICATION" && readiness.hasInvestigation && readiness.totalActions > 0 &&
    readiness.openActions === 0 && readiness.completedWithoutPass === 0;
}
