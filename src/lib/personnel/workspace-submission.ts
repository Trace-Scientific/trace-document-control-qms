type SubmissionResult =
  | { status: "saved" }
  | { status: "rejected"; message: string }
  | { status: "unconfirmed" };

export async function submitPersonnelChange(
  path: string,
  input: object,
  fallbackError: string,
): Promise<SubmissionResult> {
  try {
    const response = await fetch(path, {
      method: "POST",
      credentials: "same-origin",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(input),
    });
    const body = await response.json().catch(() => null);
    if (response.status >= 400 && response.status < 500 && response.status !== 408) {
      const error = body?.error;
      return { status: "rejected", message: typeof error === "string" && error.trim() ? error : fallbackError };
    }
    if (response.ok && typeof body?.data?.id === "string" && body.data.id) {
      return { status: "saved" };
    }
    return { status: "unconfirmed" };
  } catch {
    return { status: "unconfirmed" };
  }
}

export async function loadPersonnelRecords<T>(path: string, signal?: AbortSignal): Promise<T[]> {
  const response = await fetch(path, { credentials: "same-origin", cache: "no-store", signal });
  if (!response.ok) throw new Error("Personnel records unavailable.");
  const body = await response.json();
  if (!Array.isArray(body?.data)) throw new Error("Personnel data unavailable.");
  return body.data;
}
