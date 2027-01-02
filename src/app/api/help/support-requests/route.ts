import { Prisma } from "@prisma/client";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { settlementDetailInput } from "@/lib/billing/client-financial-document";
import { supportRequestIdInput } from "@/lib/help/support-request-notification";
import { isSameOriginBrowserMutation } from "@/lib/security/browser-mutation-origin";
import { ClientBillingAccessDenied, withAuthenticatedClientBillingScope, withClientBillingScope } from "@/lib/billing/client-authorization";
import { authenticateRequest, AuthenticationRequiredError } from "@/lib/security/authenticated-request";
import { createHelpSupportRequest, HELP_SUPPORT_CATEGORIES, HELP_SUPPORT_PRIORITIES, HelpSupportInvoiceUnavailable, HelpSupportHistoryCursorUnavailable, HelpSupportRequestValidationError, HelpSupportSubmissionConflict, listOwnHelpSupportRequests } from "@/lib/platform/help-support-request";

const schema = z.object({
  subject: z.string().min(3).max(200),
  description: z.string().min(10).max(4000),
  category: z.enum(HELP_SUPPORT_CATEGORIES),
  priority: z.enum(HELP_SUPPORT_PRIORITIES),
  applicationVersion: z.string().max(120).nullish(),
  pageContext: z.string().max(120).nullish(),
  browserFamily: z.string().max(120).nullish(),
  correlationId: z.string().max(160).nullish(),
  billingInvoiceId: z.string().uuid().optional(),
  billingTransaction: settlementDetailInput.optional(),
  submissionKey: z.string().uuid().optional(),
}).refine(input => (!input.billingInvoiceId || input.category === "BILLING") && (!input.billingTransaction || Boolean(input.billingInvoiceId)));

export async function GET(request: NextRequest) {
  const headers = { "Cache-Control": "no-store" };
  try {
    const context = await authenticateRequest(request);
    const params = request.nextUrl.searchParams;
    if ([...params.keys()].some(key => params.getAll(key).length !== 1))
      return NextResponse.json({ error: "Invalid support request reference" }, { status: 400, headers });
    const { id: requestId, invoiceId, before } = z.object({
      id: supportRequestIdInput.optional(), invoiceId: z.string().uuid().optional(), before: z.string().uuid().optional(),
    }).strict().refine(input => !input.id || (!input.invoiceId && !input.before)).parse(Object.fromEntries(params));
    const page = await withAuthenticatedClientBillingScope(context, "billing.read", (tx, scope) =>
      listOwnHelpSupportRequests(scope, requestId, { tx, customerAccountId: scope.customerAccountId, invoiceId }, before),
    ).catch(error => {
      if (error instanceof ClientBillingAccessDenied && !invoiceId) return listOwnHelpSupportRequests(context, requestId, undefined, before);
      throw error;
    });
    if (requestId && page.data.length === 0) {
      return NextResponse.json({ error: "Support request not found" }, { status: 404, headers });
    }
    return NextResponse.json(page, { headers });
  } catch (error) {
    if (error instanceof AuthenticationRequiredError) return NextResponse.json({ error: "Authentication required" }, { status: 401, headers });
    if (error instanceof ClientBillingAccessDenied) return NextResponse.json({ error: "Billing access denied" }, { status: 403, headers });
    if (error instanceof HelpSupportHistoryCursorUnavailable) return NextResponse.json({ error: "Support request history reference unavailable" }, { status: 404, headers });
    if (error instanceof HelpSupportInvoiceUnavailable) return NextResponse.json({ error: "Invoice unavailable" }, { status: 404, headers });
    if (error instanceof z.ZodError) return NextResponse.json({ error: "Invalid support request reference" }, { status: 400, headers });
    return NextResponse.json({ error: "Support request history could not be loaded" }, { status: 500, headers });
  }
}

export async function POST(request: NextRequest) {
  try {
    const context = await authenticateRequest(request);
    const input = schema.parse(await request.json());
    const { billingInvoiceId, billingTransaction, ...details } = input;
    if ((billingInvoiceId || details.submissionKey) && !isSameOriginBrowserMutation(request)) {
      return NextResponse.json({ error: "Invalid request origin" }, { status: 403 });
    }
    const data = billingInvoiceId
      ? await withClientBillingScope(request, "billing.read", (tx, scope) => createHelpSupportRequest(
        scope, details, { id: billingInvoiceId, customerAccountId: scope.customerAccountId, tx, transaction: billingTransaction },
      ))
      : await createHelpSupportRequest(context, details);
    return NextResponse.json({ data: { id: data.id, status: data.status, submittedAt: data.submittedAt } }, { status: data.replayed ? 200 : 201 });
  } catch (error) {
    if (error instanceof AuthenticationRequiredError) return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    if (error instanceof ClientBillingAccessDenied || error instanceof HelpSupportInvoiceUnavailable) {
      return NextResponse.json({ error: "The billing reference is unavailable. Remove it to submit a general billing request." }, { status: 404 });
    }
    if (error instanceof HelpSupportSubmissionConflict) {
      return NextResponse.json({ error: "This submission reference already belongs to a different request. Check My support requests." }, { status: 409 });
    }
    if (error instanceof Prisma.PrismaClientKnownRequestError &&
      (error.code === "P2034" || (error.code === "P2010" && error.meta?.code === "40001"))) {
      return NextResponse.json({ error: "Submission could not be confirmed. Retry the same request." }, { status: 503 });
    }
    if (error instanceof z.ZodError || error instanceof HelpSupportRequestValidationError) return NextResponse.json({ error: "Support request validation failed" }, { status: 400 });
    return NextResponse.json({ error: "Support request could not be submitted" }, { status: 500 });
  }
}
