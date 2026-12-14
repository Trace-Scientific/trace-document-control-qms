import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { supportRequestIdInput } from "@/lib/help/support-request-notification";
import { isSameOriginBrowserMutation } from "@/lib/security/browser-mutation-origin";
import { ClientBillingAccessDenied, withClientBillingScope } from "@/lib/billing/client-authorization";
import { authenticateRequest, AuthenticationRequiredError } from "@/lib/security/authenticated-request";
import { createHelpSupportRequest, HELP_SUPPORT_CATEGORIES, HELP_SUPPORT_PRIORITIES, HelpSupportInvoiceUnavailable, HelpSupportRequestValidationError, listOwnHelpSupportRequests } from "@/lib/platform/help-support-request";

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
}).refine(input => !input.billingInvoiceId || input.category === "BILLING");

export async function GET(request: NextRequest) {
  const headers = { "Cache-Control": "no-store" };
  try {
    const context = await authenticateRequest(request);
    const raw = request.nextUrl.searchParams.get("id");
    const requestId = raw === null ? undefined : supportRequestIdInput.parse(raw);
    const data = await listOwnHelpSupportRequests(context, requestId);
    if (requestId && data.length === 0) {
      return NextResponse.json({ error: "Support request not found" }, { status: 404, headers });
    }
    return NextResponse.json({ data }, { headers });
  } catch (error) {
    if (error instanceof AuthenticationRequiredError) return NextResponse.json({ error: "Authentication required" }, { status: 401, headers });
    if (error instanceof z.ZodError) return NextResponse.json({ error: "Invalid support request reference" }, { status: 400, headers });
    return NextResponse.json({ error: "Support request history could not be loaded" }, { status: 500, headers });
  }
}

export async function POST(request: NextRequest) {
  try {
    const context = await authenticateRequest(request);
    const input = schema.parse(await request.json());
    const { billingInvoiceId, ...details } = input;
    if (billingInvoiceId && !isSameOriginBrowserMutation(request)) {
      return NextResponse.json({ error: "Invalid request origin" }, { status: 403 });
    }
    const data = billingInvoiceId
      ? await withClientBillingScope(request, "billing.read", (tx, scope) => createHelpSupportRequest(
        scope, details, { id: billingInvoiceId, customerAccountId: scope.customerAccountId, tx },
      ))
      : await createHelpSupportRequest(context, details);
    return NextResponse.json({ data: { id: data.id, status: data.status, submittedAt: data.submittedAt } }, { status: 201 });
  } catch (error) {
    if (error instanceof AuthenticationRequiredError) return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    if (error instanceof ClientBillingAccessDenied || error instanceof HelpSupportInvoiceUnavailable) {
      return NextResponse.json({ error: "The invoice reference is unavailable. Remove it to submit a general billing request." }, { status: 404 });
    }
    if (error instanceof z.ZodError || error instanceof HelpSupportRequestValidationError) return NextResponse.json({ error: "Support request validation failed" }, { status: 400 });
    return NextResponse.json({ error: "Support request could not be submitted" }, { status: 500 });
  }
}
