import { z } from "zod";
import Link from "next/link";
import {cookies} from "next/headers";
import {redirect} from "next/navigation";
import {NextRequest} from "next/server";
import {authenticateRequest, AuthenticationRequiredError} from "@/lib/security/authenticated-request";
import {evaluateAuthorization} from "@/lib/security/authorization";
import {QaPlanWorkspace} from "@/components/qa-plan-workspace";
export const dynamic="force-dynamic";
export default async function QaPage({searchParams}:{searchParams:Promise<{planId?:string|string[];section?:string|string[];indicatorId?:string|string[];measurementId?:string|string[];objectiveId?:string|string[];windowEnd?:string|string[]}>}){
 const token=(await cookies()).get("qms_session")?.value;
 if(!token)redirect("/login");
 const request=new NextRequest("http://localhost/qa");
 request.cookies.set("qms_session",token);
 const context=await authenticateRequest(request).catch(error=>{
   if(error instanceof AuthenticationRequiredError)redirect("/login");
   throw error;
 });
 const allowed = (permission: string) => evaluateAuthorization(context, {
   organizationId: context.organizationId, permission,
 }).allowed;
 if(!allowed("qa.read"))redirect("/");
 const destination = await searchParams;
 const planId = z.uuid().safeParse(destination.planId).data?.toLowerCase();
 const indicatorId=planId?z.uuid().safeParse(destination.indicatorId).data?.toLowerCase():undefined;
 const measurementId=indicatorId?z.uuid().safeParse(destination.measurementId).data?.toLowerCase():undefined;
 const objectiveId=planId?z.uuid().safeParse(destination.objectiveId).data?.toLowerCase():undefined;
 const windowEnd=indicatorId?z.iso.date().safeParse(destination.windowEnd).data:undefined;
 const initialSection = planId && destination.section === "indicators" ? "indicators" : "objectives";
 return <main>
   <nav className="client-billing-navigation" aria-label="Return to QMS"><Link href="/">Return to QMS dashboard</Link></nav>
   <QaPlanWorkspace key={`${planId ?? ""}:${initialSection}:${indicatorId??""}:${measurementId??""}:${objectiveId??""}:${windowEnd??""}`} initialPlanId={planId} initialSection={initialSection} initialIndicatorId={indicatorId} initialMeasurementId={measurementId} initialObjectiveId={objectiveId} initialWindowEnd={windowEnd}
     canExportReports={allowed("report.export")}
     canAddManagementReviewInput={allowed("management_review.manage")}
     canOpenManagementReview={allowed("management_review.read")} />
 </main>;
}
