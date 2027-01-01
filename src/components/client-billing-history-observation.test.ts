import {describe,expect,it} from "vitest";
import {assertBillingHistoryPage,billingHistoryRequestKey,matchingHistoryObservation} from "./client-billing-history-observation";
describe("financial history observation scope",()=>{
  it("shows only the exact filter, page and refresh and never reuses a stale error",()=>{
    const query="kind=INVOICES&status=OUTSTANDING";
    const key=billingHistoryRequestKey(query,1,0);
    const rows={key,data:{rows:[{id:"invoice"}],totals:100}};
    const error={key,data:"Previous request failed"};
    expect(matchingHistoryObservation(rows,key)).toEqual(rows.data);
    for(const other of [billingHistoryRequestKey("kind=PAYMENTS",1,0),billingHistoryRequestKey(query,2,0),billingHistoryRequestKey(query,1,1)]){
      expect(matchingHistoryObservation(rows,other)).toBeNull();
      expect(matchingHistoryObservation(error,other)).toBeNull();
    }
  });
  it("rejects mismatched or malformed response pages before making rows actionable",()=>{
    const response={kind:"INVOICES",page:2,pageSize:50,matchingRows:"100",rows:[{id:"invoice"}],hasMore:false};
    expect(()=>assertBillingHistoryPage(response,"INVOICES",2)).not.toThrow();
    for(const patch of [{kind:"PAYMENTS"},{page:1},{pageSize:0},{pageSize:1.5},{matchingRows:"1.2"},{rows:null},{hasMore:"true"}]){
      expect(()=>assertBillingHistoryPage({...response,...patch},"INVOICES",2)).toThrow("does not match");
    }
  });
});
