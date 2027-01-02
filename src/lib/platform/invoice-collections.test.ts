import { describe, expect, it } from "vitest";
import { describeCollection, collectionMatches, collectionOwnerMatches, collectionReview, collectionCsv, type CollectionFacts } from "./invoice-collections";
import { financialCsv } from "@/lib/billing/financial-download";

const now = new Date("2026-12-28T10:00:00Z");
const facts: CollectionFacts = { id:"invoice",customerAccountId:"customer",customerCode:"=unsafe",customerName:"Lab",invoiceNumber:"123",
  status:"ISSUED",currency:"USD",amountCents:50000,issuedAt:new Date("2026-11-01T00:00:00Z"),dueAt:new Date("2026-12-27T00:00:00Z"),
  payments:{net:"15000",evidence:[["payment",15000,null]]},credits:{net:"5000",evidence:[["credit",5000,null]]},latestReview:null };
describe("internal collection follow-up",()=>{
  const initial=describeCollection(facts,now);
  const review={id:"review",sequence:1,snapshotHash:initial.snapshotHash,disposition:"DISPUTE_REVIEW" as const,
    followUpAt:"2026-12-29T00:00:00Z",recordedAt:now,ownerMembershipId:"owner",ownerName:"Reviewer",ownerEligible:true};
  it("uses exact integer balances and UTC overdue boundaries",()=>{
    expect(initial).toMatchObject({balanceCents:"30000",overdue:true,state:"NEEDS_REVIEW"});
    expect(collectionMatches(initial,"attention")).toBe(true);
    expect(describeCollection({...facts,dueAt:now},now).state).toBe("CURRENT");
    expect(describeCollection({...facts,dueAt:new Date("2026-12-29T15:00:00Z")},now).overdue).toBe(false);
  });
  it("preserves scheduled work until due; evidence changes take precedence",()=>{
    const scheduled=describeCollection({...facts,latestReview:review},now);
    expect(scheduled.state).toBe("SCHEDULED");
    expect(collectionMatches(scheduled,"scheduled")).toBe(true);
    expect(describeCollection({...facts,latestReview:review},new Date(review.followUpAt)).state).toBe("DUE");
    expect(describeCollection({...facts,customerName:"Renamed",latestReview:review},now).state).toBe("SCHEDULED");
    expect(describeCollection({...facts,payments:{net:"15000",evidence:[["different",15000,null]]},latestReview:review},now).state).toBe("EVIDENCE_CHANGED");
    expect(describeCollection({...facts,payments:{net:"0",evidence:[["payment",15000,"reversal"]]},latestReview:review},now).state).toBe("EVIDENCE_CHANGED");
  });
  it("surfaces legacy and unavailable ownership and supports personal worklists without changing evidence",()=>{
    const mine=describeCollection({...facts,latestReview:review},now);
    expect(collectionOwnerMatches(mine,"mine","owner")).toBe(true);
    expect(collectionOwnerMatches(mine,"mine","different")).toBe(false);
    expect(collectionOwnerMatches(mine,"unassigned","owner")).toBe(false);
    const unavailable=describeCollection({...facts,latestReview:{...review,ownerEligible:false}},now);
    expect(unavailable.state).toBe("OWNER_UNAVAILABLE");
    expect(unavailable.snapshotHash).toBe(mine.snapshotHash);
    expect(collectionMatches(unavailable,"attention")).toBe(true);
    expect(collectionOwnerMatches(unavailable,"mine","owner")).toBe(false);
    expect(collectionOwnerMatches(unavailable,"unassigned","owner")).toBe(true);
    const legacy=describeCollection({...facts,latestReview:{...review,ownerMembershipId:null,ownerName:null,ownerEligible:false}},now);
    expect(legacy.state).toBe("OWNER_UNASSIGNED");
    expect(collectionMatches(legacy,"scheduled")).toBe(false);
    expect(collectionOwnerMatches(initial,"unassigned","owner")).toBe(true);
  });
  it("removes paid and voided invoices from attention while preserving reviewed history",()=>{
    for(const row of [describeCollection({...facts,credits:{net:"35000",evidence:[]},latestReview:review},now),
      describeCollection({...facts,status:"VOIDED",latestReview:review},now)]){
      expect(row.balanceCents).toBe("0");
      expect(row.state).toBe("NO_BALANCE");
      expect(collectionMatches(row,"attention")).toBe(false);
      expect(collectionMatches(row,"history")).toBe(true);
    }
  });
  it("strictly rejects extra input and exports safe, reason-free CSV columns",()=>{
    expect(collectionReview.safeParse({invoiceId:crypto.randomUUID(),submissionKey:crypto.randomUUID(),snapshotHash:"a".repeat(64),
      expectedSequence:0,disposition:"CONTACT_PLANNED",followUpAt:"2026-12-29T00:00:00Z",reason:"Internal planning",send:true}).success).toBe(false);
    const csv=financialCsv(collectionCsv({asOf:now.toISOString(),total:1,page:1,pageSize:50,totals:[],rows:[initial]}));
    expect(csv).toContain("\"'=unsafe\"");
    expect(csv).not.toContain("snapshotHash");
    expect(csv).not.toContain("payment");
  });
});
