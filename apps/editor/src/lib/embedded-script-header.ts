import { classHeaderMeta, normalizeEmbeddedScript } from "@haptic/core";
import { withPlacedCustomEventMembers } from "../services/graph-class-symbols";

/**
 * A Scene Layer header's key for its SceneLayerScript's members, in the shape
 * `classHeaderMeta` gives a Class header's payload, so `classGraphFromHeaderPayload`
 * reads both. A header saved without it gives no members.
 */
export const EMBEDDED_SCRIPT_HEADER_META = "script";

/** Header meta for a Scene Layer document's script, or undefined when it has none. */
export function embeddedScriptHeaderMeta(content: unknown): Record<string, unknown> | undefined {
  const script = normalizeEmbeddedScript((content as { script?: unknown } | null | undefined)?.script);
  return script ? { ...classHeaderMeta(withPlacedCustomEventMembers(script)) } : undefined;
}
