import { z } from "zod";

export const supportRequestIdInput = z.string().uuid();

export function supportRequestNotificationUrl(templateKey: string, payload: unknown): string | null {
  if (templateKey !== "HELP_SUPPORT_ACKNOWLEDGED" && templateKey !== "HELP_SUPPORT_CLOSED") return null;
  if (!payload || typeof payload !== "object" || !("supportRequestId" in payload)) return null;
  const id = supportRequestIdInput.safeParse(payload.supportRequestId);
  return id.success ? "/help?" + new URLSearchParams({ request: id.data }) : null;
}
