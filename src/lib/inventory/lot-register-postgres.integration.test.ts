import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "../db";
import type { AuthorizationContext } from "../security/authorization";
import { InventoryService } from "./inventory";
import { PrismaInventoryStore } from "./inventory-store";
import { InventoryTraceabilityService } from "./inventory-traceability";
import { InventoryControlsService } from "./inventory-controls";
import { InventoryAutomationService } from "./inventory-automation";
import { InventoryWorkspaceService } from "./inventory-workspace";
import { listInventoryLabelHistory } from "./inventory-label-history";
import { findAcceptanceCertificate } from "./acceptance-certificate";
import { findAcceptanceEvidenceFile, findReceiptEvidenceFile } from "./lot-evidence-download";
import { listLotDispositionHistory } from "./lot-disposition-history";
import { listReceiptLocations } from "./receipt-location-directory";
import { listStockHistory } from "./stock-history";
import { listInventoryEvidence } from "./lot-evidence-policy";

const enabled = process.env.RUN_DEMO_FIXTURE_INTEGRATION === "1";
const disposableUrl = "postgresql://trace_qms_test:local_integration_test_only@127.0.0.1:5433/trace_qms_integration_test?schema=public";

describe.skipIf(!enabled)("inventory receiving in migrated PostgreSQL", () => {
  beforeAll(async () => {
    expect(process.env.DATABASE_URL).toBe(disposableUrl);
    const [identity] = await db.$queryRaw<{ name: string; username: string }[]>`
      SELECT current_database() AS name, current_user AS username
    `;
    expect(identity).toEqual({ name: "trace_qms_integration_test", username: "trace_qms_test" });
  });
  afterAll(() => db.$disconnect());

  async function createContext(...permissions: string[]): Promise<AuthorizationContext> {
    const organization = await db.organization.create({ data: {
      loginCode: `inventory-${randomUUID()}`, legalName: "Synthetic inventory tenant", displayName: "Synthetic inventory tenant",
    } });
    const user = await db.user.create({ data: {
      organizationId: organization.id, email: "inventory@example.invalid", firstName: "Synthetic", lastName: "Operator",
    } });
    return {
      organizationId: organization.id, userId: user.id, userState: "ACTIVE",
      grants: permissions.map(permission => ({ permission, scopeType: "ORGANIZATION", scopeId: null })),
    };
  }

  it("registers a material and receives a lot without posting inventory or exposing the lot to another tenant", async () => {
    const service = new InventoryService(new PrismaInventoryStore());
    const manager = await createContext("inventory.read", "inventory.manage");
    const other = await createContext("inventory.read");
    const reader = { ...manager, grants: manager.grants.filter(grant => grant.permission === "inventory.read") };
    const { organizationId, userId } = manager;
    const material = await service.createMaterial(manager, { organizationId, materialNumber: "MAT-001", name: "Sample tubes" });
    const receipt = {
      organizationId, materialId: material.id, lotNumber: "L-001", unitOfMeasure: "box", quantityReceived: 2.5,
      receivedAt: new Date("2026-11-27"), expirationDate: new Date("2027-11-27"),
    };
    expect(() => service.receiveLot(reader, receipt)).toThrow("Access denied");
    const lot = await service.receiveLot(manager, receipt);
    expect(lot).toMatchObject({ status: "RECEIVED", receiptPostedAt: null });
    expect(lot.quantityReceived?.toString()).toBe("2.5");
    await expect(service.listBalances(manager, organizationId, lot.id)).resolves.toEqual([]);
    await expect(service.listMaterials(reader, organizationId)).resolves.toEqual([expect.objectContaining({ id: material.id })]);
    await expect(service.listLots(reader, organizationId, material.id)).resolves.toEqual([expect.objectContaining({ id: lot.id })]);
    await expect(service.listLots(other, other.organizationId, material.id)).resolves.toEqual([]);
    expect(() => service.listLots(other, organizationId)).toThrow("Access denied");
    const audit = await db.auditEvent.findMany({ where: { organizationId, actorUserId: userId, entityId: { in: [material.id, lot.id] } } });
    expect(audit.map(event => event.action).sort()).toEqual(["MATERIAL_CREATED", "MATERIAL_LOT_RECEIVED"]);
  });

  it("receives a lot with its barcode atomically and rejects a concurrent duplicate in the same tenant", async () => {
    const inventory = new InventoryService(new PrismaInventoryStore());
    const manager = await createContext("inventory.read", "inventory.manage");
    const other = await createContext("inventory.read", "inventory.manage");
    const { organizationId, userId } = manager;
    const material = await inventory.createMaterial(manager, { organizationId, materialNumber: "MAT-001", name: "Sample tubes" });
    const receipt = { organizationId, materialId: material.id, receivedAt: new Date("2026-12-01"), barcodeValue: " SYNTHETIC-RECEIPT " };
    const results = await Promise.allSettled([
      inventory.receiveLot(manager, { ...receipt, lotNumber: "L-001" }),
      inventory.receiveLot(manager, { ...receipt, lotNumber: "L-002" }),
    ]);
    const savedLots = await inventory.listLots(manager, organizationId, material.id);
    expect(savedLots).toHaveLength(1);
    const [saved] = savedLots;
    expect(saved).toMatchObject({ barcodeValue: "SYNTHETIC-RECEIPT", status: "RECEIVED" });
    expect(results).toContainEqual({ status: "fulfilled", value: expect.objectContaining({ id: saved.id, barcodeValue: saved.barcodeValue }) });
    expect(results).toContainEqual({ status: "rejected", reason: expect.objectContaining({ message: "That barcode is already assigned to a lot." }) });

    const events = await db.auditEvent.findMany({ where: { organizationId, actorUserId: userId, entityType: "MaterialLot" } });
    expect(events).toHaveLength(2);
    expect(events).toEqual(expect.arrayContaining([
      expect.objectContaining({ action: "MATERIAL_LOT_RECEIVED", entityId: saved.id }),
      expect.objectContaining({ action: "MATERIAL_LOT_BARCODE_ASSIGNED", entityId: saved.id, metadata: { barcodeValue: "SYNTHETIC-RECEIPT" } }),
    ]));

    const otherMaterial = await inventory.createMaterial(other, { organizationId: other.organizationId, materialNumber: "MAT-001", name: "Sample tubes" });
    await expect(inventory.receiveLot(other, { ...receipt, organizationId: other.organizationId, materialId: otherMaterial.id, lotNumber: "L-001" }))
      .resolves.toMatchObject({ barcodeValue: "SYNTHETIC-RECEIPT" });
  });

  it("issues the expected barcode for the exact lot and preserves barcode and label audit history", async () => {
    const inventory = new InventoryService(new PrismaInventoryStore());
    const controls = new InventoryControlsService();
    const workspace = new InventoryWorkspaceService();
    const manager = await createContext("inventory.read", "inventory.manage");
    const other = await createContext("inventory.manage");
    const { organizationId, userId } = manager;
    const material = await inventory.createMaterial(manager, { organizationId, materialNumber: "MAT-001", name: "Sample tubes" });
    const receipt = { organizationId, materialId: material.id, receivedAt: new Date("2026-12-01"), expirationDate: new Date("2027-12-01") };
    const first = await inventory.receiveLot(manager, { ...receipt, lotNumber: "L-001" });
    const second = await inventory.receiveLot(manager, { ...receipt, lotNumber: "L-002", expirationDate: null });
    expect(first.receivedAt.toISOString()).toBe("2026-12-01T00:00:00.000Z");
    expect(first.expirationDate?.toISOString()).toBe("2027-12-01T00:00:00.000Z");
    expect(await inventory.listLots(manager, organizationId, material.id)).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: first.id, expirationDate: new Date("2027-12-01") }),
      expect.objectContaining({ id: second.id, expirationDate: null }),
    ]));
    const exactLot = { organizationId, lotId: first.id };
    const assignment = { ...exactLot, barcodeValue: " SYNTHETIC-001 ", onlyIfUnassigned: true };

    await expect(workspace.issueLabel(manager, exactLot)).rejects.toThrow("requires an assigned barcode");
    await expect(controls.assignBarcode(manager, assignment)).resolves.toEqual({ lotId: first.id, barcodeValue: "SYNTHETIC-001" });
    await expect(controls.resolveBarcode(manager, organizationId, "SYNTHETIC-001")).resolves.toMatchObject({ id: first.id, barcodeValue: "SYNTHETIC-001" });
    await expect(controls.resolveBarcode(manager, organizationId, "synthetic-001")).rejects.toThrow("Barcode not found");
    await expect(controls.assignBarcode(manager, { ...assignment, barcodeValue: "REPLACEMENT" })).rejects.toThrow("already has a barcode");
    await expect(controls.assignBarcode(manager, { ...assignment, lotId: second.id })).rejects.toThrow("already assigned to a lot");
    await expect(workspace.issueLabel(other, { ...exactLot, organizationId: other.organizationId })).rejects.toThrow("Material lot not found");
    await expect(workspace.issueLabel(manager, { ...exactLot, expectedBarcode: "REPLACEMENT" })).rejects.toThrow("barcode changed");

    const issued = await workspace.issueLabel(manager, { ...exactLot, expectedBarcode: "SYNTHETIC-001" });
    expect(issued.labelPayload).toEqual({ barcodeValue: "SYNTHETIC-001", materialNumber: "MAT-001", materialName: "Sample tubes", lotNumber: "L-001", status: "RECEIVED", expirationDate: "2027-12-01" });
    const rows = await db.$queryRaw<{ id: string; labelPayload: unknown }[]>`
      SELECT id, "labelPayload" FROM "InventoryLabelIssue" WHERE "organizationId" = ${organizationId}::uuid
    `;
    expect(rows).toEqual([{ id: issued.id, labelPayload: issued.labelPayload }]);
    const events = await db.auditEvent.findMany({ where: { organizationId, actorUserId: userId, entityId: first.id } });
    expect(events.filter(event => event.action === "MATERIAL_LOT_BARCODE_ASSIGNED")).toHaveLength(1);
    expect(events.filter(event => event.action === "INVENTORY_LABEL_ISSUED")).toEqual([
      expect.objectContaining({ metadata: { labelIssueId: issued.id, barcodeValue: "SYNTHETIC-001", labelPayload: issued.labelPayload } }),
    ]);

    const reader = { ...manager, grants: manager.grants.filter(grant => grant.permission === "inventory.read") };
    await expect(controls.resolveBarcode(reader, organizationId, "SYNTHETIC-001")).resolves.toMatchObject({ id: first.id });
    const otherReader = { ...other, grants: [{ permission: "inventory.read", scopeType: "ORGANIZATION" as const, scopeId: null }] };
    await expect(controls.resolveBarcode(otherReader, other.organizationId, "SYNTHETIC-001")).rejects.toThrow("Barcode not found");
    await expect(listInventoryLabelHistory(reader, first.id)).rejects.toThrow("Access denied");
    await expect(listInventoryLabelHistory(other, first.id)).resolves.toEqual({ entries: [], nextCursor: null });
    await expect(listInventoryLabelHistory(manager, second.id)).resolves.toEqual({ entries: [], nextCursor: null });

    await controls.assignBarcode(manager, { ...assignment, lotId: second.id, barcodeValue: "SYNTHETIC-002" });
    const secondIssue = await workspace.issueLabel(manager, { organizationId, lotId: second.id });
    expect(secondIssue.labelPayload.expirationDate).toBeNull();
    await expect(listInventoryLabelHistory(manager, first.id, secondIssue.id)).resolves.toEqual({ entries: [], nextCursor: null });

    const issues = [issued];
    for (let index = 0; index < 25; index++) {
      issues.push(await workspace.issueLabel(manager, exactLot));
    }
    const sorted = issues.toSorted((a, b) => b.issuedAt.getTime() - a.issuedAt.getTime() || b.id.localeCompare(a.id));
    const latestPage = await listInventoryLabelHistory(manager, first.id);
    expect(latestPage.entries.map(entry => entry.id)).toEqual(sorted.slice(0, 25).map(entry => entry.id));
    expect(latestPage.entries[0]).toMatchObject({ issuedBy: "Synthetic Operator", barcodeValue: "SYNTHETIC-001", status: "RECEIVED" });
    expect(latestPage.nextCursor).toBe(sorted[24].id);
    const olderPage = await listInventoryLabelHistory(manager, first.id, latestPage.nextCursor!);
    expect(olderPage.entries.map(entry => entry.id)).toEqual([sorted[25].id]);
    expect(olderPage.nextCursor).toBeNull();
  });

  it("expires accepted lots on the next UTC day and queues low-stock alerts only for authorized scopes", async () => {
    const inventory = new InventoryService(new PrismaInventoryStore());
    const automation = new InventoryAutomationService();
    const manager = await createContext("inventory.manage");
    const otherTenant = await createContext("inventory.manage");
    const { organizationId, userId } = manager;
    const material = await inventory.createMaterial(manager, { organizationId, materialNumber: "EXP-001", name: "Synthetic supply" });
    const otherMaterial = await inventory.createMaterial(otherTenant, {
      organizationId: otherTenant.organizationId, materialNumber: "EXP-001", name: "Other tenant supply",
    });
    const sites = await Promise.all(["Main store", "Other store"].map(name => db.site.create({ data: { organizationId, name } })));
    const [site, otherSite] = sites;
    const [department, otherDepartment] = await Promise.all(["Receiving", "Chemistry"].map(name =>
      db.department.create({ data: { organizationId, siteId: site.id, name } }),
    ));
    const asOf = await db.$queryRaw<{ today: string }[]>`
      SELECT to_char((CURRENT_TIMESTAMP AT TIME ZONE 'UTC')::date,'YYYY-MM-DD') AS today
    `;
    const seedAcceptedLot = async (org: string, actor: string, materialId: string, lotNumber: string, expirationShift: number | null) => {
      const [lot] = await db.$queryRaw<{ id: string }[]>`
        INSERT INTO "MaterialLot" ("organizationId","materialId","lotNumber","receivedAt","expirationDate","status","createdByUserId")
        VALUES (${org}::uuid,${materialId}::uuid,${lotNumber},${asOf[0].today}::date - 3,
          ${asOf[0].today}::date + ${expirationShift}::int,'ACCEPTED',${actor}::uuid)
        RETURNING id
      `;
      return lot;
    };
    const expired = await seedAcceptedLot(organizationId, userId, material.id, "YESTERDAY", -1);
    const current = await seedAcceptedLot(organizationId, userId, material.id, "TODAY", 0);
    const openEnded = await seedAcceptedLot(organizationId, userId, material.id, "NO-EXPIRATION", null);
    const untouched = await seedAcceptedLot(otherTenant.organizationId, otherTenant.userId, otherMaterial.id, "OTHER", -1);

    const permission = await db.permission.upsert({
      where: { key: "inventory.manage" }, create: { key: "inventory.manage" }, update: {},
    });
    const role = await db.role.create({ data: { organizationId, name: "Synthetic inventory role" } });
    await db.rolePermission.create({ data: { roleId: role.id, permissionId: permission.id } });
    const createOperator = (name: string, status: "ACTIVE" | "LOCKED") => db.user.create({ data: {
      organizationId, firstName: "Synthetic", lastName: name, email: `${name}@example.invalid`, status,
    } });
    const sameSite = await createOperator("same-site", "ACTIVE");
    const outsideSite = await createOperator("other-site", "ACTIVE");
    const sameDepartment = await createOperator("same-department", "ACTIVE");
    const outsideDepartment = await createOperator("other-department", "ACTIVE");
    const locked = await createOperator("locked-user", "LOCKED");
    await db.$executeRaw`
      INSERT INTO "UserRole" ("organizationId","userId","roleId","scopeType","scopeId")
      VALUES (${organizationId}::uuid,${userId}::uuid,${role.id}::uuid,'ORGANIZATION',NULL),
        (${organizationId}::uuid,${sameSite.id}::uuid,${role.id}::uuid,'SITE',${site.id}::uuid),
        (${organizationId}::uuid,${outsideSite.id}::uuid,${role.id}::uuid,'SITE',${otherSite.id}::uuid),
        (${organizationId}::uuid,${sameDepartment.id}::uuid,${role.id}::uuid,'DEPARTMENT',${department.id}::uuid),
        (${organizationId}::uuid,${outsideDepartment.id}::uuid,${role.id}::uuid,'DEPARTMENT',${otherDepartment.id}::uuid),
        (${organizationId}::uuid,${locked.id}::uuid,${role.id}::uuid,'ORGANIZATION',NULL)
    `;
    const [threshold] = await db.$queryRaw<{ id: string }[]>`
      INSERT INTO "InventoryLowStockThreshold" ("organizationId","materialId","departmentId","thresholdQuantity","unitOfMeasure","createdByUserId")
      VALUES (${organizationId}::uuid,${material.id}::uuid,${department.id}::uuid,5,'box',${userId}::uuid) RETURNING id
    `;
    const [event] = await db.$queryRaw<{ id: string }[]>`
      INSERT INTO "InventoryLowStockEvent" ("organizationId","thresholdId","quantityOnHand","thresholdQuantity","unitOfMeasure","openedAt")
      VALUES (${organizationId}::uuid,${threshold.id}::uuid,0,5,'box',CURRENT_TIMESTAMP - interval '2 days') RETURNING id
    `;
    await expect(automation.evaluate(otherTenant, organizationId)).rejects.toThrow("Access denied");
    await expect(automation.evaluate(manager, organizationId)).resolves.toEqual({ expiredLots: 1, notificationsQueued: 3 });
    await expect(automation.evaluate(manager, organizationId)).resolves.toEqual({ expiredLots: 0, notificationsQueued: 0 });
    const states = await db.$queryRaw<{ id: string; status: string }[]>`
      SELECT id,status::text FROM "MaterialLot"
      WHERE id IN (${expired.id}::uuid,${current.id}::uuid,${openEnded.id}::uuid,${untouched.id}::uuid)
    `;
    expect(states).toEqual(expect.arrayContaining([
      { id: expired.id, status: "EXPIRED" }, { id: current.id, status: "ACCEPTED" },
      { id: openEnded.id, status: "ACCEPTED" }, { id: untouched.id, status: "ACCEPTED" },
    ]));
    const changes = await db.$queryRaw<{ toStatus: string; sourceSystem: string | null }[]>`
      SELECT "toStatus"::text,"sourceSystem" FROM "MaterialLotStatusChange"
      WHERE "organizationId"=${organizationId}::uuid AND "materialLotId"=${expired.id}::uuid
    `;
    expect(changes).toEqual([{ toStatus: "EXPIRED", sourceSystem: "inventory-automation" }]);
    const notifications = await db.notificationOutbox.findMany({
      where: { organizationId, eventKey: `inventory-low-stock:${event.id}:level:1` },
      select: { recipientUserId: true, channel: true },
    });
    expect(notifications).toHaveLength(3);
    expect(notifications).toEqual(expect.arrayContaining([
      { recipientUserId: userId, channel: "IN_APP" },
      { recipientUserId: sameSite.id, channel: "IN_APP" },
      { recipientUserId: sameDepartment.id, channel: "IN_APP" },
    ]));
  });

  it("lists only tenant receipt locations and posts accepted stock to its recorded site and department", async () => {
    const service = new InventoryService(new PrismaInventoryStore());
    const manager = await createContext("inventory.read", "inventory.manage");
    const other = await createContext("inventory.read");
    const { organizationId } = manager;
    const site = await db.site.create({ data: { organizationId, name: "Main lab" } });
    const inactive = await db.site.create({ data: { organizationId, name: "Previous lab", active: false } });
    const otherSite = await db.site.create({ data: { organizationId: other.organizationId, name: "Other tenant site" } });
    const department = await db.department.create({ data: { organizationId, name: "Receiving", siteId: site.id } });
    const inactiveDepartment = await db.department.create({ data: { organizationId, name: "Old receiving", siteId: site.id, active: false } });
    const incorrectDepartment = await db.department.create({ data: { organizationId, name: "Shared facilities" } });
    const directory = await listReceiptLocations(manager);
    expect(directory.sites).toEqual([
      { id: site.id, name: "Main lab", active: true }, { id: inactive.id, name: "Previous lab", active: false },
    ]);
    expect(directory.departments.map(item => item.id)).toEqual([inactiveDepartment.id, department.id, incorrectDepartment.id]);
    await expect(listReceiptLocations(other)).resolves.toMatchObject({ sites: [{ id: otherSite.id }], departments: [] });
    await expect(listReceiptLocations({ ...manager, grants: [{ permission: "inventory.manage", scopeType: "ORGANIZATION", scopeId: null }] }))
      .rejects.toThrow("Access denied");

    const material = await service.createMaterial(manager, { organizationId, materialNumber: "MAT-001", name: "Sample tubes" });
    const receipt = {
      organizationId, materialId: material.id, lotNumber: "L-001", receivedAt: new Date("2026-11-27"),
      quantityReceived: 3, unitOfMeasure: "box", siteId: site.id, departmentId: department.id,
    };
    await expect(service.receiveLot(manager, { ...receipt, siteId: otherSite.id })).rejects.toThrow("Access denied");
    await expect(service.receiveLot(manager, { ...receipt, siteId: inactive.id, departmentId: null })).rejects.toThrow("Access denied");
    await expect(service.receiveLot(manager, { ...receipt, departmentId: incorrectDepartment.id })).rejects.toThrow("Access denied");
    await expect(service.receiveLot(manager, { ...receipt, departmentId: inactiveDepartment.id })).rejects.toThrow("Access denied");
    const lot = await service.receiveLot(manager, receipt);
    expect(lot).toMatchObject({ siteId: site.id, departmentId: department.id, status: "RECEIVED" });
    const audit = await db.auditEvent.findFirst({ where: { organizationId, entityId: lot.id, action: "MATERIAL_LOT_RECEIVED" } });
    expect(audit?.metadata).toMatchObject({ siteId: site.id, departmentId: department.id });
    await expect(service.listBalances(manager, organizationId, lot.id)).resolves.toEqual([]);

    const traceability = new InventoryTraceabilityService();
    const file = await db.fileObject.create({ data: {
      organizationId, storageKey: `synthetic/${randomUUID()}`, originalName: "acceptance.pdf", mimeType: "application/pdf",
      sizeBytes: BigInt(128), sha256: "0".repeat(64), status: "AVAILABLE", uploadedByUserId: manager.userId,
    } });
    await db.auditEvent.create({ data: {
      organizationId, actorUserId: manager.userId, entityType: "FileObject", entityId: file.id,
      action: "EVIDENCE_FILE_UPLOADED_PENDING_SCAN", newHash: file.sha256, metadata: { evidenceDomain: "INVENTORY" },
    } });
    const certificate = { organizationId, evidenceFileId: file.id, summary: "Synthetic acceptance evidence" };
    const transition = { organizationId, lotId: lot.id, reason: "Synthetic status review" };
    await expect(service.transitionLot(manager, { ...transition, status: "ACCEPTED" })).rejects.toThrow("acceptance certificate evidence");
    await traceability.createAcceptanceCertificate(manager, { ...certificate, lotId: lot.id });
    await service.transitionLot(manager, { ...transition, status: "ACCEPTED" });
    await service.transitionLot(manager, { ...transition, status: "QUARANTINED" });
    await service.transitionLot(manager, { ...transition, status: "ACCEPTED" });
    const balances = await service.listBalances(manager, organizationId, lot.id);
    expect(balances).toEqual([expect.objectContaining({ siteId: site.id, departmentId: department.id, unitOfMeasure: "box" })]);
    expect(balances[0].quantityOnHand.toString()).toBe("3");
    const stockAction = {
      organizationId, lotId: lot.id, siteId: site.id, departmentId: department.id,
      unitOfMeasure: "box", occurredAt: new Date(), reason: "Synthetic stock transaction",
    };
    await expect(service.transact(manager, { ...stockAction, transactionType: "CONSUMPTION", quantity: 4 }))
      .rejects.toThrow("negative stock");
    await service.transact(manager, { ...stockAction, transactionType: "CONSUMPTION", quantity: 1 });
    await service.transact(manager, { ...stockAction, transactionType: "ADJUSTMENT_IN", quantity: 2 });
    const [updatedBalance] = await service.listBalances(manager, organizationId, lot.id);
    expect(updatedBalance).toMatchObject({ siteId: site.id, departmentId: department.id, unitOfMeasure: "box" });
    expect(updatedBalance.quantityOnHand.toString()).toBe("4");
    const stockAudit = await db.auditEvent.findMany({
      where: { organizationId, actorUserId: manager.userId, entityId: lot.id, action: "INVENTORY_TRANSACTION_RECORDED" },
    });
    expect(stockAudit.map(event => event.metadata)).toEqual(expect.arrayContaining([
      expect.objectContaining({ transactionType: "CONSUMPTION", siteId: site.id, departmentId: department.id }),
      expect.objectContaining({ transactionType: "ADJUSTMENT_IN", siteId: site.id, departmentId: department.id }),
    ]));
    expect(stockAudit).toHaveLength(2);
    await service.transact(manager, {
      ...stockAction, siteId: null, departmentId: null, transactionType: "ADJUSTMENT_IN", quantity: 1,
      reason: "Synthetic unassigned stock",
    });
    const selectedLocation = { materialLotId: lot.id, siteId: site.id, departmentId: department.id };
    const history = await listStockHistory(manager, selectedLocation);
    expect(history.hasMore).toBe(false);
    expect(history.entries).toHaveLength(3);
    expect(history.entries).toEqual(expect.arrayContaining([
      expect.objectContaining({ transactionType: "RECEIPT", actorName: "Synthetic Operator", transferLocation: null }),
      expect.objectContaining({ transactionType: "CONSUMPTION", reason: stockAction.reason }),
      expect.objectContaining({ transactionType: "ADJUSTMENT_IN", reason: stockAction.reason }),
    ]));
    expect(history.entries.map(entry => entry.occurredAt)).toEqual(history.entries.map(entry => entry.occurredAt).sort().reverse());
    await expect(listStockHistory(manager, { ...selectedLocation, siteId: null, departmentId: null })).resolves.toMatchObject({
      entries: [expect.objectContaining({ reason: "Synthetic unassigned stock" })],
    });
    await expect(listStockHistory(other, selectedLocation)).resolves.toEqual({ entries: [], hasMore: false, nextCursor: null });
    await expect(listStockHistory({ ...manager, grants: [] }, selectedLocation)).rejects.toThrow("Access denied");

    const destination = await db.department.create({ data: { organizationId, name: "Secondary storage", siteId: site.id } });
    const transfer = {
      organizationId, lotId: lot.id, fromSiteId: site.id, fromDepartmentId: department.id,
      toSiteId: site.id, toDepartmentId: destination.id, quantity: 2, unitOfMeasure: "box",
      reason: "Synthetic department transfer", occurredAt: new Date(), transferKey: randomUUID(),
    };
    await expect(service.transfer(manager, { ...transfer, toSiteId: otherSite.id, toDepartmentId: null })).rejects.toThrow("Access denied");
    await expect(service.transfer(manager, { ...transfer, quantity: 5 })).rejects.toThrow("Insufficient source inventory");
    const moved = await service.transfer(manager, transfer);
    expect(moved.outbound).toMatchObject({ transactionType: "TRANSFER_OUT", departmentId: department.id });
    expect(moved.inbound).toMatchObject({ transactionType: "TRANSFER_IN", departmentId: destination.id });
    await expect(service.transfer(manager, transfer)).rejects.toThrow();
    const afterTransfer = await service.listBalances(manager, organizationId, lot.id);
    expect(afterTransfer.find(balance => balance.departmentId === department.id)?.quantityOnHand.toString()).toBe("2");
    expect(afterTransfer.find(balance => balance.departmentId === destination.id)?.quantityOnHand.toString()).toBe("2");
    expect(afterTransfer.find(balance => balance.siteId === null && balance.departmentId === null)?.quantityOnHand.toString()).toBe("1");
    const transfers = await db.auditEvent.findMany({ where: { organizationId, entityId: lot.id, action: "INVENTORY_TRANSFER_RECORDED" } });
    expect(transfers).toHaveLength(1);
    expect(transfers[0].metadata).toMatchObject({ outboundTransactionId: moved.outbound.id, inboundTransactionId: moved.inbound.id });
    const sourceHistory = await listStockHistory(manager, selectedLocation);
    const destinationLocation = { ...selectedLocation, departmentId: destination.id };
    expect(sourceHistory.entries.filter(entry => entry.transactionType === "TRANSFER_OUT")).toEqual([
      expect.objectContaining({ id: moved.outbound.id, transferLocation: destinationLocation }),
    ]);
    const destinationHistory = await listStockHistory(manager, destinationLocation);
    expect(destinationHistory.entries).toEqual([
      expect.objectContaining({ id: moved.inbound.id, transactionType: "TRANSFER_IN", transferLocation: selectedLocation }),
    ]);
    await expect(listStockHistory(other, destinationLocation)).resolves.toEqual({ entries: [], hasMore: false, nextCursor: null });

    const unassignedLot = await service.receiveLot(manager, { ...receipt, lotNumber: "L-002", siteId: null, departmentId: null });
    await traceability.createAcceptanceCertificate(manager, { ...certificate, lotId: unassignedLot.id });
    await service.transitionLot(manager, { ...transition, lotId: unassignedLot.id, status: "ACCEPTED" });
    await expect(service.listBalances(manager, organizationId, unassignedLot.id)).resolves.toEqual([
      expect.objectContaining({ siteId: null, departmentId: null, unitOfMeasure: "box" }),
    ]);
  });

  it("accepts a lot with evidence and posts the receipt once when reviewers submit concurrently", async () => {
    const service = new InventoryService(new PrismaInventoryStore());
    const manager = await createContext("inventory.read", "inventory.manage");
    const other = await createContext("inventory.manage");
    const { organizationId, userId } = manager;
    const material = await service.createMaterial(manager, { organizationId, materialNumber: "MAT-CERT", name: "Synthetic supplies" });
    const receipt = { organizationId, materialId: material.id, receivedAt: new Date("2026-11-27"), quantityReceived: 3, unitOfMeasure: "box" };
    const lot = await service.receiveLot(manager, { ...receipt, lotNumber: "CERT-001" });
    const file = await db.fileObject.create({ data: {
      organizationId, storageKey: `synthetic/${randomUUID()}`, originalName: "acceptance.txt", mimeType: "text/plain",
      sizeBytes: 8, sha256: "a".repeat(64), status: "PENDING_SCAN", uploadedByUserId: userId,
    } });
    const acceptance = {
      organizationId, lotId: lot.id, status: "ACCEPTED", reason: "Receipt inspected",
      acceptanceEvidenceFileId: file.id,
    } as const;
    expect(() => service.transitionLot(manager, { ...acceptance, status: "REJECTED" })).toThrow("only be submitted when accepting");
    await expect(service.transitionLot(other, { ...acceptance, organizationId: other.organizationId })).rejects.toThrow("Material lot not found");
    await expect(service.transitionLot(manager, acceptance)).rejects.toThrow("Available acceptance evidence file not found");
    expect(await service.listLots(manager, organizationId)).toMatchObject([{ status: "RECEIVED", hasAcceptanceCertificate: false }]);
    await expect(service.listBalances(manager, organizationId, lot.id)).resolves.toEqual([]);

    await db.fileObject.update({ where: { id: file.id }, data: { status: "AVAILABLE" } });
    await expect(service.transitionLot(manager, acceptance)).rejects.toThrow("Available acceptance evidence file not found");
    await expect(new InventoryTraceabilityService().createAcceptanceCertificate(manager, {
      organizationId, lotId: lot.id, evidenceFileId: file.id, summary: "Unrelated upload",
    })).rejects.toThrow("Available acceptance evidence file not found");

    await db.auditEvent.create({ data: {
      organizationId, actorUserId: userId, entityType: "FileObject", entityId: file.id,
      action: "EVIDENCE_FILE_UPLOADED_PENDING_SCAN", newHash: file.sha256, metadata: { evidenceDomain: "INVENTORY" },
    } });
    const results = await Promise.allSettled([
      service.transitionLot(manager, acceptance),
      service.transitionLot(manager, acceptance),
    ]);
    expect(results.map(result => result.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(await service.listLots(manager, organizationId)).toMatchObject([{ status: "ACCEPTED", hasAcceptanceCertificate: true }]);
    const [balance] = await service.listBalances(manager, organizationId, lot.id);
    expect(balance.quantityOnHand.toString()).toBe("3");
    const [certificate] = await db.$queryRaw<{ id: string; evidenceFileId: string; summary: string; createdAt: Date }[]>`
      SELECT id, "evidenceFileId", summary, "createdAt" FROM "MaterialLotAcceptanceCertificate"
      WHERE "organizationId" = ${organizationId}::uuid AND "materialLotId" = ${lot.id}::uuid
    `;
    expect(certificate).toMatchObject({ evidenceFileId: file.id, summary: acceptance.reason });
    await expect(findAcceptanceCertificate(organizationId, lot.id)).resolves.toEqual({
      summary: acceptance.reason, recordedBy: "Synthetic Operator", recordedAt: certificate.createdAt.toISOString(),
    });
    await expect(findAcceptanceCertificate(other.organizationId, lot.id)).resolves.toBeNull();
    await expect(findAcceptanceEvidenceFile(other.organizationId, lot.id, true)).resolves.toBeNull();
    await expect(findReceiptEvidenceFile(organizationId, lot.id, true)).resolves.toBeNull();
    await expect(findAcceptanceEvidenceFile(organizationId, lot.id, false))
      .resolves.toMatchObject({ id: file.id, certificateId: certificate.id });
    const audit = await db.auditEvent.findMany({ where: { organizationId, entityId: lot.id } });
    expect(audit.map(event => event.action).sort()).toEqual([
      "MATERIAL_LOT_ACCEPTANCE_CERTIFICATE_CREATED", "MATERIAL_LOT_RECEIPT_POSTED", "MATERIAL_LOT_RECEIVED", "MATERIAL_LOT_STATUS_CHANGED",
    ]);

    const blockedLot = await service.receiveLot(manager, { ...receipt, lotNumber: "CERT-002" });
    // Force the stock posting to fail after the certificate and disposition have been written.
    await db.$executeRaw`
      INSERT INTO "InventoryTransaction" ("organizationId", "materialLotId", "transactionType", quantity,
        "unitOfMeasure", reason, "referenceKey", "actorUserId")
      VALUES (${organizationId}::uuid, ${blockedLot.id}::uuid, 'ADJUSTMENT_IN', 1,
        'box', 'Synthetic conflicting reference', ${`lot-receipt:${blockedLot.id}`}, ${userId}::uuid)
    `;
    await expect(service.transitionLot(manager, { ...acceptance, lotId: blockedLot.id })).rejects.toThrow();
    const lots = await service.listLots(manager, organizationId);
    expect(lots.find(item => item.id === blockedLot.id)).toMatchObject({ status: "RECEIVED", hasAcceptanceCertificate: false });
    await expect(service.listBalances(manager, organizationId, blockedLot.id)).resolves.toEqual([]);
    const blockedAudit = await db.auditEvent.findMany({ where: { organizationId, entityId: blockedLot.id } });
    expect(blockedAudit.map(event => event.action)).toEqual(["MATERIAL_LOT_RECEIVED"]);
    await expect(findAcceptanceCertificate(organizationId, blockedLot.id)).resolves.toBeNull();
    await expect(findAcceptanceEvidenceFile(organizationId, blockedLot.id, true)).resolves.toBeNull();

    await db.fileObject.update({ where: { id: file.id }, data: { status: "QUARANTINED" } });
    await expect(findAcceptanceEvidenceFile(organizationId, lot.id, true)).resolves.toBeNull();
    await expect(findAcceptanceCertificate(organizationId, lot.id)).resolves.toMatchObject({ summary: acceptance.reason });
  });

  it("finds only available receipt evidence for the selected lot and tenant", async () => {
    const service = new InventoryService(new PrismaInventoryStore());
    const manager = await createContext("inventory.read", "inventory.manage");
    const otherTenant = await createContext("inventory.read", "document.read");
    const { organizationId, userId } = manager;
    const material = await service.createMaterial(manager, { organizationId, materialNumber: "MAT-EVIDENCE", name: "Synthetic supplies" });
    const receipt = { organizationId, materialId: material.id, receivedAt: new Date("2026-11-27") };

    async function createFile(name: string) {
      return db.fileObject.create({ data: {
        organizationId, storageKey: `synthetic/${randomUUID()}/${name}`, originalName: name, mimeType: "text/plain",
        sizeBytes: 8, sha256: "a".repeat(64), status: "AVAILABLE", uploadedByUserId: userId,
      } });
    }

    const inventoryFile = await createFile("inventory.txt");
    const legacyFile = await createFile("legacy.txt");
    const wrongHashFile = await createFile("different-checksum.txt");
    for (const [file, newHash] of [[inventoryFile, inventoryFile.sha256], [wrongHashFile, "b".repeat(64)]] as const) {
      await db.auditEvent.create({ data: {
        organizationId, actorUserId: userId, entityType: "FileObject", entityId: file.id,
        action: "EVIDENCE_FILE_UPLOADED_PENDING_SCAN", newHash, metadata: { evidenceDomain: "INVENTORY" },
      } });
    }
    const documentReader: AuthorizationContext = {
      ...manager, grants: [...manager.grants, { permission: "document.read", scopeType: "ORGANIZATION", scopeId: null }],
    };
    const inventoryLot = await service.receiveLot(manager, { ...receipt, lotNumber: "EVIDENCE-001", evidenceFileId: inventoryFile.id });
    const legacyLot = await service.receiveLot(manager, { ...receipt, lotNumber: "EVIDENCE-002" });
    const noFileLot = await service.receiveLot(manager, { ...receipt, lotNumber: "EVIDENCE-003" });
    await expect(service.receiveLot(documentReader, {
      ...receipt, lotNumber: "UNLINKED-LEGACY", evidenceFileId: legacyFile.id,
    })).rejects.toThrow("Access denied");
    await expect(service.receiveLot(manager, {
      ...receipt, lotNumber: "MISMATCHED-HASH", evidenceFileId: wrongHashFile.id,
    })).rejects.toThrow("Access denied");

    // Seed the links as they could have existed before the server checked provenance.
    await db.$executeRaw`
      UPDATE "MaterialLot" SET "evidenceFileId" = ${legacyFile.id}::uuid WHERE id = ${legacyLot.id}::uuid
    `;
    const wrongHashLot = await service.receiveLot(manager, { ...receipt, lotNumber: "EVIDENCE-004" });
    await db.$executeRaw`
      UPDATE "MaterialLot" SET "evidenceFileId" = ${wrongHashFile.id}::uuid WHERE id = ${wrongHashLot.id}::uuid
    `;
    await expect(listInventoryEvidence(manager)).resolves.toEqual([expect.objectContaining({ id: inventoryFile.id })]);
    expect((await listInventoryEvidence(documentReader)).map(file => file.id)).toEqual(expect.arrayContaining([legacyFile.id, inventoryFile.id]));
    await expect(listInventoryEvidence(otherTenant)).resolves.toEqual([]);
    await expect(service.receiveLot(manager, {
      ...receipt, lotNumber: "LEGACY-DENIED", evidenceFileId: legacyFile.id,
    })).rejects.toThrow("Access denied");
    await expect(service.receiveLot(documentReader, {
      ...receipt, lotNumber: "LEGACY-REUSED", evidenceFileId: legacyFile.id,
    })).resolves.toMatchObject({ evidenceFileId: legacyFile.id });

    await expect(findReceiptEvidenceFile(organizationId, inventoryLot.id, false)).resolves.toMatchObject({ id: inventoryFile.id });
    await expect(findReceiptEvidenceFile(organizationId, legacyLot.id, false)).resolves.toBeNull();
    await expect(findReceiptEvidenceFile(organizationId, legacyLot.id, true)).resolves.toMatchObject({ id: legacyFile.id });
    await expect(findReceiptEvidenceFile(organizationId, noFileLot.id, true)).resolves.toBeNull();
    await expect(findReceiptEvidenceFile(organizationId, wrongHashLot.id, false)).resolves.toBeNull();
    await expect(findReceiptEvidenceFile(otherTenant.organizationId, inventoryLot.id, true)).resolves.toBeNull();

    await db.fileObject.update({ where: { id: inventoryFile.id }, data: { status: "QUARANTINED" } });
    await expect(findReceiptEvidenceFile(organizationId, inventoryLot.id, true)).resolves.toBeNull();
  });

  it("pages through tenant-scoped lot disposition history, including automated changes", async () => {
    const service = new InventoryService(new PrismaInventoryStore());
    const manager = await createContext("inventory.manage", "inventory.read");
    const other = await createContext("inventory.read");
    const { organizationId, userId } = manager;
    const material = await service.createMaterial(manager, { organizationId, materialNumber: "MAT-DISPOSITION", name: "Synthetic material" });
    const receipt = { organizationId, materialId: material.id, receivedAt: new Date("2020-11-27") };
    const lot = await service.receiveLot(manager, { ...receipt, lotNumber: "DISP-001" });
    const otherLot = await service.receiveLot(manager, { ...receipt, lotNumber: "DISP-002" });
    const empty = { entries: [], nextCursor: null };
    await expect(listLotDispositionHistory(manager, lot.id)).resolves.toEqual(empty);
    await service.transitionLot(manager, { organizationId, lotId: lot.id, status: "QUARANTINED", reason: "Receipt needs review" });
    const [operatorChange] = (await listLotDispositionHistory(manager, lot.id)).entries;
    expect(operatorChange).toMatchObject({
      fromStatus: "RECEIVED", toStatus: "QUARANTINED", reason: "Receipt needs review",
      actorName: "Synthetic Operator", sourceSystem: null,
    });

    const seeded = await db.$queryRaw<{ id: string }[]>`
      INSERT INTO "MaterialLotStatusChange"
        ("organizationId", "materialLotId", "fromStatus", "toStatus", reason, "actorUserId", "createdAt")
      SELECT ${organizationId}::uuid, ${lot.id}::uuid, 'RECEIVED', 'QUARANTINED', 'Synthetic historical change',
        ${userId}::uuid, '2020-11-27T08:00:00Z'::timestamptz
      FROM generate_series(1, 51)
      RETURNING id
    `;
    const firstPage = await listLotDispositionHistory(manager, lot.id);
    const orderedIds = [operatorChange.id, ...seeded.map(row => row.id).sort().reverse()];
    expect(firstPage.entries.map(change => change.id)).toEqual(orderedIds.slice(0, 50));
    expect(firstPage.nextCursor).toBe(orderedIds[49]);

    await db.$executeRaw`
      INSERT INTO "MaterialLotStatusChange"
        ("organizationId", "materialLotId", "fromStatus", "toStatus", reason, "sourceSystem", "createdAt")
      VALUES (${organizationId}::uuid, ${lot.id}::uuid, 'ACCEPTED', 'EXPIRED',
        'Automatic expiration hard stop', 'inventory-automation', ${operatorChange.recordedAt}::timestamptz + interval '1 second')
    `;
    const latest = await listLotDispositionHistory(manager, lot.id);
    expect(latest.entries[0]).toMatchObject({ toStatus: "EXPIRED", actorName: null, sourceSystem: "inventory-automation" });
    const older = await listLotDispositionHistory(manager, lot.id, firstPage.nextCursor!);
    expect(older.entries.map(change => change.id)).toEqual(orderedIds.slice(50));
    expect(older.nextCursor).toBeNull();
    await expect(listLotDispositionHistory(manager, otherLot.id)).resolves.toEqual(empty);
    await expect(listLotDispositionHistory(manager, otherLot.id, firstPage.nextCursor!)).resolves.toEqual(empty);
    await expect(listLotDispositionHistory(other, lot.id, firstPage.nextCursor!)).resolves.toEqual(empty);
    await expect(listLotDispositionHistory({ ...manager, grants: [] }, lot.id)).rejects.toThrow("Access denied");
  });

  it("pages through a stock ledger with tied timestamps and a concurrent newer entry", async () => {
    const service = new InventoryService(new PrismaInventoryStore());
    const reader = await createContext("inventory.read", "inventory.manage");
    const { organizationId, userId } = reader;
    const material = await service.createMaterial(reader, { organizationId, materialNumber: "MAT-PAGED", name: "Synthetic rack" });
    const receipt = { organizationId, materialId: material.id, receivedAt: new Date("2026-11-27") };
    const lot = await service.receiveLot(reader, { ...receipt, lotNumber: "PAGED-001" });
    const secondLot = await service.receiveLot(reader, { ...receipt, lotNumber: "PAGED-002" });
    // Seed immutable ledger rows with identical timestamps to exercise the ID tiebreaker.
    const rows = await db.$queryRaw<{ id: string }[]>`
      INSERT INTO "InventoryTransaction" ("organizationId", "materialLotId", "transactionType", quantity,
        "unitOfMeasure", reason, "actorUserId", "occurredAt")
      SELECT ${organizationId}::uuid, ${lot.id}::uuid, 'ADJUSTMENT_IN'::"InventoryTransactionType", 1,
        'box', 'Synthetic pagination', ${userId}::uuid, '2026-11-27T00:00:00Z'::timestamptz
      FROM generate_series(1, 55)
      RETURNING id
    `;
    const scope = { materialLotId: lot.id, siteId: null, departmentId: null };
    const orderedIds = rows.map(row => row.id).sort().reverse();
    const firstPage = await listStockHistory(reader, scope);
    expect(firstPage.entries.map(row => row.id)).toEqual(orderedIds.slice(0, 50));
    expect(firstPage.nextCursor).toBe(orderedIds[49]);

    await db.$executeRaw`
      INSERT INTO "InventoryTransaction" ("organizationId", "materialLotId", "transactionType", quantity,
        "unitOfMeasure", reason, "actorUserId", "occurredAt")
      VALUES
        (${organizationId}::uuid, ${lot.id}::uuid, 'ADJUSTMENT_OUT', 1,
          'box', 'Synthetic newer entry', ${userId}::uuid, '2026-11-28T00:00:00Z'::timestamptz),
        (${organizationId}::uuid, ${secondLot.id}::uuid, 'ADJUSTMENT_IN', 1,
          'box', 'Synthetic entry for another lot', ${userId}::uuid, '2026-11-26T00:00:00Z'::timestamptz)
    `;

    const olderPage = await listStockHistory(reader, scope, firstPage.nextCursor!);
    expect(olderPage.entries.map(row => row.id)).toEqual(orderedIds.slice(50));
    expect(olderPage.nextCursor).toBeNull();
    const day = { from: "2026-11-27", through: "2026-11-27" };
    const filtered = await listStockHistory(reader, scope, undefined, day);
    expect(filtered).toEqual(firstPage);
    await expect(listStockHistory(reader, scope, filtered.nextCursor!, day)).resolves.toEqual(olderPage);
    const decreases = { type: "ADJUSTMENT_OUT" } as const;
    expect((await listStockHistory(reader, scope, undefined, decreases)).entries)
      .toMatchObject([{ transactionType: "ADJUSTMENT_OUT", occurredAt: "2026-11-28T00:00:00.000Z" }]);
    await expect(listStockHistory(reader, scope, undefined, { ...day, ...decreases }))
      .resolves.toEqual({ entries: [], hasMore: false, nextCursor: null });
    await expect(listStockHistory(reader, scope, firstPage.nextCursor!, decreases))
      .resolves.toEqual({ entries: [], hasMore: false, nextCursor: null });
    const otherLotScope = { ...scope, materialLotId: secondLot.id };
    expect((await listStockHistory(reader, otherLotScope)).entries).toHaveLength(1);
    await expect(listStockHistory(reader, otherLotScope, firstPage.nextCursor!))
      .resolves.toEqual({ entries: [], hasMore: false, nextCursor: null });
  });
});
