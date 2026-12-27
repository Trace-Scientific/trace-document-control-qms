import { expect,it } from "vitest";
import { formatSandboxAutopayQueue,formatSandboxPaymentQueue } from "./sandbox-queue-export";
it("produces explicitly synthetic page-only exports, strips extra objects and protects formulas",()=>{
  const extra={providerAccountId:"acct_private",providerSessionId:"cs_test_secret",recipient:"private@example.invalid"};
  const payment=formatSandboxPaymentQueue({offset:10,hasMore:true,rows:[{...extra,requestId:"internal",invoiceNumber:"=injection",amountCents:1200,currency:"USD",startedAt:"now",status:"MATCHED",observedAt:"now",reviewDecision:null,exception:null,reconciliation:{kind:"HELD",reason:"INVOICE_CHANGED",reopened:true,canClose:false}}]},"today");
  expect(payment).toContain("SANDBOX ONLY");expect(payment).toContain("Current page only");expect(payment).toContain('"\'=injection"');expect(payment).toContain('"INVOICE_CHANGED","Yes"');
  const auto=formatSandboxAutopayQueue({offset:0,hasMore:false,rows:[{...extra,invoiceNumber:"TS-1",amountCents:1200,dueAt:"now",status:"FAILED_MANUAL_FALLBACK",schedule:null,notice:{kind:"FAILED",recorded:true},failure:{invoiceState:"INVOICE_CHANGED_OR_HELD",revision:"a".repeat(64),prior:null,canReview:true}}]},"today","failed");
  expect(auto).toContain("Synthetic autopay");expect(auto).toContain('"Queue filter","failed"');expect(auto).toContain("INVOICE_CHANGED_OR_HELD");
  expect(payment+auto).not.toMatch(/acct_private|cs_test_secret|private@example.invalid/);
  expect(auto).not.toContain("a".repeat(64));
});
