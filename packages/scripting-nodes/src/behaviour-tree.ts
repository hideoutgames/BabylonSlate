import {
  pin,
  type NodeDefinition,
  EXEC,
  BOOL,
  STRING,
  BOXED_WILDCARD,
  RESOLVING_WILDCARD,
  diagnostic,
  listValidationRules,
  objectRef,
  readPinDefault,
  registerValidationRule,
  type Diagnostic,
  type LogicGraph,
  type TypeContext,
} from "@haptic/scripting";
import { outputPinType, shareIfContainerType } from "./cow-helpers";
import { subject } from "./self-pin";

/**
 * Get and Set Blackboard Value name the key they use; with no Key typed or wired they read and set nothing.
 * Which tree the Target runs is known only at run time, so a typed key is checked there.
 */
function validateBlackboardValueKeys(graphs: readonly LogicGraph[], ctx: TypeContext): Diagnostic[] {
  const out: Diagnostic[] = [];
  for (const graph of graphs) {
    const wired = new Set(graph.edges.map((edge) => `${edge.targetNodeId}\t${edge.targetPinId}`));
    for (const node of graph.nodes) {
      const setter = node.typeId === "bt.component.setBlackboardValue";
      if (!setter && node.typeId !== "bt.component.getBlackboardValue") continue;
      const key = readPinDefault(node.properties, "key");
      if (wired.has(`${node.id}\tkey`) || (typeof key === "string" && key.trim() !== "")) continue;
      out.push(diagnostic({
        severity: "warning",
        code: "bt.blackboard_value_key",
        message: setter
          ? "Set Blackboard Value has no Key, so it sets nothing. Type the name of a key of the tree's Blackboard."
          : "Get Blackboard Value has no Key, so it reads nothing. Type the name of a key of the tree's Blackboard.",
        assetGuid: ctx.assetGuid,
        graphId: graph.id,
        nodeId: node.id,
        pinId: "key",
      }));
    }
  }
  return out;
}

/** Register the Get and Set Blackboard Value key check. */
export function registerBehaviourTreeValidationRules(): void {
  if (listValidationRules().some((rule) => rule.id === "bt.blackboardValueKey")) return;
  registerValidationRule({ id: "bt.blackboardValueKey", run: validateBlackboardValueKeys });
}

/** Behaviour-tree task / decorator / service event entries, Finish Execute, Return Condition, and blackboard. */
export const behaviourTreeNodes: NodeDefinition[] = [
  {
    id: "bt.event.activate",
    title: "Event On Activate",
    category: "behaviour-tree",
    pure: true,
    pins: () => [pin("execOut", "then", "out", EXEC)],
    codegen: () => {
      /* entry point emitted by the compiler */
    },
  },
  {
    id: "bt.event.tick",
    title: "Event On Tick",
    category: "behaviour-tree",
    pure: true,
    pins: () => [pin("execOut", "then", "out", EXEC)],
    codegen: () => {
      /* entry point emitted by the compiler */
    },
  },
  {
    id: "bt.event.abort",
    title: "Event On Abort",
    category: "behaviour-tree",
    pure: true,
    pins: () => [pin("execOut", "then", "out", EXEC)],
    codegen: () => {
      /* entry point emitted by the compiler */
    },
  },
  {
    id: "bt.event.evaluate",
    title: "Event On Evaluate",
    category: "behaviour-tree",
    pure: true,
    pins: () => [pin("execOut", "then", "out", EXEC)],
    codegen: () => {
      /* entry point emitted by the compiler; return via bt.returnCondition */
    },
  },
  {
    id: "bt.finish",
    title: "Finish Execute",
    category: "behaviour-tree",
    pins: () => [
      pin("execIn", "exec", "in", EXEC),
      pin("execOut", "then", "out", EXEC),
      pin("success", "success", "in", BOOL, "data", true),
    ],
    codegen: (ctx) => {
      ctx.emit(
        `ctx.btFinish(${ctx.input("success")} ? "success" : "failure");`,
      );
    },
  },
  {
    id: "bt.returnCondition",
    title: "Return Condition",
    category: "behaviour-tree",
    pins: () => [
      pin("execIn", "exec", "in", EXEC),
      pin("execOut", "then", "out", EXEC),
      pin("condition", "condition", "in", BOOL, "data", true),
    ],
    codegen: (ctx) => {
      ctx.emit(`ctx.btEvaluate(${ctx.input("condition")});`);
    },
  },
  {
    id: "bt.blackboard.get",
    title: "Get Blackboard",
    category: "behaviour-tree",
    pure: true,
    pins: () => [
      pin("key", "key", "in", STRING),
      pin("out", "out", "out", BOXED_WILDCARD),
    ],
    codegen: (ctx) => ({
      out: shareIfContainerType(ctx, outputPinType(ctx, "out"), `ctx.getBlackboard(${ctx.input("key")})`),
    }),
  },
  {
    id: "bt.blackboard.set",
    title: "Set Blackboard",
    category: "behaviour-tree",
    pins: () => [
      pin("execIn", "exec", "in", EXEC),
      pin("execOut", "then", "out", EXEC),
      pin("key", "key", "in", STRING),
      pin("value", "value", "in", BOXED_WILDCARD),
    ],
    codegen: (ctx) => {
      ctx.emit(
        `ctx.setBlackboard(${ctx.input("key")}, ${ctx.input("value")});`,
      );
    },
  },
  // A Behaviour Tree component's Blackboard, from any graph that holds the component (Actor Class, Scene).
  {
    id: "bt.component.getBlackboardValue",
    title: "Get Blackboard Value",
    category: "behaviour-tree",
    pure: true,
    pins: () => [
      subject(pin("target", "Target", "in", objectRef("BehaviourTreeComponent"))),
      pin("key", "Key", "in", STRING),
      // Typed by the pin it feeds, as the Blackboard's key types are known only when the tree runs.
      pin("value", "Value", "out", RESOLVING_WILDCARD),
      pin("found", "Found", "out", BOOL),
    ],
    codegen: (ctx) => ({
      value: shareIfContainerType(ctx, outputPinType(ctx, "value"),
        `ctx.getBlackboardValue(${ctx.input("target")}, ${ctx.input("key")})`),
      found: `ctx.hasBlackboardKey(${ctx.input("target")}, ${ctx.input("key")})`,
    }),
  },
  {
    id: "bt.component.setBlackboardValue",
    title: "Set Blackboard Value",
    category: "behaviour-tree",
    pins: () => [
      pin("execIn", "exec", "in", EXEC),
      pin("execOut", "then", "out", EXEC),
      subject(pin("target", "Target", "in", objectRef("BehaviourTreeComponent"))),
      pin("key", "Key", "in", STRING),
      pin("value", "Value", "in", BOXED_WILDCARD),
    ],
    codegen: (ctx) => {
      ctx.emit(`ctx.setBlackboardValue(${ctx.input("target")}, ${ctx.input("key")}, ${ctx.input("value")});`);
    },
  },
];
