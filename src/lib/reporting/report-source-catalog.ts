// Shared, UI-safe vocabulary. SQL and permission evaluation live on the server.
// A summary describes current record state, not a compliance or pass decision.
export const reportSourceCatalog={
  QUALITY_EVENT_SUMMARY:{label:"Quality events",unit:"quality events",permission:"quality_event.read",statuses:["OPEN","INVESTIGATING","ACTION_REQUIRED","VERIFICATION","CLOSED"]},
  EQUIPMENT_SUMMARY:{label:"Equipment",unit:"equipment records",permission:"equipment.read",statuses:["PLANNED","ACTIVE","OUT_OF_SERVICE","RETIRED"]},
  DOCUMENT_SUMMARY:{label:"Controlled documents",unit:"document identities",permission:"document.read",statuses:["ACTIVE","RETIRED","OBSOLETE"]},
  RECORD_SUMMARY:{label:"Quality records",unit:"quality records",permission:"record.read",statuses:["ACTIVE","ARCHIVED"]},
  PERSONNEL_SUMMARY:{label:"Personnel",unit:"employee records",permission:"personnel.read",statuses:["ACTIVE","INACTIVE","TERMINATED"]},
  TRAINING_ASSIGNMENT_SUMMARY:{label:"Training assignments",unit:"training assignments",permission:"training.read",statuses:["ASSIGNED","COMPLETED","CANCELLED"]},
  CAPA_ACTION_SUMMARY:{label:"Corrective and preventive actions",unit:"CAPA actions",permission:"quality_event.read",statuses:["OPEN","COMPLETED"]},
  RISK_DISPOSITION_SUMMARY:{label:"Risk register",unit:"risks with assessments",permission:"quality_event.read",statuses:["OPEN","MITIGATING","MONITORING","ACCEPTED","RETIRED"]},
  INTERNAL_AUDIT_SUMMARY:{label:"Audits",unit:"audits",permission:"audit.read",statuses:["PLANNED","IN_PROGRESS","COMPLETED","CANCELLED"]},
  AUDIT_FINDING_SUMMARY:{label:"Audit findings",unit:"audit findings",permission:"audit.read",statuses:["OPEN","UNDER_REVIEW","CLOSED"]},
  MANAGEMENT_REVIEW_SUMMARY:{label:"Management reviews",unit:"management reviews",permission:"management_review.read",statuses:["PLANNED","IN_PROGRESS","COMPLETED","CANCELLED"]},
  MANAGEMENT_ACTION_SUMMARY:{label:"Management review actions",unit:"review actions",permission:"management_review.read",statuses:["OPEN","IN_PROGRESS","COMPLETED","CANCELLED"]},
  PT_EVENT_SUMMARY:{label:"Proficiency testing events",unit:"PT events",permission:"lab_test.read",statuses:["SCHEDULED","OPEN","SUBMITTED","SCORED","CLOSED","CANCELLED"]},
  VALIDATION_PROJECT_SUMMARY:{label:"Validation projects",unit:"validation projects",permission:"lab_test.read",statuses:["DRAFT","IN_PROGRESS","COMPLETED","CANCELLED"]},
  MATERIAL_LOT_SUMMARY:{label:"Inventory lot disposition",unit:"material lots",permission:"inventory.read",statuses:["RECEIVED","ACCEPTED","QUARANTINED","REJECTED","EXPIRED","RECALLED","DEPLETED"]},
  SUPPLIER_QUALIFICATION_SUMMARY:{label:"Supplier qualification",unit:"active suppliers",permission:"procurement.read",statuses:["UNASSESSED","QUALIFIED","CONDITIONAL","NOT_QUALIFIED"]},
  QA_PLAN_SUMMARY:{label:"Quality assurance plans",unit:"QA plans",permission:"qa.read",statuses:["DRAFT","IN_REVIEW","APPROVED","CLOSED","CANCELLED"]},
} as const satisfies Record<string,{label:string;unit:string;permission:string;statuses:readonly string[]}>;

export type ReportSourceKey=keyof typeof reportSourceCatalog;
export const reportSourceKeys=Object.keys(reportSourceCatalog) as ReportSourceKey[];
export const reportSourceStatusValues=reportSourceKeys.reduce((values,key)=>{values[key]=reportSourceCatalog[key].statuses;return values;},{} as Record<ReportSourceKey,readonly string[]>);
export const isReportSourceKey=(key:unknown):key is ReportSourceKey=>typeof key==="string"&&Object.hasOwn(reportSourceCatalog,key);

export const statusLabel=(status:string)=>status.replaceAll("_"," ").toLowerCase().replace(/^./,char=>char.toUpperCase());
