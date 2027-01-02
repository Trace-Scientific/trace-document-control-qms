import {z} from "zod";
import {sandboxNoticeKind} from "./stripe-sandbox-autopay-notice";
import {paymentUuid} from "./hosted-payment-connection";
const offset=z.string().regex(/^(0|[1-9][0-9]{0,4})$/).transform(Number).pipe(z.number().int().max(10000)).optional().default(0);
export const autopayQueueFilter=z.enum(["all","scheduled","failed"]);
export const autopayQuery=z.object({offset,historyOffset:offset,invoiceId:paymentUuid.optional(),filter:autopayQueueFilter.optional(),format:z.literal("csv").optional()}).strict();
export const autopayFailureHistoryCursor=z.string().regex(/^v[12]:[0-9a-f]{64}$/);
export const autopayFailureHistoryQuery=z.object({view:z.literal("failureHistory"),scheduleId:paymentUuid,before:autopayFailureHistoryCursor.optional()}).strict();
export type AutopayQueueFilter=z.infer<typeof autopayQueueFilter>;
const attestation=z.literal("SYNTHETIC_AUTOPAY_ONLY_NO_CHARGE");
export const autopayCommand=z.discriminatedUnion("action",[
  z.object({action:z.literal("consent"),id:paymentUuid,previousId:paymentUuid.nullable(),decision:z.enum(["ACCEPTED","REVOKED"]),attestation}).strict(),
  z.object({action:z.literal("mandate"),consentId:paymentUuid,attestation}).strict(),
  z.object({action:z.literal("schedule"),invoiceId:paymentUuid,consentId:paymentUuid,revision:z.string().regex(/^[0-9a-f]{64}$/),attestation}).strict(),
  z.object({action:z.literal("notice"),scheduleId:paymentUuid,kind:sandboxNoticeKind,revision:z.string().regex(/^[0-9a-f]{64}$/),attestation}).strict(),
  z.object({action:z.literal("reviewFailure"),scheduleId:paymentUuid,revision:z.string().regex(/^[0-9a-f]{64}$/),attestation}).strict(),
  z.object({action:z.literal("outcome"),scheduleId:paymentUuid,outcome:z.enum(["SIMULATED_SUCCESS","FAILED_MANUAL_FALLBACK","CANCELLED"]),attestation}).strict(),
]);
export type AutopayCommand=z.infer<typeof autopayCommand>;
