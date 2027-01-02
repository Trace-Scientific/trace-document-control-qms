import { createHash } from "node:crypto";
import { Prisma } from "@prisma/client";
import { db } from "../db";
import { requireAuthorization,type AuthorizationContext } from "../security/authorization";
import { buildInspectionZip } from "../storage/inspection-zip";
import { escapeHtml,inspectionTable } from "./inspection-html";
import { sha256Json,stableJsonStringify } from "./report-integrity";
import { allowedReadinessSources,packetSchema,readinessDisclaimer,readinessPacketLimit,readinessSources,readinessSourceInfo,requireReadinessSources,type ReadinessPacket,type ReadinessSource } from "./inspection-readiness";
import { captureReadinessSections } from "./inspection-readiness-store";
export class ReadinessPacketError extends Error {}
type PacketRow={id:string;organizationId:string;createdByUserId:string;capturedAt:Date;sourceKeys:ReadinessSource[];payload:unknown;payloadSha256:string};
export type ReadinessPacketSummary={id:string;capturedAt:Date;sourceKeys:ReadinessSource[];payloadSha256:string};
function requireCapture(context:AuthorizationContext,selected:readonly ReadinessSource[]){
  requireReadinessSources(context,selected);
  requireAuthorization(context,{organizationId:context.organizationId,permission:"report.export"});
}
function receipt(row:ReadinessPacketSummary){return {id:row.id,capturedAt:row.capturedAt,sourceKeys:row.sourceKeys,payloadSha256:row.payloadSha256};}
function checkPacket(row:PacketRow){
  const parsed=packetSchema.safeParse(row.payload);
  if(!parsed.success||sha256Json(row.payload)!==row.payloadSha256)throw new ReadinessPacketError("Inspection snapshot integrity verification failed.");
  const p=parsed.data;
  if(p.id!==row.id||p.organizationId!==row.organizationId||p.capturedAt!==row.capturedAt.toISOString()||
    JSON.stringify(p.sourceKeys)!==JSON.stringify(row.sourceKeys)||JSON.stringify(p.sections.map(s=>s.source))!==JSON.stringify(row.sourceKeys)||
    p.sections.some(s=>s.items.length!==Math.min(s.total,p.recordLimit)||s.overdue>s.total||s.byIssue.reduce((sum,b)=>sum+b.count,0)!==s.total))
    throw new ReadinessPacketError("Inspection snapshot metadata does not match its stored record.");
  return p;
}
async function find(tx:Prisma.TransactionClient,organizationId:string,id:string){
  const [row]=await tx.$queryRaw<PacketRow[]>`SELECT * FROM "InspectionReadinessPacket" WHERE "organizationId"=${organizationId}::uuid AND id=${id}::uuid`;
  return row;
}
function replay(row:PacketRow,context:AuthorizationContext,sources:ReadinessSource[]){
  if(row.createdByUserId!==context.userId||JSON.stringify(row.sourceKeys)!==JSON.stringify(sources))throw new ReadinessPacketError("Capture reference is already in use.");
  checkPacket(row);
  return {...receipt(row),created:false};
}
export async function captureInspectionReadinessPacket(context:AuthorizationContext,requestId:string,selected:ReadinessSource[]){
  requireCapture(context,selected);
  const sourceKeys=readinessSources.filter(source=>selected.includes(source)),organizationId=context.organizationId;
  // Request identity is retained across response retries, not across deliberate captures.
  try{
    return await db.$transaction(async tx=>{
      const existing=await find(tx,organizationId,requestId);
      if(existing)return replay(existing,context,sourceKeys);
      const [org]=await tx.$queryRaw<{displayName:string;capturedAt:Date}[]>`
        SELECT "displayName",date_trunc('milliseconds',CURRENT_TIMESTAMP) AS "capturedAt" FROM "Organization" WHERE id=${organizationId}::uuid AND active=true`;
      if(!org)throw new Error("Access denied");
      const payload:ReadinessPacket={schemaVersion:1,id:requestId.toLowerCase(),organizationId,organizationName:org.displayName,
        capturedAt:org.capturedAt.toISOString(),sourceKeys,recordLimit:readinessPacketLimit,
        sections:await captureReadinessSections(tx,context,sourceKeys,org.capturedAt,readinessPacketLimit)};
      const validated=packetSchema.parse(payload);
      const canonical=stableJsonStringify(validated),payloadSha256=sha256Json(validated);
      const [row]=await tx.$queryRaw<ReadinessPacketSummary[]>(Prisma.sql`
        INSERT INTO "InspectionReadinessPacket"(id,"organizationId","createdByUserId","capturedAt","sourceKeys",payload,"payloadSha256")
        VALUES(${requestId}::uuid,${organizationId}::uuid,${context.userId}::uuid,${org.capturedAt},ARRAY[${Prisma.join(sourceKeys)}]::text[],${canonical}::jsonb,${payloadSha256})
        ON CONFLICT("organizationId",id) DO NOTHING RETURNING id,"capturedAt","sourceKeys","payloadSha256"`);
      if(!row)throw new ReadinessPacketError("Capture reference is already in use. Refresh packet history.");
      await tx.auditEvent.create({data:{organizationId,actorUserId:context.userId,action:"INSPECTION_READINESS_PACKET_CAPTURED",
        entityType:"InspectionReadinessPacket",entityId:row.id,metadata:{sourceKeys,payloadSha256,recordLimit:readinessPacketLimit}}});
      return {...receipt(row),created:true};
    },{isolationLevel:Prisma.TransactionIsolationLevel.RepeatableRead,timeout:30000});
  }catch(error){
    // Repeatable-read conflicts may occur when the same capture request wins
    // concurrently. Confirm the stored result under the same tenant/actor.
    const existing=await find(db,organizationId,requestId);
    if(existing)return replay(existing,context,sourceKeys);
    throw error;
  }
}
export async function listInspectionReadinessPackets(context:AuthorizationContext,page=1){
  const allowed=allowedReadinessSources(context);
  requireCapture(context,allowed);
  if(!Number.isInteger(page)||page<1||page>10000)throw new ReadinessPacketError("Invalid page");
  const rows=await db.$queryRaw<ReadinessPacketSummary[]>(Prisma.sql`
    SELECT id,"capturedAt","sourceKeys","payloadSha256" FROM "InspectionReadinessPacket"
    WHERE "organizationId"=${context.organizationId}::uuid AND "sourceKeys"<@ARRAY[${Prisma.join(allowed)}]::text[]
    ORDER BY "capturedAt" DESC,id DESC LIMIT 51 OFFSET ${(page-1)*50}`);
  return {rows:rows.slice(0,50),hasMore:rows.length>50,page};
}
const hashBytes=(bytes:Uint8Array)=>createHash("sha256").update(bytes).digest("hex");
export function renderReadinessPacket(packet:ReadinessPacket,payloadSha256:string){
  const sections=packet.sections.map(section=>{
    const source=readinessSourceInfo[section.source],omitted=section.total-section.items.length;
    // All user-originated identifiers are escaped; links are deliberately not
    // active in downloaded packages. Source IDs identify original records.
    return '<section><h2>'+escapeHtml(source.label)+'</h2><p>'+escapeHtml(source.description)+'</p><p>'+
      escapeHtml(section.total)+' records to review · '+escapeHtml(section.overdue)+' past due · '+escapeHtml(omitted)+' references omitted by packet limit</p>'+
      inspectionTable("Counts by issue",["Issue","Records"],section.byIssue.map(r=>[r.issue,r.count]))+
      inspectionTable("Prioritized source references",["Reference","Issue","Due (UTC)","Record ID","Parent reference ID","Secondary reference ID"],section.items.map(r=>[r.reference,r.issue,r.dueOn,r.id,r.parentId,r.secondaryId]))+"</section>";
  }).join("");
  return '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Trace QMS inspection readiness</title><style>'+
    'html{font-family:system-ui,sans-serif;color:#152534}body{max-width:1100px;margin:36px auto;padding:0 20px}h1,h2{color:#173b51}p{line-height:1.5}table{width:100%;border-collapse:collapse;table-layout:fixed;margin:10px 0 24px}td,th{font-size:12px;overflow-wrap:anywhere;text-align:left;padding:8px;border:1px solid #b6c6d0}th{background:#eaf1f5}section{margin:18px 0}thead{display:table-header-group}tr{break-inside:avoid}code{word-break:break-all}@media print{body{margin:0;padding:0}}</style></head><body>'+
    '<h1>Inspection readiness snapshot</h1><p><strong>'+escapeHtml(packet.organizationName)+'</strong><br>Captured (UTC): '+escapeHtml(packet.capturedAt)+'<br>Packet: '+escapeHtml(packet.id)+'</p>'+
    '<p>'+escapeHtml(readinessDisclaimer)+'</p><p>Only the selected categories and at most '+escapeHtml(packet.recordLimit)+' prioritized record references per category are included. Original controlled documents, signatures, patient data, evidence attachments and file contents are not included. Obtain authorized module-specific evidence separately.</p>'+
    '<p>Snapshot SHA-256: <code>'+escapeHtml(payloadSha256)+'</code></p>'+sections+"</body></html>";
}
export async function exportInspectionReadinessPacket(context:AuthorizationContext,id:string){
  requireAuthorization(context,{organizationId:context.organizationId,permission:"report.read"});
  requireAuthorization(context,{organizationId:context.organizationId,permission:"report.export"});
  return db.$transaction(async tx=>{
    const row=await find(tx,context.organizationId,id);
    if(!row||!row.sourceKeys.every(source=>allowedReadinessSources(context).includes(source)))return null;
    requireCapture(context,row.sourceKeys);
    const packet=checkPacket(row),encoder=new TextEncoder();
    const snapshot=encoder.encode(stableJsonStringify(row.payload));
    const html=encoder.encode(renderReadinessPacket(packet,row.payloadSha256));
    const manifest=encoder.encode(JSON.stringify({schemaVersion:1,packetId:row.id,capturedAt:packet.capturedAt,sourceKeys:packet.sourceKeys,
      files:[{path:"snapshot.json",sha256:hashBytes(snapshot)},{path:"readiness.html",sha256:hashBytes(html)}],payloadSha256:row.payloadSha256,
      recordLimit:packet.recordLimit},null,2));
    const bytes=Buffer.concat(buildInspectionZip([{path:"readiness.html",bytes:html},{path:"snapshot.json",bytes:snapshot},{path:"manifest.json",bytes:manifest}],row.capturedAt));
    await tx.auditEvent.create({data:{organizationId:context.organizationId,actorUserId:context.userId,action:"INSPECTION_READINESS_PACKET_EXPORTED",
      entityType:"InspectionReadinessPacket",entityId:row.id,metadata:{sourceKeys:row.sourceKeys,payloadSha256:row.payloadSha256,zipSha256:hashBytes(bytes)}}});
    return {bytes,filename:`inspection-readiness-${row.id}.zip`,payloadSha256:row.payloadSha256};
  },{isolationLevel:Prisma.TransactionIsolationLevel.RepeatableRead,timeout:30000});
}
