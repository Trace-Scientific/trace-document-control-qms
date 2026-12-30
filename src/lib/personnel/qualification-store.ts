import { Prisma } from "@prisma/client";
import { db } from "../db";
import type { EmployeeQualificationRecord, PersonnelQualificationStore } from "./qualifications";
import { PersonnelEligibilityError, PersonnelValidationError } from "./personnel";

export class PrismaPersonnelQualificationStore implements PersonnelQualificationStore {
  async listQualifications(organizationId: string, employeeId?: string): Promise<EmployeeQualificationRecord[]> {
    return db.$queryRaw<EmployeeQualificationRecord[]>(employeeId ? Prisma.sql`
      SELECT * FROM "EmployeeQualification"
      WHERE "organizationId" = ${organizationId}::uuid AND "employeeId" = ${employeeId}::uuid
      ORDER BY "qualifiedAt" DESC, "createdAt" DESC
    ` : Prisma.sql`
      SELECT * FROM "EmployeeQualification"
      WHERE "organizationId" = ${organizationId}::uuid
      ORDER BY "qualifiedAt" DESC, "createdAt" DESC
    `);
  }

  async createQualification(input: {
    organizationId: string;
    employeeId: string;
    qualificationType: string;
    qualificationScope: string | null;
    qualifiedAt: Date;
    expiresAt: Date | null;
    fileId: string | null;
    renewsId: string | null;
    actorUserId: string;
  }): Promise<EmployeeQualificationRecord> {
    return db.$transaction(async (tx) => {
      const employees = await tx.$queryRaw<Array<{ id: string; status: string }>>(Prisma.sql`
        SELECT "id", "status"::text AS "status" FROM "Employee"
        WHERE "organizationId" = ${input.organizationId}::uuid AND "id" = ${input.employeeId}::uuid
        FOR UPDATE
      `);
      const employee = employees[0];
      if (!employee) throw new Error("Access denied");
      if (employee.status === "TERMINATED") throw new PersonnelEligibilityError("Qualifications cannot be added to a terminated employee");

      if (input.renewsId) {
        const [prior] = await tx.$queryRaw<Array<EmployeeQualificationRecord & { alreadyRenewed: boolean; today: Date }>>(Prisma.sql`
          SELECT p.*, (CURRENT_TIMESTAMP AT TIME ZONE 'UTC')::date AS today,
            EXISTS(SELECT 1 FROM "EmployeeQualification" n WHERE n."organizationId"=p."organizationId" AND n."renewsId"=p.id) AS "alreadyRenewed"
          FROM "EmployeeQualification" p WHERE p."organizationId"=${input.organizationId}::uuid
            AND p."employeeId"=${input.employeeId}::uuid AND p.id=${input.renewsId}::uuid
        `);
        if (!prior) throw new Error("Access denied");
        if (prior.alreadyRenewed) throw new PersonnelValidationError("This record already has a renewal. Refresh the register and select its latest linked entry.");
        if (input.qualificationType !== prior.qualificationType || input.qualificationScope !== prior.qualificationScope)
          throw new PersonnelValidationError("Renewals must retain the original evidence type and scope. Record a separate entry for different evidence.");
        if (!prior.expiresAt || !input.expiresAt || input.expiresAt <= prior.expiresAt)
          throw new PersonnelValidationError("Renewal expiration must extend the prior recorded expiration.");
        if (!input.qualifiedAt || input.qualifiedAt > prior.today || (prior.qualifiedAt && input.qualifiedAt <= prior.qualifiedAt))
          throw new PersonnelValidationError("Renewal effective date must follow the prior effective date and cannot be in the future.");
      }

      if (input.fileId) {
        const file = await tx.fileObject.findFirst({
          where: { organizationId: input.organizationId, id: input.fileId },
          select: { id: true, status: true, sha256: true },
        });
        if (!file) throw new Error("Access denied");
        if (file.status !== "AVAILABLE") throw new PersonnelEligibilityError("Qualification evidence file must be AVAILABLE");
      }

      const duplicate = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
        SELECT "id" FROM "EmployeeQualification"
        WHERE "organizationId" = ${input.organizationId}::uuid
          AND "employeeId" = ${input.employeeId}::uuid
          AND "qualificationType" = ${input.qualificationType}
          AND "qualificationScope" IS NOT DISTINCT FROM ${input.qualificationScope}
          AND "qualifiedAt" = ${input.qualifiedAt}
          AND "expiresAt" IS NOT DISTINCT FROM ${input.expiresAt}
          AND "fileId" IS NOT DISTINCT FROM ${input.fileId}::uuid
        LIMIT 1
      `);
      if (duplicate.length) {
        throw new PersonnelValidationError("An identical qualification record already exists. Record requalification or corrected qualification evidence with its new governed details instead of duplicating the same entry.");
      }

      const rows = await tx.$queryRaw<EmployeeQualificationRecord[]>(Prisma.sql`
        INSERT INTO "EmployeeQualification" (
          "organizationId", "employeeId", "qualificationType", "qualificationScope",
          "qualifiedAt", "expiresAt", "fileId", "renewsId", "createdByUserId"
        ) VALUES (
          ${input.organizationId}::uuid, ${input.employeeId}::uuid, ${input.qualificationType}, ${input.qualificationScope},
          ${input.qualifiedAt}, ${input.expiresAt}, ${input.fileId}::uuid, ${input.renewsId}::uuid, ${input.actorUserId}::uuid
        ) RETURNING *
      `);
      const qualification = rows[0];
      if (!qualification) throw new PersonnelValidationError("Qualification could not be created");

      await tx.auditEvent.create({ data: {
        organizationId: input.organizationId,
        actorUserId: input.actorUserId,
        action: "EMPLOYEE_QUALIFICATION_CREATED",
        entityType: "EmployeeQualification",
        entityId: qualification.id,
        metadata: {
          employeeId: qualification.employeeId,
          qualificationType: qualification.qualificationType,
          qualificationScope: qualification.qualificationScope,
          qualifiedAt: qualification.qualifiedAt.toISOString(),
          expiresAt: qualification.expiresAt?.toISOString() ?? null,
          fileId: qualification.fileId,
          renewsId: qualification.renewsId,
        },
      }});
      return qualification;
    });
  }
}
