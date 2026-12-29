import { describe,expect,it } from "vitest";
import { creditObservationDecisionInput,creditObservationPreviewInput,creditObservationRecordInput } from "./quickbooks-credit-observations";

const connectionId="11111111-1111-4111-8111-111111111111";
const observationId="22222222-2222-4222-8222-222222222222";
const expectedDigest="a".repeat(64);
const scope={connectionId,externalCreditMemoId:"33",externalApplicationId:"44"};

describe("credit observation input boundaries",()=>{
  it("accepts only bounded provider identifiers and rejects execution fields",()=>{
    expect(creditObservationPreviewInput.safeParse({...scope,action:"PREVIEW"}).success).toBe(true);
    expect(creditObservationPreviewInput.safeParse({...scope,action:"PREVIEW",executionEnabled:true}).success).toBe(false);
    expect(creditObservationPreviewInput.safeParse({...scope,action:"PREVIEW",externalCreditMemoId:"33/34"}).success).toBe(false);
  });
  it("requires an explicit confirmed, digest-bound recording",()=>{
    const input={...scope,action:"RECORD",submissionId:observationId,expectedDigest,reason:"  Review credit  ",confirmed:true};
    expect(creditObservationRecordInput.parse(input).reason).toBe("Review credit");
    for(const invalid of [{confirmed:false},{expectedDigest:"x"},{reason:" "},{action:"APPROVE"}]){
      expect(creditObservationRecordInput.safeParse({...input,...invalid}).success).toBe(false);
    }
  });
  it("requires a calendar deadline for follow-up only and does not accept posting decisions",()=>{
    const input={action:"DECIDE",connectionId,observationId,expectedDigest,decision:"FOLLOW_UP_REQUIRED",dueAt:"2099-01-01",reason:"Review again",confirmed:true};
    expect(creditObservationDecisionInput.safeParse(input).success).toBe(true);
    for(const invalid of [{dueAt:null},{dueAt:"2099-02-30"},{decision:"ACKNOWLEDGED"},{decision:"EXECUTE",dueAt:null}]){
      expect(creditObservationDecisionInput.safeParse({...input,...invalid}).success).toBe(false);
    }
    expect(creditObservationDecisionInput.safeParse({...input,decision:"WITHDRAWN",dueAt:null}).success).toBe(true);
  });
});
