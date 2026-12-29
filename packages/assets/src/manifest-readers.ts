/** Readers of an untrusted extension manifest: each returns the value it expects or throws what is wrong with it. */

/** The value as an object; `what` names it in the error. */
export function record(value: unknown, what: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(`${what} must be an object.`);
  return value as Record<string, unknown>;
}

/** The value as trimmed text, which must not be blank. */
export function text(value: unknown, what: string): string {
  if (typeof value !== "string" || !value.trim()) throw new Error(`${what} is required.`);
  return value.trim();
}

/** The value as trimmed text, or nothing for a blank or missing one. */
export function optionalText(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

/** The value as a list, empty when it is missing. */
export function list(value: unknown, what: string): unknown[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw new Error(`${what} must be a list.`);
  return value;
}
