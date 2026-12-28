import { describe,expect,it } from "vitest";
import { retainedAccountingSubmission } from "./recoverable-accounting-submission";

describe("accounting submission recovery",()=>{
  const original={submissionKey:"original-key",expectedSequence:3,reason:"original reason",snapshotHash:"original evidence"};
  it("keeps the actual original request after an uncertain response or rejected retry",()=>{
    const pending=retainedAccountingSubmission(null,original,{status:"unconfirmed"});
    expect(pending).toBe(original);
    expect(retainedAccountingSubmission(pending,original,{status:"rejected",message:"Evidence changed"})).toBe(original);
    expect(retainedAccountingSubmission(pending,original,{status:"unconfirmed"})).toBe(original);
    expect(retainedAccountingSubmission(pending,original,{status:"saved",id:"recorded"})).toBeNull();
  });
  it("does not retain a definite first rejection or a confirmed initial save",()=>{
    expect(retainedAccountingSubmission(null,original,{status:"rejected",message:"Not allowed"})).toBeNull();
    expect(retainedAccountingSubmission(null,original,{status:"saved",id:"recorded"})).toBeNull();
  });
});
