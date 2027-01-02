import { createHash,randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { EquipmentAssignmentService } from "./assignment";
import { listMyWork,listSupervisorWork } from "../workspace/my-work-store";
import { listInspectionReadiness } from "../reporting/inspection-readiness-store";
import { collectReviewSnapshot } from "../audits/management-review-snapshots";
import type { AuthorizationContext } from "../security/authorization";
import type { MyWorkFilter } from "../workspace/my-work";
import { PrismaEquipmentStore } from "./equipment-store";
import { db } from "../db";
import { PrismaEquipmentComplianceStore } from "./compliance-store";
import { PrismaEquipmentRecallStore } from "./recall-store";
import { PrismaEquipmentOperationsStore } from "./operations-store";
import {readEquipmentRegister,exportEquipmentRegister} from "./register-store";
import {equipmentFilters,equipmentPageInput,equipmentExportInput,equipmentQuery,verifyEquipmentPage} from "./register-scope";

const enabled = process.env.RUN_DEMO_FIXTURE_INTEGRATION === "1";
const disposableUrl = "postgresql://trace_qms_test:local_integration_test_only@127.0.0.1:5433/trace_qms_integration_test?schema=public";

describe.skipIf(!enabled)("equipment register in migrated PostgreSQL", () => {
  beforeAll(async () => {
    expect(process.env.DATABASE_URL).toBe(disposableUrl);
    const [identity] = await db.$queryRaw<{ name: string; username: string }[]>`
      SELECT current_database() AS name, current_user AS username
    `;
    expect(identity).toEqual({ name: "trace_qms_integration_test", username: "trace_qms_test" });
  });
  afterAll(async () => db.$disconnect());

  async function createTenant() {
    const organization = await db.organization.create({ data: {
      loginCode: `equipment-${randomUUID()}`, legalName: "Synthetic equipment tenant", displayName: "Synthetic equipment tenant",
    } });
    const actor = await db.user.create({ data: {
      organizationId: organization.id, email: "equipment@example.invalid", firstName: "Synthetic", lastName: "Operator",
    } });
    const [item] = await db.$queryRaw<{ id: string }[]>`
      INSERT INTO "Equipment" ("organizationId", "equipmentNumber", "name", "status", "createdByUserId")
      VALUES (${organization.id}::uuid, 'EQ-001', 'Synthetic analyzer', 'ACTIVE', ${actor.id}::uuid)
      RETURNING "id"
    `;
    return { organizationId: organization.id, actorId: actor.id, equipmentId: item.id };
  }

  it("pages the tenant equipment register, verifies exact identity and exports all matching metadata with a digest receipt",async()=>{
    const {organizationId,actorId,equipmentId}=await createTenant(),foreign=await createTenant();
    const scope={scopeType:"ORGANIZATION",scopeId:null} as const;
    const context:AuthorizationContext={organizationId,userId:actorId,userState:"ACTIVE",grants:["equipment.read","equipment.manage"].map(permission=>({...scope,permission}))};
    const reader={...context,grants:[{...scope,permission:"equipment.read"}]},managerOnly={...context,grants:[{...scope,permission:"equipment.manage"}]};
    await db.$executeRaw`INSERT INTO "Equipment" ("organizationId","equipmentNumber","name",status,"createdByUserId","calibrationRequired","calibrationIntervalDays","nextCalibrationDueAt")
      SELECT ${organizationId}::uuid,'REG-'||lpad(n::text,3,'0'),'=Synthetic 100% analyzer','ACTIVE',${actorId}::uuid,true,30,
        (CURRENT_TIMESTAMP AT TIME ZONE 'UTC')::date+CASE WHEN n=1 THEN -1 ELSE 30 END FROM generate_series(1,55) n`;
    const filters=equipmentFilters.parse({query:"100%",view:"calibration-attention",status:"ACTIVE"});
    const first=await readEquipmentRegister(context,equipmentPageInput.parse({...filters,page:1})),second=await readEquipmentRegister(reader,equipmentPageInput.parse({...filters,page:2}));
    expect(first).toMatchObject({total:55,hasMore:true,canManage:true,shortcuts:{calibration:55},analytics:{total:56,calibrationDue30:54}});
    expect(second).toMatchObject({total:55,hasMore:false,canManage:false});
    expect(first.rows).toHaveLength(50);expect(second.rows).toHaveLength(5);
    expect(new Set([...first.rows,...second.rows].map(r=>r.id)).size).toBe(55);
    expect(first.rows[0]).toMatchObject({equipmentNumber:"REG-001",usable:false});
    expect(verifyEquipmentPage(JSON.parse(JSON.stringify(first)),filters,1,true).rows).toHaveLength(50);
    expect((await readEquipmentRegister(reader,equipmentPageInput.parse({view:"overdue"}))).total).toBe(1);
    expect((await readEquipmentRegister(reader,equipmentPageInput.parse({query:"100_"}))).total).toBe(0);
    expect(await readEquipmentRegister(reader,equipmentPageInput.parse({equipmentId}))).toMatchObject({total:1,analytics:null,shortcuts:null,rows:[{id:equipmentId}]});
    expect(await readEquipmentRegister(context,equipmentPageInput.parse({equipmentId:foreign.equipmentId}))).toMatchObject({total:0,rows:[],analytics:null,shortcuts:null});
    await expect(readEquipmentRegister(managerOnly,equipmentPageInput.parse({}))).rejects.toThrow("Access denied");
    const input=equipmentExportInput.parse({...filters,reason:"Inspection evidence"});
    await expect(exportEquipmentRegister(reader,input)).rejects.toThrow("Access denied");
    const result=await exportEquipmentRegister(context,input);
    expect(result.rowCount).toBe(55);expect(result.csv).toContain("'=Synthetic 100% analyzer");
    expect(result.csv).not.toContain(organizationId);expect(result.csv).not.toContain(equipmentId);
    expect(result.sha256).toBe(createHash("sha256").update(result.csv).digest("hex"));
    expect(result.scopeSha256).toBe(createHash("sha256").update(equipmentQuery(filters,1)).digest("hex"));
    expect(await db.auditEvent.findFirst({where:{organizationId,action:"EQUIPMENT_REGISTER_EXPORTED"}})).toMatchObject({reason:"Inspection evidence",newHash:result.sha256,metadata:{rowCount:55,scopeSha256:result.scopeSha256}});
  },60000);

  it("projects real equipment obligations once and preserves governed ownership through lifecycle and clearance",async()=>{
    const {organizationId,actorId,equipmentId}=await createTenant(),foreign=await createTenant();
    const reviewer=await db.user.create({data:{organizationId,email:"equipment-reviewer@example.invalid",firstName:"Synthetic",lastName:"Reviewer"}});
    const inactive=await db.user.create({data:{organizationId,email:"equipment-inactive@example.invalid",firstName:"Inactive",lastName:"Reviewer",status:"INACTIVE"}});
    const scope={scopeType:"ORGANIZATION",scopeId:null} as const;
    const context:AuthorizationContext={organizationId,userId:actorId,userState:"ACTIVE",grants:["equipment.read","equipment.manage"].map(permission=>({...scope,permission}))};
    const reader={...context,grants:[{...scope,permission:"equipment.read"}]},managerOnly={...context,grants:[{...scope,permission:"equipment.manage"}]};
    const reporter={...reader,grants:[...reader.grants,{...scope,permission:"report.read"}]};
    const outsider={...context,organizationId:foreign.organizationId,userId:foreign.actorId};
    const service=new EquipmentAssignmentService(),recalls=new PrismaEquipmentRecallStore(),compliance=new PrismaEquipmentComplianceStore(),register=new PrismaEquipmentOperationsStore();
    const now=new Date("2026-12-30T20:00:00Z"),filter:MyWorkFilter={source:"EQUIPMENT",priority:"ALL",search:"",page:1};
    await db.$executeRaw`UPDATE "Equipment" SET "calibrationRequired"=true,"calibrationIntervalDays"=30,"nextCalibrationDueAt"='2000-01-01',
      "maintenanceRequired"=true,"maintenanceIntervalDays"=30,"nextMaintenanceDueAt"='2099-01-01' WHERE id=${equipmentId}::uuid`;
    const [hold]=await db.$queryRaw<{id:string}[]>`INSERT INTO "EquipmentComplianceHold"("organizationId","equipmentId",kind,"dueAt")
      VALUES (${organizationId}::uuid,${equipmentId}::uuid,'CALIBRATION_OVERDUE','2000-01-01') RETURNING id`;
    const target={organizationId,equipmentId,actorUserId:actorId};
    const recall=await recalls.open({...target,reason:"Private recall reason",scopeSummary:"Private recall scope"});
    expect(await service.detail(reader,equipmentId)).toMatchObject({eligible:true,history:[],owners:[]});
    expect((await service.detail(context,equipmentId))?.owners.map(u=>u.id).sort()).toEqual([actorId,reviewer.id].sort());
    expect(await service.detail(outsider,equipmentId)).toBeNull();
    expect((await listMyWork(reader,filter,now)).total).toBe(0);
    expect((await listSupervisorWork(context,filter,now)).items).toMatchObject([{id:equipmentId,priority:"OVERDUE",dueOn:"2000-01-01",stage:expect.stringContaining("Assignment required")}]);
    const readiness=(await listInspectionReadiness(reporter,"EQUIPMENT")).sections[0];
    expect(readiness).toMatchObject({total:3,overdue:1,byIssue:expect.arrayContaining([{issue:"Equipment accountability gap",count:1},{issue:"Open equipment recall",count:1}])});
    expect((await collectReviewSnapshot(db,reader,"EQUIPMENT")).metrics).toMatchObject({"Equipment with accountability gaps":1,"Equipment with open recalls":1});
    const initial={ownerUserId:actorId,expectedVersion:0,reason:"Private assignment reason"};
    await expect(service.revise(reader,equipmentId,initial)).rejects.toThrow("Access denied");
    await expect(service.revise(managerOnly,equipmentId,initial)).rejects.toThrow("Access denied");
    await expect(service.revise(outsider,equipmentId,{...initial,ownerUserId:foreign.actorId})).rejects.toThrow("unavailable");
    await expect(service.revise(context,equipmentId,{...initial,ownerUserId:foreign.actorId})).rejects.toThrow("active user");
    await expect(service.revise(context,equipmentId,{...initial,ownerUserId:inactive.id})).rejects.toThrow("active user");
    await service.revise(context,equipmentId,initial);
    expect((await listMyWork(reader,filter,now)).items).toMatchObject([{id:equipmentId,priority:"OVERDUE",stage:expect.stringContaining("Open recall")}]);
    expect(JSON.stringify(await listSupervisorWork(context,filter,now))).not.toMatch(/Private recall reason|Private recall scope|Private assignment reason/);
    expect((await register.workspace(organizationId))[0]).toMatchObject({usable:false,activeHoldCount:1,openRecallCount:1});
    const change={ownerUserId:reviewer.id,expectedVersion:1,reason:"Reassign"};
    const results=await Promise.allSettled([service.revise(context,equipmentId,change),service.revise(context,equipmentId,change)]);
    expect(results.filter(r=>r.status==="fulfilled")).toHaveLength(1);expect(results.filter(r=>r.status==="rejected")).toHaveLength(1);
    expect((await listMyWork(reader,filter,now)).total).toBe(0);
    const assigned={...reader,userId:reviewer.id};
    expect((await listMyWork(assigned,filter,now)).items).toMatchObject([{id:equipmentId,priority:"OVERDUE"}]);
    await expect(db.$executeRaw`UPDATE "EquipmentAssignment" SET reason='Overwrite' WHERE "equipmentId"=${equipmentId}::uuid`).rejects.toThrow();
    await expect(db.$executeRaw`DELETE FROM "EquipmentAssignment" WHERE "equipmentId"=${equipmentId}::uuid`).rejects.toThrow();
    await expect(db.$executeRaw`INSERT INTO "EquipmentAssignment" ("organizationId","equipmentId",version,"ownerUserId","actorUserId",reason)
      VALUES (${organizationId}::uuid,${equipmentId}::uuid,4,${actorId}::uuid,${actorId}::uuid,'Skip version')`).rejects.toThrow();
    await expect(recalls.close({...target,recallId:recall.id,reason:"Cannot close"})).rejects.toThrow("compliance holds remain active");
    await expect(compliance.clearHold({...target,holdId:hold.id,reason:"Cannot clear"})).rejects.toThrow("evidence");
    await db.user.update({where:{id:reviewer.id},data:{status:"INACTIVE"}});
    expect((await listMyWork(assigned,filter,now)).total).toBe(0);
    expect((await listSupervisorWork(context,filter,now)).items[0].stage).toContain("Owner unavailable");
    await db.$executeRaw`UPDATE "Equipment" SET "nextCalibrationDueAt"='2099-02-01' WHERE id=${equipmentId}::uuid`;
    await compliance.clearHold({...target,holdId:hold.id,reason:"Verified synthetic hold clearance"});
    expect((await listSupervisorWork(context,filter,now)).items).toMatchObject([{id:equipmentId,dueOn:"2099-01-01",priority:"ATTENTION",stage:expect.stringContaining("Open recall")}]);
    await new PrismaEquipmentStore().transition({...target,status:"RETIRED",reason:"Retire instrument; preserve recall"});
    await service.revise(context,equipmentId,{ownerUserId:actorId,expectedVersion:2,reason:"Resolve outstanding retired recall"});
    expect((await listMyWork(reader,filter,now)).items).toMatchObject([{id:equipmentId,priority:"ATTENTION",dueOn:null,stage:"Open recall"}]);
    await recalls.close({...target,recallId:recall.id,reason:"Verified recall close"});
    expect((await listSupervisorWork(context,filter,now)).total).toBe(0);
    expect((await listInspectionReadiness(reporter,"EQUIPMENT")).sections[0].total).toBe(0);
    expect(await service.detail(context,equipmentId)).toMatchObject({eligible:false,owners:[],history:[{version:3,ownerUserId:actorId},{version:2,ownerUserId:reviewer.id},{version:1,ownerUserId:actorId}]});
    await expect(service.revise(context,equipmentId,{...change,expectedVersion:3})).rejects.toThrow("no remaining assignable work");
    expect(await db.auditEvent.count({where:{organizationId,action:"EQUIPMENT_ASSIGNMENT_REVISED"}})).toBe(3);
  },60000);

  it("counts only open recalls and active holds on the tenant's equipment", async () => {
    const { organizationId, actorId, equipmentId } = await createTenant();
    const other = await createTenant();
    await db.$executeRaw`
      INSERT INTO "EquipmentRecall"
        ("organizationId", "equipmentId", "reason", "scopeSummary", "openedByUserId", "status", "closedByUserId", "closedAt", "closureReason")
      VALUES
        (${organizationId}::uuid, ${equipmentId}::uuid, 'Open recall', 'Synthetic scope', ${actorId}::uuid, 'OPEN', NULL, NULL, NULL),
        (${organizationId}::uuid, ${equipmentId}::uuid, 'Prior recall', 'Synthetic scope', ${actorId}::uuid, 'CLOSED',
         ${actorId}::uuid, CURRENT_TIMESTAMP, 'Closed for test')
    `;
    await db.$executeRaw`
      INSERT INTO "EquipmentComplianceHold" ("organizationId", "equipmentId", "kind", "dueAt")
      VALUES
        (${organizationId}::uuid, ${equipmentId}::uuid, 'CALIBRATION_OVERDUE', CURRENT_DATE - 2),
        (${organizationId}::uuid, ${equipmentId}::uuid, 'MAINTENANCE_OVERDUE', CURRENT_DATE - 1)
    `;

    const store = new PrismaEquipmentOperationsStore();
    await expect(store.workspace(organizationId)).resolves.toEqual([
      expect.objectContaining({ id: equipmentId, activeHoldCount: 2, readyHoldCount: 0, firstReadyHoldId: null, openRecallCount: 1, usable: false }),
    ]);
    await expect(store.workspace(other.organizationId)).resolves.toEqual([
      expect.objectContaining({ id: other.equipmentId, activeHoldCount: 0, readyHoldCount: 0, firstReadyHoldId: null, openRecallCount: 0, usable: true }),
    ]);
  });

  it("keeps a recall open through hold readiness and clearance, then audits closure", async () => {
    const { organizationId, actorId, equipmentId } = await createTenant();
    const other = await createTenant();
    const store = new PrismaEquipmentRecallStore();
    const compliance = new PrismaEquipmentComplianceStore();
    const register = new PrismaEquipmentOperationsStore();
    const target = { organizationId, equipmentId, actorUserId: actorId };
    const recall = await store.open({ ...target, reason: "Synthetic recall", scopeSummary: "Synthetic runs" });
    expect(recall.status).toBe("OPEN");
    await expect(store.list(other.organizationId, equipmentId)).resolves.toEqual([]);
    await expect(register.workspace(organizationId)).resolves.toEqual([
      expect.objectContaining({ id: equipmentId, usable: false, openRecallCount: 1 }),
    ]);

    const [hold] = await db.$queryRaw<{ id: string }[]>`
      INSERT INTO "EquipmentComplianceHold" ("organizationId", "equipmentId", "kind", "dueAt")
      VALUES (${organizationId}::uuid, ${equipmentId}::uuid, 'CALIBRATION_OVERDUE', CURRENT_DATE - 1)
      RETURNING "id"
    `;
    const resolution = { ...target, recallId: recall.id, reason: "Synthetic corrective work completed" };
    await expect(store.close(resolution)).rejects.toThrow("compliance holds remain active");
    await expect(register.workspace(organizationId)).resolves.toEqual([
      expect.objectContaining({ id: equipmentId, activeHoldCount: 1, readyHoldCount: 0, firstReadyHoldId: null, openRecallCount: 1, usable: false }),
    ]);
    await db.$executeRaw`
      UPDATE "Equipment" SET "calibrationRequired" = true, "calibrationIntervalDays" = 30,
        "nextCalibrationDueAt" = CURRENT_DATE + 30
      WHERE "organizationId" = ${organizationId}::uuid AND "id" = ${equipmentId}::uuid
    `;
    await expect(register.workspace(organizationId)).resolves.toEqual([
      expect.objectContaining({ id: equipmentId, activeHoldCount: 1, readyHoldCount: 1, firstReadyHoldId: hold.id, openRecallCount: 1, usable: false }),
    ]);
    await expect(store.close(resolution)).rejects.toThrow("compliance holds remain active");
    await compliance.clearHold({ ...target, holdId: hold.id, reason: "Synthetic hold clearance" });
    await expect(register.workspace(organizationId)).resolves.toEqual([
      expect.objectContaining({ id: equipmentId, activeHoldCount: 0, readyHoldCount: 0, openRecallCount: 1, usable: false }),
    ]);
    await expect(store.close(resolution)).resolves.toMatchObject({ status: "CLOSED", closureReason: resolution.reason });
    await expect(store.list(organizationId, equipmentId)).resolves.toEqual([
      expect.objectContaining({ id: recall.id, status: "CLOSED", reason: "Synthetic recall", scopeSummary: "Synthetic runs" }),
    ]);
    await expect(register.workspace(organizationId)).resolves.toEqual([
      expect.objectContaining({ id: equipmentId, usable: true, openRecallCount: 0 }),
    ]);
    const audit = await db.auditEvent.findMany({ where: { organizationId, entityId: equipmentId, action: {
      in: ["EQUIPMENT_RECALL_OPENED", "EQUIPMENT_COMPLIANCE_HOLD_CLEARED", "EQUIPMENT_RECALL_CLOSED"],
    } } });
    expect(audit.map(row => row.action).sort()).toEqual([
      "EQUIPMENT_COMPLIANCE_HOLD_CLEARED", "EQUIPMENT_RECALL_CLOSED", "EQUIPMENT_RECALL_OPENED",
    ]);
  });

  it("checks the corresponding due date for each hold and audits eligible clearance", async () => {
    const { organizationId, actorId, equipmentId } = await createTenant();
    const other = await createTenant();
    await db.$executeRaw`
      INSERT INTO "EquipmentComplianceHold" ("organizationId", "equipmentId", "kind", "dueAt")
      VALUES
        (${organizationId}::uuid, ${equipmentId}::uuid, 'CALIBRATION_OVERDUE', DATE '2026-01-01'),
        (${organizationId}::uuid, ${equipmentId}::uuid, 'MAINTENANCE_OVERDUE', DATE '2026-01-03')
    `;
    const store = new PrismaEquipmentComplianceStore();
    const register = new PrismaEquipmentOperationsStore();
    const initial = await store.listHolds(organizationId, equipmentId);
    expect(initial).toHaveLength(2);
    for (const hold of initial) expect(hold).toMatchObject({ currentDueAt: null, canClear: false });
    await expect(store.listHolds(other.organizationId, equipmentId)).resolves.toEqual([]);

    await db.$executeRaw`
      UPDATE "Equipment" SET "calibrationRequired" = true, "calibrationIntervalDays" = 30,
        "nextCalibrationDueAt" = DATE '2026-01-02', "maintenanceRequired" = true, "maintenanceIntervalDays" = 30,
        "nextMaintenanceDueAt" = DATE '2026-01-03'
      WHERE "organizationId" = ${organizationId}::uuid AND "id" = ${equipmentId}::uuid
    `;
    const holds = await store.listHolds(organizationId, equipmentId);
    const calibration = holds.find(hold => hold.kind === "CALIBRATION_OVERDUE")!;
    const maintenance = holds.find(hold => hold.kind === "MAINTENANCE_OVERDUE")!;
    expect(calibration).toMatchObject({ canClear: true, currentDueAt: new Date("2026-01-02") });
    expect(maintenance).toMatchObject({ canClear: false, currentDueAt: new Date("2026-01-03") });
    await expect(register.workspace(organizationId)).resolves.toEqual([
      expect.objectContaining({ id: equipmentId, activeHoldCount: 2, readyHoldCount: 1, firstReadyHoldId: calibration.id, usable: false }),
    ]);
    await expect(register.workspace(other.organizationId)).resolves.toEqual([
      expect.objectContaining({ id: other.equipmentId, readyHoldCount: 0, firstReadyHoldId: null }),
    ]);

    const command = { organizationId, equipmentId, actorUserId: actorId, reason: "Synthetic calibration evidence" };
    await expect(store.clearHold({ ...command, holdId: maintenance.id })).rejects.toThrow("does not support clearing this hold");
    await db.$executeRaw`
      UPDATE "Equipment" SET "nextMaintenanceDueAt" = DATE '2026-01-04'
      WHERE "organizationId" = ${organizationId}::uuid AND "id" = ${equipmentId}::uuid
    `;
    await expect(register.workspace(organizationId)).resolves.toEqual([
      expect.objectContaining({ readyHoldCount: 2, firstReadyHoldId: calibration.id, usable: false }),
    ]);
    await expect(store.clearHold({ ...command, holdId: calibration.id })).resolves.toMatchObject({
      clearedAt: expect.any(Date), clearedByUserId: actorId, clearanceReason: command.reason,
    });
    expect(await store.listHolds(organizationId, equipmentId)).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: calibration.id, canClear: false, clearedAt: expect.any(Date) }),
      expect.objectContaining({ id: maintenance.id, canClear: true, clearedAt: null }),
    ]));
    await expect(register.workspace(organizationId)).resolves.toEqual([
      expect.objectContaining({ activeHoldCount: 1, readyHoldCount: 1, firstReadyHoldId: maintenance.id, usable: false }),
    ]);
    await expect(db.auditEvent.findMany({ where: {
      organizationId, entityId: equipmentId, action: "EQUIPMENT_COMPLIANCE_HOLD_CLEARED",
    } })).resolves.toEqual([expect.objectContaining({ actorUserId: actorId, reason: command.reason })]);
  });

  it("retains impact assessment details and scopes the resulting quality event number", async () => {
    const { organizationId, actorId, equipmentId } = await createTenant();
    const other = await createTenant();
    const [qualityEvent] = await db.$queryRaw<{ id: string }[]>`
      INSERT INTO "QualityEvent" ("organizationId", "eventNumber", "type", "severity", "summary", "discoveredAt", "reportedByUserId")
      VALUES (${organizationId}::uuid, 'QE-IMPACT-01', 'EQUIPMENT_FAILURE', 'MEDIUM', 'Synthetic impact', CURRENT_TIMESTAMP, ${actorId}::uuid)
      RETURNING "id"
    `;
    const [hold] = await db.$queryRaw<{ id: string }[]>`
      INSERT INTO "EquipmentComplianceHold" ("organizationId", "equipmentId", "kind", "dueAt")
      VALUES (${organizationId}::uuid, ${equipmentId}::uuid, 'CALIBRATION_OVERDUE', CURRENT_DATE - 1)
      RETURNING "id"
    `;
    const store = new PrismaEquipmentComplianceStore();
    const assessment = await store.createImpact({
      organizationId, equipmentId, actorUserId: actorId, holdId: hold.id, qualityEventId: qualityEvent.id,
      disposition: "POTENTIAL_IMPACT", scopeSummary: "Synthetic runs", rationale: "Synthetic follow-up needed",
    });

    const [history] = await store.listImpactHistory(organizationId, equipmentId, true);
    expect(history).toEqual({
      id: assessment.id, holdId: hold.id, disposition: "POTENTIAL_IMPACT", scopeSummary: "Synthetic runs",
      rationale: "Synthetic follow-up needed", assessorName: "Synthetic Operator", qualityEventNumber: "QE-IMPACT-01", qualityEventId: qualityEvent.id,
      assessedAt: assessment.assessedAt,
    });
    await expect(store.listImpactHistory(organizationId, equipmentId, false)).resolves.toEqual([
      expect.objectContaining({ id: assessment.id, qualityEventNumber: null, qualityEventId: null }),
    ]);
    await expect(store.listImpactHistory(other.organizationId, equipmentId, true)).resolves.toEqual([]);
    await expect(store.listImpactHistory(organizationId, other.equipmentId, true)).resolves.toEqual([]);
  });
});
