type SubmissionResult =
  | { status: "saved"; data: { id: string } & Record<string, unknown> }
  | { status: "rejected"; message: string }
  | { status: "unconfirmed" };

export async function submitWorkspaceChange(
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
      return { status: "saved", data: body.data };
    }
    return { status: "unconfirmed" };
  } catch {
    return { status: "unconfirmed" };
  }
}

export async function loadWorkspaceRecords<T>(path: string, signal?: AbortSignal): Promise<T[]> {
  const response = await fetch(path, { credentials: "same-origin", cache: "no-store", signal });
  if (!response.ok) throw new Error("Workspace records unavailable.");
  const body = await response.json();
  if (!Array.isArray(body?.data)) throw new Error("Workspace data unavailable.");
  return body.data;
}
