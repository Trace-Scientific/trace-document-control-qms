import { describe,expect,it } from "vitest";
import { caseMutation,validateCaseAction,type CaseEvent,type CaseMutation } from "./quickbooks-exception-cases";
const a="11111111-1111-4111-8111-111111111111",b="22222222-2222-4222-8222-222222222222",c="33333333-3333-4333-8333-333333333333";
const now=new Date("2026-12-27T00:00:00Z"),future="2026-12-28T00:00:00Z";
const actor={identityId:a,membershipId:b};
const base:CaseMutation={connectionId:a,customerAccountId:b,sourceKind:"STATEMENT_EXCEPTION",sourceId:c,ordinal:2,action:"ASSIGN",expectedSequence:0,
  sourceDigest:"a".repeat(64),submissionKey:c,ownerIdentityId:a,ownerMembershipId:b,priority:"NORMAL",dueAt:future,reason:"Synthetic case"};
const event:CaseEvent={id:c,sequence:1,sourceDigest:base.sourceDigest,action:"ASSIGN",state:"OPEN",ownerIdentityId:a,ownerMembershipId:b,
  priority:"NORMAL",dueAt:new Date(future),reason:base.reason,actorIdentityId:a,actorMembershipId:b,recordedAt:now};
const check=(prior:CaseEvent|null,patch:Partial<CaseMutation>,who=actor,active=true)=>validateCaseAction(prior,{...base,expectedSequence:prior?.sequence??0,...patch},who,active,now);
describe("assigned accounting exception cases",()=>{
  it("requires exact source kind and ordinal and rejects unknown mutation fields",()=>{
    expect(caseMutation.safeParse(base).success).toBe(true);
    expect(caseMutation.safeParse({...base,ordinal:0}).success).toBe(false);
    expect(caseMutation.safeParse({...base,sourceKind:"CUSTOMER_EXPORT",ordinal:0}).success).toBe(true);
    expect(caseMutation.safeParse({...base,execute:true}).success).toBe(false);
  });
  it("requires an active initial exception and exact sequence",()=>{
    expect(()=>check(null,{})).not.toThrow();
    expect(()=>check(null,{},actor,false)).toThrow();
    expect(()=>check(event,{action:"FOLLOW_UP",expectedSequence:0})).toThrow();
    expect(()=>check(event,{action:"ASSIGN"})).toThrow();
  });
  it("requires different owner for reassignment and exact membership for follow-up",()=>{
    expect(()=>check(event,{action:"REASSIGN"})).toThrow();
    expect(()=>check(event,{action:"REASSIGN",ownerIdentityId:c})).not.toThrow();
    expect(()=>check(event,{action:"FOLLOW_UP"},{identityId:a,membershipId:c})).toThrow();
    expect(()=>check(event,{action:"FOLLOW_UP",ownerIdentityId:c})).toThrow();
    expect(()=>check(event,{action:"FOLLOW_UP",priority:"HIGH"})).toThrow();
    expect(()=>check(event,{action:"FOLLOW_UP"})).not.toThrow();
  });
  it("allows escalation only upward or overdue renewal",()=>{
    expect(()=>check(event,{action:"ESCALATE",priority:"HIGH"})).not.toThrow();
    expect(()=>check({...event,priority:"URGENT"},{action:"ESCALATE",priority:"HIGH"})).toThrow();
    expect(()=>check({...event,priority:"URGENT"},{action:"ESCALATE",priority:"URGENT"})).toThrow();
    expect(()=>check({...event,priority:"URGENT",dueAt:now},{action:"ESCALATE",priority:"URGENT"})).not.toThrow();
  });
  it("requires future follow-up or explicit tracking acknowledgment, preserves separate source state",()=>{
    expect(()=>check(event,{action:"FOLLOW_UP",dueAt:now.toISOString()})).toThrow();
    expect(()=>check(event,{action:"ACKNOWLEDGE"})).toThrow();
    expect(()=>check(event,{action:"ACKNOWLEDGE",dueAt:null},actor,false)).not.toThrow();
    const acknowledged:CaseEvent={...event,state:"ACKNOWLEDGED",action:"ACKNOWLEDGE",dueAt:null};
    expect(()=>check(acknowledged,{action:"FOLLOW_UP"})).toThrow();
    expect(()=>check(acknowledged,{action:"REOPEN"})).not.toThrow();
  });
});
