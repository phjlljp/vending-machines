/**
 * Browser-side API client for the operator dashboard.
 *
 * Thin typed wrappers over `fetch` that speak the API's JSON envelope:
 * success responses are `{ data }`, errors are `{ error: { message } }`.
 * Every wrapper unwraps `data` on success and throws `ApiClientError` (carrying
 * the HTTP status and server message) on failure, so callers can `try/catch`
 * and surface a real message instead of a generic failure.
 */

export class ApiClientError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "ApiClientError";
  }
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, {
    method,
    headers: body !== undefined ? { "content-type": "application/json" } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
    cache: "no-store",
  });

  type Envelope = { data?: T; error?: { message?: string } };
  let payload: Envelope | null = null;
  try {
    payload = (await res.json()) as Envelope;
  } catch {
    // Non-JSON or empty body; handled below.
  }

  if (!res.ok) {
    throw new ApiClientError(res.status, payload?.error?.message ?? `Request failed (${res.status})`);
  }
  return payload?.data as T;
}

export const apiGet = <T>(path: string) => request<T>("GET", path);
export const apiPost = <T>(path: string, body: unknown) => request<T>("POST", path, body);
export const apiPatch = <T>(path: string, body: unknown) => request<T>("PATCH", path, body);
export const apiDelete = <T>(path: string) => request<T>("DELETE", path);
