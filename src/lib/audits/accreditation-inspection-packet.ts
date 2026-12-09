import { createHash } from "node:crypto";
import { Prisma } from "@prisma/client";
import { db } from "../db";
import { escapeHtml, inspectionTable } from "../reporting/inspection-html";
import { evaluateAuthorization, requireAuthorization, type AuthorizationContext } from "../security/authorization";
import { buildInspectionZip, type InspectionEntry } from "../storage/inspection-zip";
import { PrivateObjectStorage } from "../storage/s3";
import { renderAccreditationCoverage } from "./accreditation-coverage-export";
import { accreditationFileAccess } from "./accreditation-files";
import { listRequirementSourceLinks } from "./requirement-source-links";
import { requirementSourceLabels } from "./requirement-source-types";
import { RequirementEvidenceService } from "./requirement-evidence";

const MAX_ROWS = 2000;
const MAX_FILES = 100;
const MAX_BYTES = 64 * 1024 * 1024;
const sha256 = (value: Uint8Array) => createHash("sha256").update(value).digest("hex");

type Program = { programCode: string; name: string; authorityName: string; status: string; generatedAt: Date };
type Assessment = { requirementCode: string; outcome: string; rationale: string; assessedAt: Date };
type Mapping = {
  id: string; requirementCode: string; evidenceType: string; description: string;
  effectiveAt: Date | null; expiresAt: Date | null; state: "CURRENT" | "EXPIRED" | "FUTURE" | "RESTRICTED" | "UNAVAILABLE";
  fileId: string | null; fileName: string | null; sizeBytes: bigint | null; sha256: string | null; storageKey: string | null;
};
type LinkedAudit = { id: string; auditNumber: string; title: string; scope: string; status: string };
type Finding = { auditNumber: string; findingNumber: string; severity: string; status: string; description: string };
type PacketFile = { id: string; path: string; sha256: string; storageKey: string; size: number };

export class InspectionPacketError extends Error {
  constructor(message: string, readonly status: 409 | 413 | 502) { super(message); }
}

async function readSnapshot(context: AuthorizationContext, programId: string) {
  const { organizationId } = context;
  const includeAudits = evaluateAuthorization(context, { organizationId, permission: "audit.read" }).allowed;
  const fileAccess = accreditationFileAccess(context);
  return db.$transaction(async tx => {
    const [program] = await tx.$queryRaw<Program[]>`
      SELECT "programCode", name, "authorityName", status, CURRENT_TIMESTAMP AS "generatedAt"
      FROM "AccreditationProgram" WHERE "organizationId" = ${organizationId}::uuid AND id = ${programId}::uuid
    `;
    if (!program) return null;
    const coverage = await new RequirementEvidenceService().listCoverage(context, { organizationId, accreditationProgramId: programId }, tx, MAX_ROWS + 1);
    const assessments = await tx.$queryRaw<Assessment[]>`
      SELECT r."requirementCode", a.outcome, a.rationale, a."assessedAt"
      FROM "RequirementAssessment" a JOIN "AccreditationRequirement" r
        ON r."organizationId" = a."organizationId" AND r.id = a."accreditationRequirementId"
      WHERE r."organizationId" = ${organizationId}::uuid AND r."accreditationProgramId" = ${programId}::uuid
      ORDER BY r."requirementCode", a."assessedAt" DESC, a.id DESC LIMIT ${MAX_ROWS + 1}
    `;
    const mappings = await tx.$queryRaw<Mapping[]>(Prisma.sql`
      SELECT e.id, r."requirementCode", e."evidenceType", e.description, e."effectiveAt", e."expiresAt",
        CASE WHEN NOT ${fileAccess} THEN 'RESTRICTED'
          WHEN f.status <> 'AVAILABLE' THEN 'UNAVAILABLE'
          WHEN e."effectiveAt" > CURRENT_TIMESTAMP THEN 'FUTURE'
          WHEN e."expiresAt" < CURRENT_TIMESTAMP THEN 'EXPIRED' ELSE 'CURRENT' END AS state,
        CASE WHEN ${fileAccess} THEN f.id END AS "fileId",
        CASE WHEN ${fileAccess} THEN f."originalName" END AS "fileName",
        CASE WHEN ${fileAccess} THEN f."sizeBytes" END AS "sizeBytes",
        CASE WHEN ${fileAccess} THEN f.sha256 END AS sha256,
        CASE WHEN ${fileAccess} THEN f."storageKey" END AS "storageKey"
      FROM "RequirementEvidence" e
      JOIN "AccreditationRequirement" r ON r."organizationId" = e."organizationId" AND r.id = e."accreditationRequirementId"
      JOIN "FileObject" f ON f."organizationId" = e."organizationId" AND f.id = e."evidenceFileId"
      WHERE r."organizationId" = ${organizationId}::uuid AND r."accreditationProgramId" = ${programId}::uuid
      ORDER BY r."requirementCode", e."recordedAt" DESC, e.id DESC LIMIT ${MAX_ROWS + 1}
    `);
    const audits = includeAudits ? await tx.$queryRaw<LinkedAudit[]>`
      SELECT id, "auditNumber", title, scope, status FROM "Audit"
      WHERE "organizationId" = ${organizationId}::uuid AND "accreditationProgramId" = ${programId}::uuid
      ORDER BY "auditNumber", id LIMIT ${MAX_ROWS + 1}
    ` : [];
    const findings = includeAudits ? await tx.$queryRaw<Finding[]>`
      SELECT a."auditNumber", f."findingNumber", f.severity, f.status, f.description FROM "AuditFinding" f
      JOIN "Audit" a ON a."organizationId" = f."organizationId" AND a.id = f."auditId"
      WHERE a."organizationId" = ${organizationId}::uuid AND a."accreditationProgramId" = ${programId}::uuid
      ORDER BY a."auditNumber", f."findingNumber", f.id LIMIT ${MAX_ROWS + 1}
    ` : [];
    const sourceLinks = await listRequirementSourceLinks(context, { programId }, MAX_ROWS + 1, tx);
    if ([coverage, assessments, mappings, audits, findings, sourceLinks].some(rows => rows.length > MAX_ROWS)) {
      throw new InspectionPacketError("This program exceeds the packet record limit. Use the coverage CSV and individual evidence downloads.", 413);
    }
    return { program, includeAudits, coverage, assessments, mappings, audits, findings, sourceLinks };
  }, { isolationLevel: "RepeatableRead" });
}

function selectPacketFiles(mappings: Mapping[]) {
  const files = new Map<string, PacketFile>();
  let total = 0;
  for (const mapping of mappings) {
    if (mapping.state !== "CURRENT") continue;
    const { fileId, fileName, sizeBytes, sha256: digest, storageKey } = mapping;
    if (!fileId || sizeBytes === null || sizeBytes < 0n || !digest || !storageKey) {
      throw new InspectionPacketError("A current supporting file has incomplete metadata.", 409);
    }
    if (files.has(fileId)) continue;
    if (sizeBytes > BigInt(MAX_BYTES) || files.size >= MAX_FILES || total + Number(sizeBytes) > MAX_BYTES) {
      throw new InspectionPacketError("This packet exceeds 100 files or 64 MiB. Use the coverage CSV and individual evidence downloads.", 413);
    }
    const sanitized = fileName?.replace(/[^a-zA-Z0-9._-]+/g, "-").slice(0, 100) || "supporting-file";
    const size = Number(sizeBytes);
    files.set(fileId, { id: fileId, size, storageKey, sha256: digest, path: `evidence/${fileId}-${sanitized}` });
    total += size;
  }
  return files;
}

async function downloadPacketFiles(files: Map<string, PacketFile>, requestSignal?: AbortSignal) {
  const entries: InspectionEntry[] = [];
  if (!files.size) return entries;
  const storage = new PrivateObjectStorage();
  const timeout = AbortSignal.timeout(45_000);
  const signal = requestSignal ? AbortSignal.any([requestSignal, timeout]) : timeout;
  for (const file of files.values()) {
    let bytes: Uint8Array<ArrayBuffer>;
    try {
      bytes = await storage.getBounded(file.storageKey, file.size, signal);
    } catch {
      throw new InspectionPacketError("A supporting file could not be retrieved. Refresh the evidence list and retry.", 502);
    }
    if (sha256(bytes) !== file.sha256) {
      throw new InspectionPacketError("A supporting file failed its integrity check. The packet was not exported.", 409);
    }
    entries.push({ path: file.path, bytes });
  }
  return entries;
}

async function confirmPacketFiles(tx: Prisma.TransactionClient, context: AuthorizationContext, programId: string, files: Map<string, PacketFile>) {
  if (!files.size) return;
  const ids = Prisma.join([...files.keys()].map(id => Prisma.sql`${id}::uuid`));
  const available = await tx.$queryRaw<{ id: string; sha256: string; storageKey: string; size: bigint }[]>(Prisma.sql`
    SELECT f.id, f.sha256, f."storageKey", f."sizeBytes" AS size FROM "FileObject" f
    WHERE f."organizationId" = ${context.organizationId}::uuid AND f.id IN (${ids})
      AND f.status = 'AVAILABLE' AND ${accreditationFileAccess(context)}
      AND EXISTS (
        SELECT 1 FROM "RequirementEvidence" e JOIN "AccreditationRequirement" r
          ON r."organizationId" = e."organizationId" AND r.id = e."accreditationRequirementId"
        WHERE e."organizationId" = f."organizationId" AND e."evidenceFileId" = f.id
          AND r."accreditationProgramId" = ${programId}::uuid
          AND (e."effectiveAt" IS NULL OR e."effectiveAt" <= CURRENT_TIMESTAMP)
          AND (e."expiresAt" IS NULL OR e."expiresAt" >= CURRENT_TIMESTAMP)
      )
    ORDER BY f.id FOR SHARE OF f
  `);
  if (available.length !== files.size || available.some(file => {
    const original = files.get(file.id);
    return !original || file.sha256 !== original.sha256 || file.storageKey !== original.storageKey || file.size !== BigInt(original.size);
  })) throw new InspectionPacketError("Supporting evidence changed while the packet was prepared. Refresh and try again.", 409);
}

export async function exportAccreditationInspectionPacket(context: AuthorizationContext, programId: string, signal?: AbortSignal) {
  const { organizationId } = context;
  requireAuthorization(context, { organizationId, permission: "requirement_evidence.read" });
  requireAuthorization(context, { organizationId, permission: "report.export" });
  const snapshot = await readSnapshot(context, programId);
  if (!snapshot) return null;

  const { program, includeAudits, coverage, assessments, mappings, audits, findings, sourceLinks } = snapshot;
  const generatedAt = program.generatedAt.toISOString();
  const files = selectPacketFiles(mappings);
  const manifestMappings = mappings.map(mapping => {
    const file = mapping.state === "CURRENT" && mapping.fileId ? files.get(mapping.fileId) : undefined;
    return {
      mappingId: mapping.id, requirementCode: mapping.requirementCode, type: mapping.evidenceType, state: mapping.state,
      effectiveAt: mapping.effectiveAt, expiresAt: mapping.expiresAt, fileName: mapping.fileName,
      packetPath: file?.path ?? null, sha256: file?.sha256 ?? null,
    };
  });
  const title = `${program.programCode} · ${program.name}`;
  const sections = [
    inspectionTable("Requirement coverage", ["Code", "Requirement", "Mappings", "Current files", "Latest internal assessment"], coverage.map(row => [
      row.requirementCode, row.title, row.evidenceCount, row.currentEvidenceCount, row.latestOutcome ?? "NOT_ASSESSED",
    ])),
    inspectionTable("Evidence mappings", ["Requirement", "Type", "Description", "Effective date (UTC)", "Expiration (UTC)", "Status", "File in packet"], mappings.map((mapping, index) => [
      mapping.requirementCode, mapping.evidenceType, mapping.description,
      mapping.effectiveAt?.toISOString(), mapping.expiresAt?.toISOString(), mapping.state, manifestMappings[index].packetPath,
    ])),
    inspectionTable("Linked source records", ["Requirement", "Record type", "Record number", "Title", "Status", "Record ID", "Relevance"], sourceLinks.map(link => [
      link.requirementCode, requirementSourceLabels[link.sourceKind], link.number, link.title, link.status, link.sourceId, link.note,
    ])),
    inspectionTable("Internal assessment history", ["Requirement", "Outcome", "Rationale", "Assessed at (UTC)"], assessments.map(row => [
      row.requirementCode, row.outcome, row.rationale, row.assessedAt.toISOString(),
    ])),
    ...(includeAudits ? [
      inspectionTable("Linked audits", ["Audit", "Title", "Scope", "Status"], audits.map(row => [row.auditNumber, row.title, row.scope, row.status])),
      inspectionTable("Linked audit findings", ["Audit", "Finding", "Severity", "Status", "Description"], findings.map(row => [
        row.auditNumber, row.findingNumber, row.severity, row.status, row.description,
      ])),
    ] : ["<section><h2>Linked audits and findings</h2><p>Restricted by export permissions.</p></section>"]),
  ];
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${escapeHtml(title)}</title>
<style>body{font:16px system-ui,sans-serif;margin:2rem;color:#17263b}table{border-collapse:collapse;width:100%}
th,td{padding:.4rem .6rem;text-align:left;border:1px solid #ccd5e0;overflow-wrap:anywhere;vertical-align:top;white-space:pre-wrap}
th{background:#edf3fa}section{margin:1.5rem 0}@media print{body{margin:0}tr{break-inside:avoid}}</style></head>
<body><h1>Accreditation inspection packet</h1><h2>${escapeHtml(title)}</h2>
<p>${escapeHtml(program.authorityName)} · ${escapeHtml(program.status)} · Generated ${escapeHtml(generatedAt)} UTC</p>
<p>Requirements and outcomes are internal records. The packet contains permitted supporting files that were current at export.</p>
${sections.join("")}</body></html>`;
  const encoder = new TextEncoder();
  const index = [
    { path: "inspection-summary.html", bytes: encoder.encode(html) },
    { path: "requirement-coverage.csv", bytes: encoder.encode(renderAccreditationCoverage(program, coverage, generatedAt)) },
  ];
  const manifest = {
    programId, programCode: program.programCode, generatedAt, includesLinkedAudits: includeAudits,
    mappings: manifestMappings, sourceLinks,
    entries: [
      ...index.map(entry => ({ path: entry.path, bytes: entry.bytes.length, sha256: sha256(entry.bytes) })),
      ...[...files.values()].map(file => ({ path: file.path, bytes: file.size, sha256: file.sha256 })),
    ],
  };
  const manifestEntry = { path: "manifest.json", bytes: encoder.encode(JSON.stringify(manifest, null, 2)) };
  const projectedSize = [...index, manifestEntry].reduce((sum, entry) => sum + entry.bytes.length, 0)
    + [...files.values()].reduce((sum, entry) => sum + entry.size, 0);
  if (projectedSize > MAX_BYTES) {
    throw new InspectionPacketError("This packet exceeds 64 MiB. Use the coverage CSV and individual evidence downloads.", 413);
  }
  const evidence = await downloadPacketFiles(files, signal);
  const zip = buildInspectionZip([...index, manifestEntry, ...evidence], program.generatedAt);
  const archiveSize = zip.reduce((sum, part) => sum + part.length, 0);
  if (archiveSize > MAX_BYTES) {
    throw new InspectionPacketError("This packet exceeds 64 MiB. Use the coverage CSV and individual evidence downloads.", 413);
  }
  const bytes = Buffer.concat(zip, archiveSize);
  const digest = sha256(bytes);
  await db.$transaction(async tx => {
    await confirmPacketFiles(tx, context, programId, files);
    await tx.auditEvent.create({ data: {
      organizationId, actorUserId: context.userId, entityType: "AccreditationProgram", entityId: programId,
      action: "ACCREDITATION_INSPECTION_PACKET_EXPORTED", metadata: {
        generatedAt, includesLinkedAudits: includeAudits, requirements: coverage.length, evidenceMappings: mappings.length, sourceLinks: sourceLinks.length,
        evidenceFileIds: [...files.keys()], archiveSize, sha256: digest,
      },
    } });
  });
  return { bytes, filename: `accreditation-inspection-${programId}.zip` };
}
