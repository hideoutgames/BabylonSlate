import {
  pin,
  type NodeDefinition,
  type PinType,
  EXEC,
  BOOL,
  FLOAT,
  INT,
  STRING,
  BOXED_WILDCARD,
  ENGINE_ANIMATION_TICK_MODE_ENUM_ID,
  enumRef,
  objectRef,
  assetRef,
  diagnostic,
  listValidationRules,
  readPinDefault,
  registerValidationRule,
  type Diagnostic,
  type LogicGraph,
  type TypeContext,
} from "@haptic/scripting";
import { outputPinType, shareIfContainerType } from "./cow-helpers";
import { subject } from "./self-pin";

/**
 * Get and Set Anim Graph Variable name the variable they use; with no Name typed or wired they read and set nothing.
 * Which Animation Graph the Target runs is known only at run time, so a typed name is checked there.
 */
function validateAnimVariableNames(graphs: readonly LogicGraph[], ctx: TypeContext): Diagnostic[] {
  const out: Diagnostic[] = [];
  for (const graph of graphs) {
    const wired = new Set(graph.edges.map((edge) => `${edge.targetNodeId}\t${edge.targetPinId}`));
    for (const node of graph.nodes) {
      const setter = node.typeId === "anim.actor.setVariable";
      if (!setter && node.typeId !== "anim.actor.getVariable") continue;
      const name = readPinDefault(node.properties, "name");
      if (wired.has(`${node.id}\tname`) || (typeof name === "string" && name.trim() !== "")) continue;
      out.push(diagnostic({
        severity: "warning",
        code: "anim.variable_name",
        message: setter
          ? "Set Anim Graph Variable has no Name, so it sets nothing. Type the name of a variable of the Animation Graph."
          : "Get Anim Graph Variable has no Name, so it reads nothing. Type the name of a variable of the Animation Graph.",
        assetGuid: ctx.assetGuid,
        graphId: graph.id,
        nodeId: node.id,
        pinId: "name",
      }));
    }
  }
  return out;
}

/** Register the Anim Graph Variable name check. */
export function registerAnimationValidationRules(): void {
  if (listValidationRules().some((rule) => rule.id === "anim.variableName")) return;
  registerValidationRule({ id: "anim.variableName", run: validateAnimVariableNames });
}

/**
 * An Anim Graph Variable node's Value: the Enum of the variable it names, which the editor stamps on it (`variableEnumGuid`)
 * where the Target's graph is known while editing, else any value.
 */
function animVariableValueType(properties: Record<string, unknown>): PinType {
  return typeof properties.variableEnumGuid === "string" && properties.variableEnumGuid ? enumRef(properties.variableEnumGuid) : BOXED_WILDCARD;
}

function factExpr(field: string, fallback: string): string {
  return `(ctx.animFacts?.${field} ?? ${fallback})`;
}

function floatFact(id: string, title: string, field: string): NodeDefinition {
  return {
    id,
    title,
    category: "animation",
    pure: true,
    pins: () => [pin("value", "value", "out", FLOAT)],
    codegen: () => ({ value: factExpr(field, "0") }),
  };
}

function boolFact(id: string, title: string, field: string): NodeDefinition {
  return {
    id,
    title,
    category: "animation",
    pure: true,
    pins: () => [pin("value", "value", "out", BOOL)],
    codegen: () => ({ value: factExpr(field, "false") }),
  };
}

function intFact(id: string, title: string, field: string): NodeDefinition {
  return {
    id,
    title,
    category: "animation",
    pure: true,
    pins: () => [pin("value", "value", "out", INT)],
    codegen: () => ({ value: factExpr(field, "0") }),
  };
}

export const animationNodes: NodeDefinition[] = [
  {
    id: "anim.event.initialize",
    title: "Event Initialize Animation",
    category: "animation",
    pure: true,
    pins: () => [pin("execOut", "then", "out", EXEC)],
    codegen: () => {
      /* entry point emitted by the compiler */
    },
  },
  {
    id: "anim.event.update",
    title: "Event Update Animation",
    category: "animation",
    pure: true,
    pins: () => [
      pin("execOut", "then", "out", EXEC),
      pin("deltaSeconds", "deltaSeconds", "out", FLOAT),
    ],
    codegen: () => ({ deltaSeconds: "ctx.deltaSeconds" }),
  },
  {
    // One per Animation Event name (`eventName`), in the Animation Object only. It runs when this graph fires the
    // event: a single event through Then, a window (`window`) through Begin and End.
    id: "anim.event.notify",
    title: "Animation Event",
    category: "animation",
    pure: true,
    pins: (properties) =>
      properties.window === true
        ? [pin("begin", "Begin", "out", EXEC), pin("end", "End", "out", EXEC)]
        : [pin("execOut", "then", "out", EXEC)],
    codegen: () => {
      /* gated entry compiled by emitInputEventEntry */
    },
  },
  {
    id: "anim.rule.enterState",
    title: "Enter State",
    category: "animation",
    pure: true,
    pins: () => [pin("value", "value", "in", BOOL, "data", true, true)],
    codegen: () => {
      /* sink compiled by compileTransitionRuleGraph */
    },
  },
  {
    id: "anim.rule.exitState",
    title: "Exit State",
    category: "animation",
    pure: true,
    pins: () => [pin("value", "value", "in", BOOL, "data", true, true)],
    codegen: () => {
      /* sink compiled by compileTransitionRuleGraph */
    },
  },
  floatFact("anim.state.elapsedSeconds", "Get Elapsed Seconds", "elapsedSeconds"),
  floatFact("anim.state.durationSeconds", "Get Duration Seconds", "durationSeconds"),
  floatFact("anim.state.normalisedTime", "Get Normalized Time", "normalisedTime"),
  floatFact(
    "anim.state.remainingSeconds",
    "Get Remaining Seconds",
    "remainingSeconds",
  ),
  floatFact("anim.state.remainingRatio", "Get Remaining Ratio", "remainingRatio"),
  boolFact("anim.state.looping", "Is Looping", "looping"),
  intFact("anim.state.loopCount", "Get Loop Count", "loopCount"),
  boolFact("anim.state.justLooped", "Just Looped", "justLooped"),
  boolFact("anim.state.justFinished", "Just Finished", "justFinished"),
  {
    // Crossing test lives in @haptic/anim-graph (`animExitTimeReached`);
    // the host binds it to this tick's facts.
    id: "anim.state.exitTimeReached",
    title: "Exit Time Reached",
    category: "animation",
    pure: true,
    pins: () => [
      pin("exitTime", "exitTime", "in", FLOAT, "data", false, 1),
      pin("value", "value", "out", BOOL),
    ],
    codegen: (ctx) => ({
      value: `(ctx.animExitTimeReached?.(${ctx.input("exitTime")}) ?? false)`,
    }),
  },
  {
    id: "anim.actor.getVariable",
    title: "Get Anim Graph Variable",
    category: "animation",
    pure: true,
    pins: (properties) => [
      subject(pin("target", "target", "in", objectRef("AnimationGraphComponent"))),
      pin("name", "name", "in", STRING),
      pin("value", "value", "out", animVariableValueType(properties)),
    ],
    codegen: (ctx) => ({
      value: shareIfContainerType(ctx, outputPinType(ctx, "value"), `ctx.getAnimGraphVariable(${ctx.input("target")}, ${ctx.input("name")})`),
    }),
  },
  {
    id: "anim.actor.setVariable",
    title: "Set Anim Graph Variable",
    category: "animation",
    pins: (properties) => [
      pin("execIn", "exec", "in", EXEC),
      pin("execOut", "then", "out", EXEC),
      subject(pin("target", "target", "in", objectRef("AnimationGraphComponent"))),
      pin("name", "name", "in", STRING),
      pin("value", "value", "in", animVariableValueType(properties)),
    ],
    codegen: (ctx) => {
      ctx.emit(
        `ctx.setAnimGraphVariable(${ctx.input("target")}, ${ctx.input("name")}, ${ctx.input("value")});`,
      );
    },
  },
  {
    id: "anim.actor.getCurrentState",
    title: "Get Current State",
    category: "animation",
    pure: true,
    pins: () => [
      subject(pin("target", "target", "in", objectRef("AnimationGraphComponent"))),
      pin("name", "name", "out", STRING),
      pin("id", "id", "out", STRING),
    ],
    codegen: (ctx) => ({
      name: `(ctx.getAnimGraphCurrentState(${ctx.input("target")})?.name ?? "")`,
      id: `(ctx.getAnimGraphCurrentState(${ctx.input("target")})?.id ?? "")`,
    }),
  },
  {
    id: "anim.actor.jumpToState",
    title: "Jump to State",
    category: "animation",
    pins: () => [
      pin("execIn", "exec", "in", EXEC),
      pin("execOut", "then", "out", EXEC),
      subject(pin("target", "target", "in", objectRef("AnimationGraphComponent"))),
      pin("state", "state", "in", STRING),
    ],
    codegen: (ctx) => {
      ctx.emit(
        `ctx.jumpAnimGraphState(${ctx.input("target")}, ${ctx.input("state")});`,
      );
    },
  },
  {
    id: "anim.actor.playSlotAnimation",
    title: "Play Slot Animation",
    category: "animation",
    // Without its Target nothing plays: On Interrupted runs in the next tick.
    latent: true, runsWithoutSubject: true,
    searchAliases: ["montage", "one shot", "play animation"],
    pins: () => [
      pin("execIn", "exec", "in", EXEC),
      // Skipped, it goes on as if it had played through.
      { ...pin("onBlendOut", "On Blend Out", "out", EXEC), runsWhenSkipped: true as const },
      { ...pin("onCompleted", "On Completed", "out", EXEC), runsWhenSkipped: true as const },
      pin("onInterrupted", "On Interrupted", "out", EXEC),
      subject(pin("target", "Target", "in", objectRef("AnimationGraphComponent"))),
      { ...pin("animation", "Animation", "in", assetRef("Animation")), whenEmpty: "plays nothing and runs On Interrupted" },
      pin("slotName", "Slot Name", "in", STRING, "data", true, "DefaultSlot"),
      pin("blendInTime", "Blend In Time", "in", FLOAT, "data", true, 0.25),
      pin("blendOutTime", "Blend Out Time", "in", FLOAT, "data", true, 0.25),
      pin("playRate", "Play Rate", "in", FLOAT, "data", true, 1),
      pin("loopCount", "Loop Count", "in", INT, "data", true, 1),
      pin("startTime", "Start Time", "in", FLOAT, "data", true, 0),
    ],
    codegen: (ctx) => {
      const handle = `__slotPlay_${ctx.node.id.replace(/[^A-Za-z0-9_$]/g, "_")}`;
      const args = ["target", "animation", "slotName", "blendInTime", "blendOutTime", "playRate", "loopCount", "startTime"]
        .map((name) => ctx.input(name)).join(", ");
      const completed = ctx.hasOutputConsumer?.("onCompleted") === true, interrupted = ctx.hasOutputConsumer?.("onInterrupted") === true;
      // The play's end: it played through, or something stopped or replaced it, or it never started.
      const end = () => {
        const through = `(yield ctx.waitSlotAnimation(${handle}, "completed"))`;
        if (!interrupted) ctx.runOutputIf?.(through, "onCompleted");
        else if (!completed) ctx.runOutputIf?.(`!${through}`, "onInterrupted");
        else ctx.runOneOutput?.(through, "onCompleted", "onInterrupted");
      };
      const both = ctx.hasOutputConsumer?.("onBlendOut") && (completed || interrupted);
      const started = both && ctx.forkOutputIf && ctx.joinOutput ? ctx.allocTemp?.() : undefined;
      if (started !== undefined) {
        // On Blend Out starts the play and waits on its own, so whatever it waits for does not hold the end back.
        const blendOut = ctx.forkOutputIf!(`(yield ctx.waitSlotAnimation(${started} = ctx.playSlotAnimation(${args}), "blendOut"))`, "onBlendOut");
        // Taken at once: the node can run again before its end.
        ctx.emit(`const ${handle} = ${started} || 0; ${started} = 0;`);
        end();
        ctx.joinOutput!(blendOut);
        return;
      }
      ctx.emit(`const ${handle} = ctx.playSlotAnimation(${args});`);
      // An output runs as the play reaches it: its blend out, then its end.
      ctx.runOutputIf?.(`(yield ctx.waitSlotAnimation(${handle}, "blendOut"))`, "onBlendOut");
      end();
    },
  },
  {
    id: "anim.actor.stopSlotAnimation",
    title: "Stop Slot Animation",
    category: "animation",
    searchAliases: ["stop montage"],
    pins: () => [
      pin("execIn", "exec", "in", EXEC),
      pin("execOut", "then", "out", EXEC),
      subject(pin("target", "Target", "in", objectRef("AnimationGraphComponent"))),
      pin("slotName", "Slot Name", "in", STRING, "data", true, "DefaultSlot"),
      pin("blendOutTime", "Blend Out Time", "in", FLOAT, "data", true, 0.25),
    ],
    codegen: (ctx) => {
      ctx.emit(`ctx.stopSlotAnimation(${ctx.input("target")}, ${ctx.input("slotName")}, ${ctx.input("blendOutTime")});`);
    },
  },
  {
    id: "anim.actor.isSlotActive",
    title: "Is Slot Active",
    category: "animation",
    pure: true,
    searchAliases: ["is playing slot animation", "montage is playing"],
    pins: () => [
      subject(pin("target", "Target", "in", objectRef("AnimationGraphComponent"))),
      pin("slotName", "Slot Name", "in", STRING, "data", true, "DefaultSlot"),
      pin("value", "value", "out", BOOL),
    ],
    codegen: (ctx) => ({
      value: `ctx.isSlotActive(${ctx.input("target")}, ${ctx.input("slotName")})`,
    }),
  },
  {
    id: "anim.actor.getTickMode",
    title: "Get Animation Tick Mode",
    category: "animation",
    pure: true,
    searchAliases: ["visibility based tick", "update when visible", "pause animation"],
    pins: () => [
      subject(pin("target", "Target", "in", objectRef("AnimationGraphComponent"))),
      pin("tickMode", "Tick Mode", "out", enumRef(ENGINE_ANIMATION_TICK_MODE_ENUM_ID)),
    ],
    codegen: (ctx) => ({
      tickMode: `ctx.getAnimGraphTickMode(${ctx.input("target")})`,
    }),
  },
  {
    id: "anim.actor.setTickMode",
    title: "Set Animation Tick Mode",
    category: "animation",
    searchAliases: ["visibility based tick", "update when visible", "pause animation", "stop animation"],
    pins: () => [
      pin("execIn", "exec", "in", EXEC),
      pin("execOut", "then", "out", EXEC),
      subject(pin("target", "Target", "in", objectRef("AnimationGraphComponent"))),
      pin("tickMode", "Tick Mode", "in", enumRef(ENGINE_ANIMATION_TICK_MODE_ENUM_ID), "data", true, "Always"),
    ],
    codegen: (ctx) => {
      ctx.emit(`ctx.setAnimGraphTickMode(${ctx.input("target")}, ${ctx.input("tickMode")});`);
    },
  },
];
