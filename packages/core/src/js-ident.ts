/**
 * A JavaScript identifier for a display name: characters outside `[A-Za-z0-9_$]`
 * become `_`, and a leading digit gets a `_` prefix. Runtime keys (custom events,
 * dispatchers, variables) derive from display names this way.
 */
export function jsIdent(name: string): string {
  const cleaned = name.replace(/[^A-Za-z0-9_$]/g, "_");
  return /^[A-Za-z_$]/.test(cleaned) ? cleaned : `_${cleaned}`;
}
