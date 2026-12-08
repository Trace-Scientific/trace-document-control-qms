export function inspectSynchronizationRetryPolicy(job:{operation:string;status:string;attemptCount:number;expired:boolean}){
 const blockers:string[]=[];
 if(!Number.isSafeInteger(job.attemptCount)||job.attemptCount<0)blockers.push("INVALID_ATTEMPT_COUNT");
 if(job.attemptCount>0)blockers.push("PRIOR_ATTEMPT_REQUIRES_RECONCILIATION");
 if(job.status!=="PENDING")blockers.push("JOB_NOT_PENDING");
 if(job.expired)blockers.push("EXPIRED_LEASE_REQUIRES_REVIEW");
 if(!["CUSTOMER_EXPORT","INVOICE_EXPORT"].includes(job.operation))blockers.push("OPERATION_NOT_SUPPORTED");
 const firstAttemptCandidate=blockers.length===0;
 return {firstAttemptCandidate,retryEnabled:false,blockers:[...blockers,"RETRY_EXECUTION_DISABLED"],requiresReconciliation:job.attemptCount>0||job.status==="REVIEW_REQUIRED"||job.expired};
}
