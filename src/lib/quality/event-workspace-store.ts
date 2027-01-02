import { Prisma } from "@prisma/client";
import { db } from "../db";
import { PrismaQualityEventStore } from "./events-store";
import { PrismaQualityInvestigationStore } from "./investigations-store";
import { PrismaQualityCapaStore } from "./capa-store";
import { PrismaQualityClosureStore } from "./closure-store";
import { listQualitySourceOrigins } from "./source-origins-store";
import type { QualityFollowUpSource } from "./source-follow-up";
import type { QualityEventWorkspaceStore } from "./event-workspace";

export class PrismaQualityEventWorkspaceStore implements QualityEventWorkspaceStore {
  async load(organizationId: string, eventId: string, canManage: boolean, readableSources:readonly QualityFollowUpSource[]) {
    // All displayed stages and closure gates come from the same read-only
    // tenant snapshot, not independently refreshed or partially loaded panels.
    return db.$transaction(async tx => {
      const events = new PrismaQualityEventStore(tx);
      const event = await events.getEvent(organizationId, eventId);
      if (!event) return null;
      const investigationsStore = new PrismaQualityInvestigationStore(tx);
      const capa = new PrismaQualityCapaStore(tx);
      const closureStore = new PrismaQualityClosureStore(tx);
      const [intake, lifecycle, investigations, actions, effectivenessChecks, assignmentChanges, readiness, closure, owners,sources] = await Promise.all([
        events.getIntake(organizationId, eventId),
        events.listLifecycleHistory(organizationId, eventId),
        investigationsStore.list(organizationId, eventId),
        capa.list(organizationId, eventId),
        capa.listEffectivenessHistory(organizationId, eventId),
        capa.listAssignmentHistory(organizationId, eventId),
        closureStore.loadReadiness(organizationId, eventId),
        event.status === "CLOSED" ? closureStore.loadClosure(organizationId, eventId) : Promise.resolve(null),
        canManage && event.status !== "CLOSED" ? events.listAssignableOwners(organizationId) : Promise.resolve([]),
        listQualitySourceOrigins(tx,organizationId,eventId,readableSources),
      ]);
      if (!intake || !readiness) throw new Error("Incomplete quality event snapshot");
      return { event, intake, lifecycle, lifecycleRevision: lifecycle.length, investigations, actions, effectivenessChecks, assignmentChanges,
        readiness, closure, owners, canManage,sources };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
  }
}
