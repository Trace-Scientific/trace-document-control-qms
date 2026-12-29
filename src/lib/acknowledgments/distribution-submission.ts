type DistributionResult =
  | { status: "confirmed"; created: number; skippedExisting: number }
  | { status: "rejected"; message: string }
  | { status: "unconfirmed" };

export async function submitAcknowledgmentDistribution(
  endpoint: string,
  input: object,
): Promise<DistributionResult> {
  try {
    const response = await fetch(endpoint, {
      method: "POST",
      credentials: "same-origin",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(input),
    });
    const body = await response.json().catch(() => null);
    if (response.status >= 400 && response.status < 500 && response.status !== 408) {
      return {
        status: "rejected",
        message: typeof body?.error === "string" && body.error.trim()
          ? body.error
          : "The acknowledgment audience could not be assigned.",
      };
    }
    const { created, skippedExisting } = body?.data ?? {};
    if (response.ok && Number.isSafeInteger(created) && created >= 0
      && Number.isSafeInteger(skippedExisting) && skippedExisting >= 0) {
      return { status: "confirmed", created, skippedExisting };
    }
    return { status: "unconfirmed" };
  } catch {
    return { status: "unconfirmed" };
  }
}

export function distributionDueAt(localDateTime: string): string | null {
  const dueAt = new Date(localDateTime);
  return Number.isNaN(dueAt.getTime()) ? null : dueAt.toISOString();
}

export function localDeadlineInDays(days: number, now = new Date()): string {
  const date = new Date(now);
  date.setDate(date.getDate() + days);
  date.setHours(17, 0, 0, 0);
  const two = (num: number) => String(num).padStart(2, "0");
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}T${two(date.getHours())}:${two(date.getMinutes())}`;
}

type ConfirmationResult =
  | { status: "confirmed"; receipt: import("./audience-distribution").DistributionReceipt }
  | { status: "rejected"; message: string; httpStatus: number }
  | { status: "unconfirmed" };

export async function submitPreviewedDistribution(endpoint: string, input: { submissionId: string }): Promise<ConfirmationResult> {
  try {
    const response = await fetch(endpoint, {
      method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify(input),
    });
    const body = await response.json().catch(() => null);
    if (response.status >= 400 && response.status < 500 && response.status !== 408) {
      return { status: "rejected", httpStatus: response.status, message: typeof body?.error === "string" && body.error.trim()
        ? body.error : "The distribution could not be confirmed. Refresh the preview." };
    }
    const receipt = body?.data;
    if (response.ok && receipt?.submissionId === input.submissionId && Number.isSafeInteger(receipt.created) && receipt.created >= 0 &&
        Number.isSafeInteger(receipt.skippedExisting) && receipt.skippedExisting >= 0 && typeof receipt.assignedAt === "string" &&
        typeof receipt.replayed === "boolean" && receipt.document && Array.isArray(receipt.audiences)) {
      return { status: "confirmed", receipt };
    }
    return { status: "unconfirmed" };
  } catch { return { status: "unconfirmed" }; }
}
