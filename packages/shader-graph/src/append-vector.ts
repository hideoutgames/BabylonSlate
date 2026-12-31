import type { MaterialNodeDefinition } from "./catalog";
import { componentCount, isNumericType, type MaterialNumericType, type MaterialValueType } from "./types";

export const APPEND_VECTOR_TYPE = "vector.append";

/** How many channels an Append Vector's A and B have together. */
export const appendedChannels = (a: MaterialValueType, b: MaterialValueType): number => componentCount(a) + componentCount(b);

/**
 * Append Vector's pins at what is on them: A and B each at the type wired in or their own, never widened to each
 * other's, and an output as wide as both, up to a Vector4.
 */
export function appendVectorDefinition(base: MaterialNodeDefinition, typeOf: (pinId: string) => MaterialValueType): MaterialNodeDefinition {
  const types = new Map(base.inputs.map((pin) => [pin.id, typeOf(pin.id)]));
  const width = Math.min(4, appendedChannels(types.get("a")!, types.get("b")!)) as 2 | 3 | 4;
  return {
    ...base,
    inputs: base.inputs.map((pin) => {
      const type = types.get(pin.id)!;
      // A Texture on a pin stays a mistake that validation names.
      return { ...pin, type: isNumericType(type) ? { kind: type } : pin.type };
    }),
    outputs: base.outputs.map((pin) => ({ ...pin, type: { kind: `vec${width}` as MaterialNumericType } })),
  };
}
