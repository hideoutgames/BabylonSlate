import { classHeaderMeta, normalizeEmbeddedScript } from "@haptic/core";
import { withFunctionFacts, type ClassHeaderContext } from "../services/class-function-facts";
import { withPlacedCustomEventMembers } from "../services/graph-class-symbols";

/**
 * A Scene's or Scene Layer's header key for its script's members, in the shape
 * `classHeaderMeta` gives a Class header's payload, so `classGraphFromHeaderPayload`
 * reads both. A header saved without it gives no members.
 */
export const EMBEDDED_SCRIPT_HEADER_META = "script";

/** Header meta for a Scene or Scene Layer document's script, or undefined when it has none. `context`: with which of its functions wait. */
export function embeddedScriptHeaderMeta(content: unknown, context?: ClassHeaderContext): Record<string, unknown> | undefined {
  const script = normalizeEmbeddedScript((content as { script?: unknown } | null | undefined)?.script);
  if (!script) return undefined;
  const declared = withPlacedCustomEventMembers(script);
  return { ...classHeaderMeta(context ? withFunctionFacts(declared, context) : declared) };
}
