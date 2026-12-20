/**
 * Structured control-flow metadata for graph nodes.
 * Compiler prefers these discriminators over scattered typeId checks for new
 * flow nodes. Branch / Sequence / Enum Switch keep their existing emission
 * paths for source stability.
 *
 * Owns Switch on Int / String and loop / stateful kinds (forLoop, Do Once,
 * Gate, …). Compiler emits loops and stateful flow from these discriminators
 * while preserving Branch / Sequence / Enum Switch source behavior.
 */

export type StructuredFlowKind =
  | "forLoop"
  | "forEach"
  | "forEachMap"
  | "whileLoop"
  | "break"
  | "doOnce"
  | "doN"
  | "flipFlop"
  | "gate"
  | "switchOnInt"
  | "switchOnTag"
  | "switchOnString";

export type StructuredFlowMeta =
  | { kind: "switchOnTag" }
  | {
      kind: "forLoop";
      firstIndexPin: string;
      lastIndexPin: string;
      loopBodyPin: string;
      completedPin: string;
      indexPin: string;
    }
  | ({
      kind: "forEach";
      loopBodyPin: string;
      completedPin: string;
      elementPin: string;
      indexPin: string;
    } & (
      | { arrayPin: string; items?: undefined }
      /** Walks a fixed list the node's properties give (For Each Enum's members) instead of an array input. */
      | { arrayPin?: undefined; items: (properties: Record<string, unknown>) => readonly unknown[] }
    ))
  | {
      kind: "forEachMap";
      mapPin: string;
      loopBodyPin: string;
      completedPin: string;
      keyPin: string;
      valuePin: string;
      indexPin: string;
    }
  | {
      kind: "whileLoop";
      conditionPin: string;
      loopBodyPin: string;
      completedPin: string;
    }
  | { kind: "break" }
  | {
      kind: "doOnce";
      resetPin: string;
      thenPin: string;
    }
  | {
      kind: "doN";
      nPin: string;
      resetPin: string;
      thenPin: string;
      counterPin: string;
    }
  | {
      kind: "flipFlop";
      aPin: string;
      bPin: string;
      isAPin: string;
    }
  | {
      kind: "gate";
      openPin: string;
      closePin: string;
      togglePin: string;
      exitPin: string;
      startClosed?: boolean;
    }
  | {
      kind: "switchOnInt" | "switchOnString";
      valuePin: string;
      defaultPin: string;
    };

export function isFlowSwitchMeta(
  meta: StructuredFlowMeta,
): meta is Extract<
  StructuredFlowMeta,
  { kind: "switchOnInt" | "switchOnString" }
> {
  return meta.kind === "switchOnInt" || meta.kind === "switchOnString";
}

export type LoopStructuredFlowMeta = Extract<
  StructuredFlowMeta,
  { kind: "forLoop" | "forEach" | "forEachMap" }
>;

/** The counted and collection loops; While Loop has its own condition-driven shape. */
export function isLoopMeta(
  meta: StructuredFlowMeta,
): meta is LoopStructuredFlowMeta {
  return (
    meta.kind === "forLoop" ||
    meta.kind === "forEach" ||
    meta.kind === "forEachMap"
  );
}

/** Loops a Break in their body can leave: every loop kind. */
export function isLoopKind(kind: StructuredFlowKind | undefined): boolean {
  return (
    kind === "forLoop" ||
    kind === "forEach" ||
    kind === "forEachMap" ||
    kind === "whileLoop"
  );
}
