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
