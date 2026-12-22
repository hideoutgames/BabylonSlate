import {
  CONTAINER_REFERENCE_HELPERS,
  copyExpression,
  EXEC,
  isCopiedByValue,
  pin,
  type GraphPin,
  type NodeDefinition,
  type PinType,
} from "@haptic/scripting";
import { hoistCowHelpers } from "./cow-helpers";

type Ctx = Parameters<NodeDefinition["codegen"]>[0];

/** The pin id of the variable a container node changes. */
export const MUTATOR_TARGET_PIN = "target";

/** What the variable holds: an Array or Map is changed in place, a TagContainer value is replaced. */
export type MutatedContainer = "array" | "map" | "tags";

/** An output of a container node and the value it reads when nothing was changed (no variable to change). */
export type MutatorOutput = { pin: GraphPin; unchanged: string };

export type ContainerMutatorSpec = {
  id: string;
  title: string;
  category: string;
  container: MutatedContainer;
  /** The Target input's display name: Target Array, Target Map or Target Tags. */
  targetName: string;
  targetType: PinType;
  inputs?: readonly GraphPin[];
  outputs?: readonly MutatorOutput[];
  searchAliases?: string[];
  /**
   * Statements that change `__c`, the variable's container, and set the outputs. `input(id)` names a
   * local holding that input's value, read once before the change. A TagContainer body assigns `__c`.
   */
  body: (ctx: Ctx, input: (pinId: string) => string) => string;
};

const ACQUIRE: Record<MutatedContainer, string> = {
  array: "__refArray(__ref)",
  map: "__refMap(__ref)",
  tags: "__ref.get()",
};

/**
 * An exec node that changes the Array, Map or TagContainer held by the variable wired to its Target
 * (a reference input: a variable's Get, a local variable or a Pass-By-Reference function input). The
 * variable keeps its own container; a container another variable shares is copied first, so what was
 * copied from it keeps its items (`CONTAINER_REFERENCE_HELPERS`). Nothing changes when the object
 * holding the variable is None or destroyed, and the outputs read their `unchanged` values; Play reports
 * that at the node (`ownedReference`).
 */
export function containerMutator(spec: ContainerMutatorSpec): NodeDefinition {
  const inputs = spec.inputs ?? [];
  const outputs = spec.outputs ?? [];
  return {
    id: spec.id,
    title: spec.title,
    category: spec.category,
    ...(spec.searchAliases ? { searchAliases: spec.searchAliases } : {}),
    pins: () => [
      pin("execIn", "Exec", "in", EXEC),
      pin("execOut", "Then", "out", EXEC),
      { ...pin(MUTATOR_TARGET_PIN, spec.targetName, "in", spec.targetType), reference: "required" },
      ...inputs,
      ...outputs.map((output) => output.pin),
    ],
    codegen: (ctx) => {
      hoistCowHelpers(ctx);
      ctx.hoist(CONTAINER_REFERENCE_HELPERS);
      const reference = ctx.ownedReference?.(MUTATOR_TARGET_PIN) ?? (ctx.reference ? ctx.reference(MUTATOR_TARGET_PIN) : "null");
      const name = (pinId: string) => `__in_${pinId}`;
      const reads = inputs.map((entry) => `let ${name(entry.id)} = ${ctx.input(entry.id)};`).join(" ");
      const resets = outputs.map((output) => `${ctx.output(output.pin.id)} = ${output.unchanged};`).join(" ");
      // A vector, Structure or container that goes into a container Code holds goes in as a copy (`__cowHeld`).
      const copies = inputs.flatMap((entry) => {
        const type = ctx.node.pins.find((candidate) => candidate.id === entry.id && candidate.direction === "in")?.type;
        return entry.reference || !isCopiedByValue(type) ? [] : [`${name(entry.id)} = ${copyExpression(type, name(entry.id))};`];
      }).join(" ");
      ctx.emit(
        `{ const __ref = ${reference}; ${reads} ${resets} if (__ref != null) { let __c = ${ACQUIRE[spec.container]}; ` +
        `${copies ? `if (__cowHeld(__c)) { ${copies} } ` : ""}${spec.body(ctx, name)} __ref.set(__c); } }`,
      );
    },
  };
}
