import { describe, expect, it } from "vitest";
import { paymentWithdrawalInput } from "./quickbooks-payment-withdrawal";
import { paymentApprovalInput } from "./quickbooks-payment-approval";

const connectionId = "10000000-0000-4000-8000-000000000001";
const approvalId = "10000000-0000-4000-8000-000000000002";
describe("sandbox payment approval recovery", () => {
  it("requires explicit local withdrawal scope, confirmation and reason", () => {
    const valid = { action:"WITHDRAW", connectionId, approvalId, reason:"  Changed sandbox evidence  ", confirmed:true };
    expect(paymentWithdrawalInput.parse(valid).reason).toBe("Changed sandbox evidence");
    for (const input of [
      {...valid, confirmed:false}, {...valid, reason:" "}, {...valid, connectionId:undefined}, {...valid, action:"EXECUTE"},
      {...valid, provider:"PRODUCTION"}, {...valid, approvalId:"bad"},
    ]) expect(paymentWithdrawalInput.safeParse(input).success).toBe(false);
  });
  it("recognizes the replacement snapshot identifier without accepting ambiguous input", () => {
    const initial = {connectionId,externalPaymentId:"33",expectedVersion:"1",expectedCustomerId:"11",expectedDate:"2026-12-01",
      expectedAmountCents:100,expectedAllocations:[{externalInvoiceId:"22",invoiceId:approvalId,amountCents:100}],
      approvalReason:"Synthetic review",confirmed:true};
    expect(paymentApprovalInput.safeParse(initial).success).toBe(true);
    expect(paymentApprovalInput.safeParse({...initial,expectedPreviousApprovalId:approvalId}).success).toBe(true);
    expect(paymentApprovalInput.safeParse({...initial,expectedPreviousApprovalId:"33"}).success).toBe(false);
  });
});
