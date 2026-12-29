import { Prisma } from "@prisma/client";
import {z} from "zod";
import {db} from "../db";
import {evaluateAuthorization, type AuthorizationContext} from "../security/authorization";
import {authorizeQa,QaConflict} from "./plans";
import {calculateQaMeasurement} from "./measurement";
import { measurementFollowUpColumn, measurementFollowUpJoins, type MeasurementFollowUp } from "./measurement-follow-up";

export type QaMeasurementHistoryEntry = {
  id: string;
  periodStart: string;
  periodEnd: string;
  numerator: string;
  denominator: string | null;
  value: string | null;
  classification: string;
  sourceNote: string;
  recordedByUserId: string;
  createdAt: string;
  qualityEvent: MeasurementFollowUp | null;
};
const day=z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(v=>{const d=new Date(v);return Number.isFinite(d.getTime())&&d.toISOString().slice(0,10)===v;});
const input=z.object({periodStart:day,periodEnd:day,numerator:z.number().finite().min(0).max(999999999999),denominator:z.number().finite().min(0).max(999999999999).nullable(),sourceNote:z.string().trim().min(1).max(4000)}).strict().refine(v=>v.periodStart<=v.periodEnd);
type Definition={measurementType:"COUNT"|"PERCENT"|"DURATION_MINUTES";target:string;warningThreshold:string;direction:"LOWER_IS_BETTER"|"HIGHER_IS_BETTER";periodStart:string;periodEnd:string;status:string};
export async function listQaMeasurements(context:AuthorizationContext,indicatorId:string,linkedMeasurementId?:string){
 authorizeQa(context,"qa.read");
 const canReadQualityEvents = evaluateAuthorization(context, {
   organizationId: context.organizationId, permission: "quality_event.read",
 }).allowed;
 const today = new Date().toISOString().slice(0, 10);
 return db.$queryRaw<QaMeasurementHistoryEntry[]>(Prisma.sql`
   WITH recent AS (
     SELECT * FROM "QaMeasurement"
     WHERE "organizationId" = ${context.organizationId}::uuid AND "indicatorId" = ${indicatorId}::uuid
     ORDER BY (id=${linkedMeasurementId??null}::uuid) DESC NULLS LAST,"periodStart" DESC, id
     LIMIT 500
   )
   SELECT measurement.id, measurement."periodStart"::text, measurement."periodEnd"::text,
     measurement.numerator::text, measurement.denominator::text, measurement.value::text,
     measurement.classification, measurement."sourceNote", measurement."recordedByUserId", measurement."createdAt",
     ${canReadQualityEvents ? measurementFollowUpColumn : Prisma.sql`NULL AS "qualityEvent"`}
   FROM recent measurement
   ${canReadQualityEvents ? measurementFollowUpJoins(today) : Prisma.empty}
   ORDER BY measurement."periodStart" DESC, measurement.id
 `);
}
export async function recordQaMeasurement(context:AuthorizationContext,indicatorId:string,raw:unknown){
 authorizeQa(context,"qa.manage");const v=input.parse(raw);
 return db.$transaction(async tx=>{
 const [d]=await tx.$queryRaw<Definition[]>`SELECT i."measurementType",i.target::text,i."warningThreshold"::text,i.direction,p."periodStart"::text,p."periodEnd"::text,p.status FROM "QaIndicator" i JOIN "QaPlan" p ON p.id=i."planId" AND p."organizationId"=i."organizationId" WHERE i.id=${indicatorId}::uuid AND i."organizationId"=${context.organizationId}::uuid FOR UPDATE OF p,i`;
 if(!d||d.status!=="APPROVED")throw new QaConflict("Approved indicator unavailable");
 if(v.periodStart<d.periodStart||v.periodEnd>d.periodEnd||v.periodEnd>new Date().toISOString().slice(0,10))throw new QaConflict("Measurement period outside approved plan or in future");
 const overlap=await tx.$queryRaw<Array<{id:string}>>`SELECT id FROM "QaMeasurement" WHERE "organizationId"=${context.organizationId}::uuid AND "indicatorId"=${indicatorId}::uuid AND "periodStart"<=${v.periodEnd}::date AND "periodEnd">=${v.periodStart}::date LIMIT 1`;
 if(overlap.length)throw new QaConflict("Measurement period overlaps an existing record");
 let result:ReturnType<typeof calculateQaMeasurement>;
 try{result=calculateQaMeasurement({...d,target:Number(d.target),warningThreshold:Number(d.warningThreshold)},v.numerator,v.denominator);}catch{throw new QaConflict("Invalid measurement values");}
 const [row]=await tx.$queryRaw<Array<{id:string}>>`INSERT INTO "QaMeasurement" ("organizationId","indicatorId","periodStart","periodEnd",numerator,denominator,value,classification,"sourceNote","recordedByUserId") VALUES (${context.organizationId}::uuid,${indicatorId}::uuid,${v.periodStart}::date,${v.periodEnd}::date,${v.numerator}::numeric,${v.denominator}::numeric,${result.value}::numeric,${result.classification},${v.sourceNote},${context.userId}::uuid) RETURNING id`;
 await tx.auditEvent.create({data:{organizationId:context.organizationId,actorUserId:context.userId,action:"QA_MEASUREMENT_RECORDED",entityType:"QaMeasurement",entityId:row.id,metadata:{indicatorId,classification:result.classification}}});
 return {...row,...result};
 });
}
