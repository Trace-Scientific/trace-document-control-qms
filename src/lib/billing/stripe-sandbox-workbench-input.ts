import { z } from "zod";
import { isoInstant,paymentUuid } from "./hosted-payment-connection";

const offset=z.string().regex(/^(0|[1-9][0-9]{0,4})$/).transform(Number).pipe(z.number().int().max(10000)).optional().default(0);
export const workbenchReviewerRole=z.enum(["collector","assignee"]);
export const workbenchReviewerSearch=z.string().trim().max(120).refine(value=>Array.from(value).every(character=>character.charCodeAt(0)>=32&&character.charCodeAt(0)!==127));
export const workbenchReviewerPageSize=50;
export const workbenchHistoryKinds=["observations","authorizations","reviews","exceptions"] as const;
export const workbenchQuery=z.discriminatedUnion("view",[
  z.object({view:z.literal("list"),offset}).strict(),
  z.object({view:z.literal("operations"),offset,invoiceId:paymentUuid.optional()}).strict(),
  z.object({view:z.literal("operationsExport"),offset,invoiceId:paymentUuid.optional()}).strict(),
  z.object({view:z.literal("detail"),requestId:paymentUuid}).strict(),
  z.object({view:z.literal("reviewers"),requestId:paymentUuid,role:workbenchReviewerRole,search:workbenchReviewerSearch.optional().default(""),offset}).strict(),
  z.object({view:z.literal("settlement"),requestId:paymentUuid}).strict(),
  z.object({view:z.literal("settlementHistory"),requestId:paymentUuid,offset}).strict(),
  z.object({view:z.literal("commercialHandoff"),requestId:paymentUuid}).strict(),
  z.object({view:z.literal("reconciliation"),requestId:paymentUuid}).strict(),
  z.object({view:z.literal("reconciliationHistory"),requestId:paymentUuid,offset}).strict(),
  z.object({view:z.literal("ledger"),requestId:paymentUuid}).strict(),
  z.object({view:z.literal("ledgerHistory"),requestId:paymentUuid,offset}).strict(),
  z.object({view:z.literal("ledgerReceipt"),requestId:paymentUuid,receiptId:paymentUuid}).strict(),
  z.object({view:z.literal("recovery"),requestId:paymentUuid}).strict(),
  z.object({view:z.literal("retry"),requestId:paymentUuid}).strict(),
  z.object({view:z.literal("retryHistory"),requestId:paymentUuid,offset}).strict(),
  z.object({view:z.literal("recoveryHistory"),requestId:paymentUuid,offset}).strict(),
  z.object({view:z.literal("history"),requestId:paymentUuid,history:z.enum(workbenchHistoryKinds),offset}).strict(),
]);
const revision=z.string().regex(/^[0-9a-f]{64}$/);
const request={requestId:paymentUuid};
export const workbenchReviewReasons=["NEEDS_FRESH_LOOKUP","PROVIDER_EVIDENCE_CONFLICT","AWAITING_PROVIDER","FURTHER_REVIEW_REQUIRED"] as const;
export const workbenchFollowUpReasons=["AWAITING_PROVIDER","NEEDS_FRESH_LOOKUP","EVIDENCE_CONFLICT","ESCALATED"] as const;
export const workbenchRevokeReasons=["OPERATOR_WITHDRAWN","SCOPE_CHANGED","SYNTHETIC_DATA_UNCONFIRMED","FURTHER_REVIEW_REQUIRED"] as const;
export const workbenchCommand=z.discriminatedUnion("action",[
  z.object({action:z.literal("authorizeRetry"),...request,revision,dispositionId:paymentUuid,attestation:z.literal("ONE_SYNTHETIC_REPLACEMENT_ORIGINAL_RETAINED")}).strict(),
  z.object({action:z.literal("closeReconciliation"),...request,revision,postingId:paymentUuid,attestation:z.literal("SYNTHETIC_RECONCILIATION_ONLY")}).strict(),
  z.object({action:z.literal("postLedger"),...request,revision,confirmationId:paymentUuid,attestation:z.literal("SYNTHETIC_LEDGER_POSTING")}).strict(),
  z.object({action:z.literal("recordRecoveryDisposition"),...request,revision,lookupId:paymentUuid,attestation:z.literal("READINESS_ONLY_RESERVATION_RETAINED")}).strict(),
  z.object({action:z.literal("proposeSettlement"),...request,revision,attestation:z.literal("SYNTHETIC_SETTLEMENT_REHEARSAL")}).strict(),
  z.object({action:z.literal("confirmSettlement"),...request,revision,proposalId:paymentUuid,attestation:z.literal("SYNTHETIC_SETTLEMENT_REHEARSAL")}).strict(),
  z.object({action:z.literal("issue"),...request,collectorId:paymentUuid,issuanceId:paymentUuid,minutes:z.number().int().min(3).max(15),attestation:z.literal("SYNTHETIC_READ_ONLY_ACCEPTANCE")}).strict(),
  z.object({action:z.literal("revoke"),...request,approvalId:paymentUuid,reason:z.enum(workbenchRevokeReasons)}).strict(),
  z.object({action:z.literal("review"),...request,revision,decision:z.enum(["KEEP_HELD","ACKNOWLEDGE_MATCHED"]),reason:z.enum(["MATCHED_EVIDENCE",...workbenchReviewReasons])}).strict(),
  z.object({action:z.literal("assign"),...request,revision,previousId:paymentUuid.nullable(),assigneeId:paymentUuid,dueAt:isoInstant}).strict(),
  z.object({action:z.literal("followUp"),...request,revision,previousId:paymentUuid,reason:z.enum(workbenchFollowUpReasons)}).strict(),
]);
export type WorkbenchQuery=z.infer<typeof workbenchQuery>;
export type WorkbenchCommand=z.infer<typeof workbenchCommand>;
