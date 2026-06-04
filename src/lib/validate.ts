import { badRequest } from "./api";

/**
 * Tiny field validators for request bodies.
 *
 * Each `req*` helper requires the field to be present and well-typed; each
 * `opt*` helper returns `undefined` when the field is absent so callers can
 * build partial-update objects by including only the keys that were sent.
 * All throw `ApiError(400)` with a clear message on a type/range violation.
 */

type StringOpts = { min?: number; max?: number };
type IntOpts = { min?: number; max?: number };

function asString(value: unknown, key: string, opts: StringOpts = {}): string {
  if (typeof value !== "string") throw badRequest(`"${key}" must be a string`);
  const trimmed = value.trim();
  const min = opts.min ?? 1;
  if (trimmed.length < min) {
    throw badRequest(
      min === 1 ? `"${key}" must not be empty` : `"${key}" must be at least ${min} characters`,
    );
  }
  if (opts.max !== undefined && trimmed.length > opts.max) {
    throw badRequest(`"${key}" must be at most ${opts.max} characters`);
  }
  return trimmed;
}

function asInt(value: unknown, key: string, opts: IntOpts = {}): number {
  if (typeof value !== "number" || !Number.isInteger(value)) {
    throw badRequest(`"${key}" must be an integer`);
  }
  if (opts.min !== undefined && value < opts.min) {
    throw badRequest(`"${key}" must be >= ${opts.min}`);
  }
  if (opts.max !== undefined && value > opts.max) {
    throw badRequest(`"${key}" must be <= ${opts.max}`);
  }
  return value;
}

export function reqString(obj: Record<string, unknown>, key: string, opts?: StringOpts): string {
  if (!(key in obj) || obj[key] === undefined || obj[key] === null) {
    throw badRequest(`"${key}" is required`);
  }
  return asString(obj[key], key, opts);
}

export function optString(
  obj: Record<string, unknown>,
  key: string,
  opts?: StringOpts,
): string | undefined {
  if (!(key in obj) || obj[key] === undefined) return undefined;
  if (obj[key] === null) throw badRequest(`"${key}" must not be null`);
  return asString(obj[key], key, opts);
}

/** Optional string that may be explicitly set to null (e.g. clearing an FK). */
export function optNullableString(
  obj: Record<string, unknown>,
  key: string,
  opts?: StringOpts,
): string | null | undefined {
  if (!(key in obj) || obj[key] === undefined) return undefined;
  if (obj[key] === null) return null;
  return asString(obj[key], key, opts);
}

export function reqInt(obj: Record<string, unknown>, key: string, opts?: IntOpts): number {
  if (!(key in obj) || obj[key] === undefined || obj[key] === null) {
    throw badRequest(`"${key}" is required`);
  }
  return asInt(obj[key], key, opts);
}

export function optInt(
  obj: Record<string, unknown>,
  key: string,
  opts?: IntOpts,
): number | undefined {
  if (!(key in obj) || obj[key] === undefined) return undefined;
  if (obj[key] === null) throw badRequest(`"${key}" must not be null`);
  return asInt(obj[key], key, opts);
}

/** Optional integer that may be explicitly set to null (e.g. clearing an override). */
export function optNullableInt(
  obj: Record<string, unknown>,
  key: string,
  opts?: IntOpts,
): number | null | undefined {
  if (!(key in obj) || obj[key] === undefined) return undefined;
  if (obj[key] === null) return null;
  return asInt(obj[key], key, opts);
}

/**
 * Optional timestamp. Accepts an ISO-8601 string or epoch milliseconds (number)
 * and returns a `Date`; returns `undefined` when the key is absent. Throws 400
 * on an unparseable value. Handy for device-supplied report times.
 */
export function optTimestamp(obj: Record<string, unknown>, key: string): Date | undefined {
  if (!(key in obj) || obj[key] === undefined) return undefined;
  const value = obj[key];
  if (value === null) throw badRequest(`"${key}" must not be null`);
  if (typeof value === "number") {
    if (!Number.isFinite(value))
      throw badRequest(`"${key}" must be a valid epoch-millis timestamp`);
    return new Date(value);
  }
  if (typeof value === "string") {
    const ms = Date.parse(value);
    if (Number.isNaN(ms)) throw badRequest(`"${key}" must be an ISO-8601 date string`);
    return new Date(ms);
  }
  throw badRequest(`"${key}" must be an ISO-8601 string or epoch-millis number`);
}

export function reqEnum<T extends string>(
  obj: Record<string, unknown>,
  key: string,
  allowed: readonly T[],
): T {
  const value = reqString(obj, key);
  if (!allowed.includes(value as T)) {
    throw badRequest(`"${key}" must be one of: ${allowed.join(", ")}`);
  }
  return value as T;
}

export function optEnum<T extends string>(
  obj: Record<string, unknown>,
  key: string,
  allowed: readonly T[],
): T | undefined {
  const value = optString(obj, key);
  if (value === undefined) return undefined;
  if (!allowed.includes(value as T)) {
    throw badRequest(`"${key}" must be one of: ${allowed.join(", ")}`);
  }
  return value as T;
}
