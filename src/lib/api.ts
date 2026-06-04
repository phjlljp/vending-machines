import { NextResponse } from "next/server";

/**
 * Shared HTTP plumbing for the JSON API.
 *
 * Route handlers stay thin: they validate input (throwing `ApiError` on bad
 * input), run their query, and return data. `handle()` wraps a handler so any
 * thrown `ApiError` — or a SQLite constraint violation — is turned into a
 * consistent JSON error envelope instead of an unhandled 500.
 */

/** An error with an HTTP status. Thrown by validators and handlers. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

export const badRequest = (message: string, details?: unknown) =>
  new ApiError(400, message, details);
export const notFound = (message = "Not found") => new ApiError(404, message);
export const conflict = (message: string) => new ApiError(409, message);
/** 402 — a cashless payment was declined by the provider. */
export const paymentRequired = (message: string, details?: unknown) =>
  new ApiError(402, message, details);
/** 502 — the payment provider failed (network/gateway error), not a decline. */
export const badGateway = (message: string, details?: unknown) =>
  new ApiError(502, message, details);

/** Success envelope: `{ data }`. */
export function ok<T>(data: T, status = 200): NextResponse {
  return NextResponse.json({ data }, { status });
}

export const created = <T>(data: T) => ok(data, 201);

/** Parse a JSON request body, returning `{}` for an empty body. */
export async function readJson(req: Request): Promise<Record<string, unknown>> {
  const text = await req.text();
  if (!text.trim()) return {};
  try {
    const parsed = JSON.parse(text);
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw badRequest("Request body must be a JSON object");
    }
    return parsed as Record<string, unknown>;
  } catch (e) {
    if (e instanceof ApiError) throw e;
    throw badRequest("Invalid JSON body");
  }
}

/**
 * Collect the message of an error and its `cause` chain. Drizzle's sqlite-proxy
 * wraps the driver error in a generic "Failed query" message and stashes the
 * original (which carries the actual constraint text) on `cause`.
 */
function errorMessages(e: unknown): string {
  const parts: string[] = [];
  let current: unknown = e;
  for (let depth = 0; current && depth < 5; depth++) {
    parts.push(current instanceof Error ? current.message : String(current));
    current = current instanceof Error ? current.cause : undefined;
  }
  return parts.join(" | ");
}

/** True when a thrown DB error is a SQLite UNIQUE constraint violation. */
function isUniqueViolation(e: unknown): boolean {
  return /UNIQUE constraint failed/i.test(errorMessages(e));
}

/** True when a thrown DB error is a SQLite FOREIGN KEY constraint violation. */
function isForeignKeyViolation(e: unknown): boolean {
  return /FOREIGN KEY constraint failed/i.test(errorMessages(e));
}

/**
 * Wrap a route handler so thrown errors become JSON responses.
 * Usage: `export const POST = handle(async (req) => { ... })`.
 */
export function handle<Args extends unknown[]>(
  fn: (req: Request, ...args: Args) => Promise<NextResponse>,
): (req: Request, ...args: Args) => Promise<NextResponse> {
  return async (req, ...args) => {
    try {
      return await fn(req, ...args);
    } catch (e) {
      if (e instanceof ApiError) {
        return NextResponse.json(
          { error: { message: e.message, details: e.details } },
          { status: e.status },
        );
      }
      if (isUniqueViolation(e)) {
        return NextResponse.json(
          { error: { message: "A record with that unique value already exists" } },
          { status: 409 },
        );
      }
      if (isForeignKeyViolation(e)) {
        return NextResponse.json(
          { error: { message: "References a record that does not exist" } },
          { status: 400 },
        );
      }
      console.error("Unhandled API error:", e);
      return NextResponse.json({ error: { message: "Internal server error" } }, { status: 500 });
    }
  };
}
