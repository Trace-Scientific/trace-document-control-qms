import { describe,expect,it } from "vitest";
import { evidenceStatus,evidenceSuccessors } from "./evidence-renewal";
describe("personnel renewal register",()=>{
  const today="2026-12-30",base={id:"a",employeeId:"employee",renewsId:null,expiresAt:"2026-12-29"};
  it("uses exact UTC calendar expiry and 30-day boundaries",()=>{
    const empty=new Map<string,string>();
    expect(evidenceStatus(base,null,today,empty)).toBe("EXPIRED");
    expect(evidenceStatus({...base,expiresAt:today},null,today,empty)).toBe("DUE WITHIN 30 DAYS");
    expect(evidenceStatus({...base,expiresAt:"2027-01-29"},null,today,empty)).toBe("DUE WITHIN 30 DAYS");
    expect(evidenceStatus({...base,expiresAt:"2027-01-30"},null,today,empty)).toBe("IN DATE");
    expect(evidenceStatus({...base,expiresAt:null},null,today,empty)).toBe("NO EXPIRATION RECORDED");
    expect(evidenceStatus({...base,expiresAt:"2027-02-28"},"2026-12-31",today,empty)).toBe("NOT YET EFFECTIVE");
  });
  it("only suppresses an explicitly linked predecessor; preserves other records",()=>{
    const renewal={...base,id:"b",renewsId:base.id,expiresAt:"2027-12-29"};
    const unrelated={...base,id:"c"};
    const successors=evidenceSuccessors([base,renewal,unrelated]);
    expect(evidenceStatus(base,null,today,successors)).toBe("RENEWED");
    expect(evidenceStatus(renewal,null,today,successors)).toBe("IN DATE");
    expect(evidenceStatus(unrelated,null,today,successors)).toBe("EXPIRED");
  });
});
