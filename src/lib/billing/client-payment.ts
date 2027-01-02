import type { NextRequest } from "next/server";
import { withRequiredClientBillingGrants } from "./client-authorization";
import { readClientBillingHistory, type ClientInvoiceHistoryRow } from "./client-history";
import { paymentActivation } from "./payment-intent-input";

export class ClientPaymentInvoiceNotFound extends Error {
  constructor() {
    super("Invoice not found");
    this.name = "ClientPaymentInvoiceNotFound";
  }
}

function invoicePaymentPreview(invoice: ClientInvoiceHistoryRow) {
  return {
    id: invoice.id,
    invoiceNumber: invoice.invoiceNumber,
    currency: invoice.currency,
    remainingCents: invoice.remainingCents,
    dueAt: invoice.dueAt,
    state: invoice.status === "VOIDED" ? "VOIDED" : BigInt(invoice.remainingCents) > 0n ? "BALANCE_DUE" : "NO_BALANCE",
  } as const;
}

export async function getClientPaymentAvailability(request: NextRequest, invoiceId?: string) {
  return withRequiredClientBillingGrants(
    request,
    invoiceId ? ["billing.payment.manage", "billing.read"] : ["billing.payment.manage"],
    async (tx, scope) => {
      let invoice = null;
      if (invoiceId) {
        const history = await readClientBillingHistory(tx, scope.customerAccountId, { kind: "INVOICES", invoiceId, page: 1 });
        const record = history.kind === "INVOICES" ? history.rows[0] : undefined;
        if (!record || record.id !== invoiceId) throw new ClientPaymentInvoiceNotFound();
        invoice = invoicePaymentPreview(record);
      }

      const [preference] = await tx.$queryRaw<Array<{ version: number }>>`
        SELECT "version" FROM "ClientPaymentPreference"
        WHERE "customerAccountId" = ${scope.customerAccountId}::uuid
      `;
      return {
        ...paymentActivation,
        autopayEnabled: false,
        preferenceVersion: preference?.version ?? 0,
        paymentMethods: [],
        reason: "PAYMENT_PROVIDER_NOT_ACTIVATED",
        invoice,
      } as const;
    },
  );
}
