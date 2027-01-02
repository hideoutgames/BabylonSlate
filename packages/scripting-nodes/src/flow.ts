import {
  REACHED_OUTPUT_KEY,
  jsIdent,
  pin,
  type NodeDefinition,
  type GraphPin,
  type PinType,
  EXEC,
  BOOL,
  FLOAT,
  INT,
  STRING,
  VEC3,
  objectRef,
  structRef,
  enumRef,
  flowSwitchCasePinId,
  intSwitchCasesOf,
  stringSwitchCasesOf,
  arrayOf,
  mapOf,
  RESOLVING_WILDCARD,
  REROUTE_NODE_TYPE,
  ENGINE_HIT_RESULT_STRUCT_ID,
  ENGINE_PARTICLES_FINISHED_REASON_ENUM_ID,
  pinTypeForVariable,
  byReferenceArgumentValue,
  readPinDefaultForPin,
  isByReferenceFunctionInput,
  type VariableTypeSpec,
  EVENT_BY_TYPE_ID,
  TICK_EVENTS,
} from "@haptic/scripting";
import {
  CALL_PIN_IDS,
  EXEC_PIN_IDS,
  dataMemberPins,
  memberArgPinId,
  memberPinRows,
  memberRowPinId,
  memberTargetPin,
  objectLiteralKey,
} from "./member-pins";
import {
  OUTPUT_DELEGATE_PIN_ID,
  eventDelegateExpression,
  signatureDelegateType,
  signatureParameterNames,
} from "./dispatchers";
import { shareIfContainerType } from "./cow-helpers";
import { missingValue } from "./type-default";

/**
 * Fixed pins of Event Custom: its exec pins plus the title-bar Output Delegate.
 * An output named like one of them takes the `__arg` suffix.
 */
const CUSTOM_EVENT_PIN_IDS: ReadonlySet<string> = new Set([
  ...EXEC_PIN_IDS,
  OUTPUT_DELEGATE_PIN_ID,
]);

/**
 * On Command Run's only fixed pin. A parameter named `execIn` keeps that id,
 * as it always has, so stored edges from it still resolve.
 */
const COMMAND_RUN_PIN_IDS: ReadonlySet<string> = new Set(["execOut"]);
const MAP_K: PinType = { kind: "resolvingWildcard", group: "K" };
const MAP_V: PinType = { kind: "resolvingWildcard", group: "V" };
/**
 * Catalog event entry nodes by id, for Call Parent's pins. This module's own are added below;
 * the catalog index adds the events other modules define (Scalability Changed, On Game Loaded).
 */
export const catalogEventDefinitions = new Map<string, NodeDefinition>();

/**
 * Runtime event of the catalog event a Call Parent node targets, if any. Input events have no
 * Call Parent: every class in a lineage runs its own.
 */
function catalogEventExport(
  properties: Record<string, unknown>,
): string | undefined {
  const eventType =
    typeof properties.eventType === "string" ? properties.eventType : "";
  if (!Object.hasOwn(EVENT_BY_TYPE_ID, eventType) || eventType.startsWith("input.")) return undefined;
  return EVENT_BY_TYPE_ID[eventType];
}

type EventArgPin = { id: string; name: string; type: PinType };

type CallParentArg = {
  /** Key in the args object the parent event reads. */
  key: string;
  name: string;
  type: PinType;
  inId: string;
  outId: string;
};

/**
 * Call Parent data pins: a catalog event's own outputs (keyed by pin id, as
 * its entry reads `ctx.args[<id>]`), or the custom event's signature rows.
 */
function callParentArgs(properties: Record<string, unknown>): CallParentArg[] {
  if (catalogEventExport(properties)) {
    const def = catalogEventDefinitions.get(String(properties.eventType));
    return (def?.pins({}) ?? [])
      .filter((entry) => entry.kind === "data" && entry.direction === "out")
      .map((entry) => ({
        key: entry.id,
        name: entry.name,
        type: entry.type,
        inId: entry.id,
        outId: `${entry.id}__out`,
      }));
  }
  return memberPinRows(properties).flatMap((row) => {
    if (!row || typeof row.name !== "string" || row.name.length === 0) {
      return [];
    }
    if (row.typeId === "exec") return [];
    const inId = memberRowPinId(row, EXEC_PIN_IDS);
    return [{
      key: row.name,
      name: row.name,
      // The whole row: a Delegate keeps its signature and an Array stays an Array.
      type: pinTypeForVariable(row),
      inId,
      outId: `${inId}__out`,
    }];
  });
}

/** Catalog event entry whose data outputs read `ctx.args[<pin id>]`. */
function argsEvent(
  id: string,
  title: string,
  args: readonly EventArgPin[],
): NodeDefinition {
  return {
    id,
    title,
    category: "flow",
    pure: true,
    pins: () => [
      pin("execOut", "then", "out", EXEC),
      ...args.map((arg) => pin(arg.id, arg.name, "out", arg.type)),
    ],
    codegen: () =>
      Object.fromEntries(args.map((arg) => [arg.id, `(ctx.args.${arg.id})`])),
  };
}

const STREAMED_SCENE_ARGS: readonly EventArgPin[] = [
  {
    id: "streamingActor",
    name: "Streaming Actor",
    type: objectRef("SceneStreamingActor"),
  },
  { id: "scene", name: "Scene", type: objectRef("Scene") },
];
const SCENE_LAYER_ARGS: readonly EventArgPin[] = [
  { id: "sceneLayer", name: "Scene Layer", type: objectRef("SceneLayer") },
];
const SCENE_ACTOR_ARGS: readonly EventArgPin[] = [
  { id: "actor", name: "Actor", type: objectRef("Actor") },
];

const PORTAL_EXIT_ARGS: readonly EventArgPin[] = [
  { id: "exitPortal", name: "Exit Portal", type: objectRef("PortalComponent") },
  { id: "yawChange", name: "Yaw Change", type: FLOAT },
];

/** Scene Subsystem events beyond On Init / Tick / On End. */
const sceneSubsystemEventNodes: NodeDefinition[] = [
  argsEvent("flow.event.sceneLoaded", "Event On Scene Loaded", [
    { id: "sceneName", name: "Scene Name", type: STRING },
  ]),
  argsEvent(
    "flow.event.streamedSceneLoaded",
    "Event On Streamed Scene Loaded",
    STREAMED_SCENE_ARGS,
  ),
  argsEvent(
    "flow.event.streamedSceneUnloaded",
    "Event On Streamed Scene Unloaded",
    STREAMED_SCENE_ARGS,
  ),
  argsEvent(
    "flow.event.sceneLayerAdded",
    "Event On Scene Layer Added",
    SCENE_LAYER_ARGS,
  ),
  argsEvent(
    "flow.event.sceneLayerRemoved",
    "Event On Scene Layer Removed",
    SCENE_LAYER_ARGS,
  ),
  argsEvent(
    "flow.event.sceneActorSpawned",
    "Event On Scene Actor Spawned",
    SCENE_ACTOR_ARGS,
  ),
  argsEvent(
    "flow.event.sceneActorDestroyed",
    "Event On Scene Actor Destroyed",
    SCENE_ACTOR_ARGS,
  ),
];

export const flowNodes: NodeDefinition[] = [
  ...([
    ["movementStarted", "Movement Started"],
    ["movementStopped", "Movement Stopped"],
    ["movementJumped", "Movement Jumped"],
    ["movementLeftGround", "Movement Left Ground"],
    ["movementLanded", "Movement Landed"],
  ] as const).map(([id, label]) => argsEvent(`flow.event.${id}`, `Event On ${label}`, [
    { id: "velocity", name: "Velocity", type: VEC3 },
    { id: "speed", name: "Speed", type: FLOAT },
  ])),
  argsEvent("flow.event.portalActorTraveled", "Event On Actor Traveled", [
    { id: "actor", name: "Actor", type: objectRef("Actor") },
    ...PORTAL_EXIT_ARGS,
  ]),
  {
    id: "flow.event.navigationGenerationFinished", title: "Event On Navigation Generation Finished", category: "flow", pure: true,
    pins: () => [pin("execOut", "then", "out", EXEC)],
    codegen: () => {},
  },
  argsEvent("flow.event.portalTraveled", "Event On Portal Traveled", [
    { id: "portal", name: "Portal", type: objectRef("PortalComponent") },
    ...PORTAL_EXIT_ARGS,
  ]),
  ...([ ["focusEnter", "Focus Enter"], ["focusLeave", "Focus Leave"], ["focusActivate", "Focus Activate"] ] as const).map(([id, label]): NodeDefinition => ({
    id: `flow.event.${id}`, title: `Event On ${label}`, category: "flow", pure: true,
    pins: () => [pin("execOut", "then", "out", EXEC)],
    codegen: () => {},
  })),
  {
    id: "flow.event.beginPlay",
    title: "Event Begin Play",
    category: "flow",
    pure: true,
    pins: () => [pin("execOut", "then", "out", EXEC)],
    codegen: () => {
      /* entry point emitted by the compiler */
    },
  },
  {
    id: "flow.event.tick",
    title: "Event Tick",
    category: "flow",
    pure: true,
    pins: () => [
      pin("execOut", "then", "out", EXEC),
      pin("deltaSeconds", "deltaSeconds", "out", FLOAT),
    ],
    codegen: () => ({ deltaSeconds: "ctx.deltaSeconds" }),
  },
  {
    // Opt-in: runs before each fixed physics step, its Delta Seconds the step length.
    id: "flow.event.physicsTick",
    title: "Event Physics Tick",
    category: "flow",
    pure: true,
    searchAliases: ["fixed update", "fixed tick", "physics step", "substep"],
    pins: () => [
      pin("execOut", "then", "out", EXEC),
      pin("deltaSeconds", "deltaSeconds", "out", FLOAT),
    ],
    codegen: () => ({ deltaSeconds: "ctx.deltaSeconds" }),
  },
  {
    // After a streamed Scene with Persistent State has its kept state back.
    id: "flow.event.stateRestored",
    title: "Event On State Restored",
    category: "flow",
    pure: true,
    searchAliases: ["persistent state", "streamed scene", "restore", "reload"],
    pins: () => [pin("execOut", "then", "out", EXEC)],
    codegen: () => {
      /* entry point emitted by the compiler */
    },
  },
  {
    id: "flow.event.init",
    title: "Event On Init",
    category: "flow",
    pure: true,
    pins: () => [pin("execOut", "then", "out", EXEC)],
    codegen: () => {
      /* entry point emitted by the compiler */
    },
  },
  {
    id: "flow.event.end",
    title: "Event On End",
    category: "flow",
    pure: true,
    pins: () => [pin("execOut", "then", "out", EXEC)],
    codegen: () => {
      /* entry point emitted by the compiler */
    },
  },
  {
    id: "flow.event.firstSceneLoaded",
    title: "Event On First Scene Loaded",
    category: "flow",
    pure: true,
    pins: () => [
      pin("execOut", "then", "out", EXEC),
      pin("sceneName", "Scene Name", "out", STRING),
    ],
    codegen: () => ({ sceneName: "(ctx.args.sceneName)" }),
  },
  {
    id: "flow.event.sceneStartLoading",
    title: "Event On Scene Start Loading",
    category: "flow",
    pure: true,
    pins: () => [
      pin("execOut", "then", "out", EXEC),
      pin("sceneName", "Scene Name", "out", STRING),
    ],
    codegen: () => ({ sceneName: "(ctx.args.sceneName)" }),
  },
  {
    id: "flow.event.sceneFinishLoading",
    title: "Event On Scene Finish Loading",
    category: "flow",
    pure: true,
    pins: () => [
      pin("execOut", "then", "out", EXEC),
      pin("sceneName", "Scene Name", "out", STRING),
    ],
    codegen: () => ({ sceneName: "(ctx.args.sceneName)" }),
  },
  {
    id: "flow.event.sceneExit",
    title: "Event On Scene Exit",
    category: "flow",
    pure: true,
    pins: () => [
      pin("execOut", "then", "out", EXEC),
      pin("sceneName", "Scene Name", "out", STRING),
    ],
    codegen: () => ({ sceneName: "(ctx.args.sceneName)" }),
  },
  ...sceneSubsystemEventNodes,
  {
    id: "flow.event.destroyed",
    title: "Event On Actor Destroyed",
    category: "flow",
    pure: true,
    pins: () => [pin("execOut", "then", "out", EXEC)],
    codegen: () => {
      /* entry point emitted by the compiler */
    },
  },
  {
    id: "flow.event.hit",
    title: "Event On Hit",
    category: "flow",
    pure: true,
    pins: () => [
      pin("execOut", "then", "out", EXEC),
      pin("hitResult", "Hit Result", "out", structRef(ENGINE_HIT_RESULT_STRUCT_ID)),
      pin("otherActor", "Other Actor", "out", objectRef("Actor")),
      pin("location", "Location", "out", VEC3),
      pin("normal", "Normal", "out", VEC3),
    ],
    codegen: () => ({
      hitResult: "(ctx.args.hitResult)",
      otherActor: "(ctx.args.otherActor)",
      location: "(ctx.args.location)",
      normal: "(ctx.args.normal)",
    }),
  },
  {
    id: "flow.event.beginOverlap",
    title: "Event On Begin Overlap",
    category: "flow",
    pure: true,
    pins: () => [
      pin("execOut", "then", "out", EXEC),
      pin("instigator", "Instigator", "out", objectRef("Actor")),
    ],
    codegen: () => ({ instigator: "(ctx.args.instigator)" }),
  },
  {
    id: "flow.event.endOverlap",
    title: "Event On End Overlap",
    category: "flow",
    pure: true,
    pins: () => [
      pin("execOut", "then", "out", EXEC),
      pin("instigator", "Instigator", "out", objectRef("Actor")),
    ],
    codegen: () => ({ instigator: "(ctx.args.instigator)" }),
  },
  {
    id: "flow.event.onMouseEnter",
    title: "Event On Mouse Enter",
    category: "flow",
    pure: true,
    pins: () => [pin("execOut", "then", "out", EXEC)],
    codegen: () => {
      /* entry point emitted by the compiler */
    },
  },
  {
    id: "flow.event.onMouseLeave",
    title: "Event On Mouse Leave",
    category: "flow",
    pure: true,
    pins: () => [pin("execOut", "then", "out", EXEC)],
    codegen: () => {
      /* entry point emitted by the compiler */
    },
  },
  {
    id: "flow.event.onClick",
    title: "Event On Click",
    category: "flow",
    pure: true,
    pins: () => [pin("execOut", "then", "out", EXEC)],
    codegen: () => {
      /* entry point emitted by the compiler */
    },
  },
  {
    id: "flow.event.onPressStart",
    title: "Event On Press Start",
    category: "flow",
    pure: true,
    pins: () => [pin("execOut", "then", "out", EXEC)],
    codegen: () => {
      /* entry point emitted by the compiler */
    },
  },
  {
    id: "flow.event.onPressEnd",
    title: "Event On Press End",
    category: "flow",
    pure: true,
    pins: () => [pin("execOut", "then", "out", EXEC)],
    codegen: () => {
      /* entry point emitted by the compiler */
    },
  },
  argsEvent("flow.event.uiValueChanged", "Event On Value Changed", [{ id: "value", name: "Value", type: FLOAT }]),
  argsEvent("flow.event.uiRangeChanged", "Event On Range Changed", [
    { id: "lowerValue", name: "Lower Value", type: FLOAT }, { id: "upperValue", name: "Upper Value", type: FLOAT },
  ]),
  argsEvent("flow.event.uiCheckedChanged", "Event On Checked Changed", [{ id: "checked", name: "Checked", type: BOOL }]),
  argsEvent("flow.event.uiTextChanged", "Event On UI Text Changed", [{ id: "text", name: "Text", type: STRING }]),
  argsEvent("flow.event.uiTextSubmitted", "Event On Text Submitted", [{ id: "text", name: "Text", type: STRING }]),
  argsEvent("flow.event.uiSelectionChanged", "Event On Selection Changed", [
    { id: "index", name: "Index", type: INT }, { id: "value", name: "Value", type: STRING },
  ]),
  ...["Switching", "Switched"].map((suffix) => argsEvent(`flow.event.sceneLayerActor${suffix}`, `Event On Scene Layer Actor ${suffix}`, [
    { id: "previousActor", name: "Previous Actor", type: objectRef("SceneLayerActor") },
    { id: "currentActor", name: "Current Actor", type: objectRef("SceneLayerActor") },
    { id: "previousIndex", name: "Previous Index", type: INT },
    { id: "index", name: "Index", type: INT },
  ])),
  ...[["To", "to"], ["From", "From"]].map(([suffix, word]) => argsEvent(`flow.event.sceneLayerActorSwitched${suffix}`, `Event On Scene Layer Actor Switched ${word}`, [
    { id: "switcher", name: "Switcher", type: objectRef("SceneLayerActorSwitcher") },
    { id: "index", name: "Index", type: INT },
  ])),
  argsEvent("flow.event.richTextLetterAppear", "Event On Letter Appear", [
    { id: "letter", name: "Letter", type: objectRef("RichText2DLetter") },
    { id: "alpha", name: "Alpha", type: FLOAT },
  ]),
  argsEvent("flow.event.richTextUpdateLetters", "Event On Update Letters", [
    { id: "letters", name: "Letters", type: arrayOf(objectRef("RichText2DLetter")) },
    { id: "deltaSeconds", name: "Delta Seconds", type: FLOAT },
    { id: "strength", name: "Strength", type: FLOAT },
  ]),
  argsEvent("flow.event.richTextLetterShown", "Event On Letter Shown", [
    { id: "index", name: "Index", type: INT },
    { id: "character", name: "Character", type: STRING },
  ]),
  ...([
    ["flow.event.richTextAppearFinished", "Event On Appear Finished"],
    ["flow.event.richTextDisappearFinished", "Event On Disappear Finished"],
  ] as const).map(([id, title]): NodeDefinition => ({
    id,
    title,
    category: "flow",
    pure: true,
    pins: () => [pin("execOut", "then", "out", EXEC)],
    codegen: () => {
      /* entry point emitted by the compiler */
    },
  })),
  {
    id: "flow.event.textChanged",
    title: "Event On Text Changed",
    category: "flow",
    pure: true,
    pins: () => [
      pin("execOut", "then", "out", EXEC),
      pin("text", "Text", "out", STRING),
    ],
    codegen: () => ({ text: "(ctx.args.text)" }),
  },
  {
    id: "flow.event.audioFinished",
    title: "Event On Audio Finished",
    category: "flow",
    pure: true,
    pins: () => [pin("execOut", "then", "out", EXEC)],
    codegen: () => {
      /* entry point emitted by the compiler */
    },
  },
  {
    id: "flow.event.particlesFinished",
    title: "Event On Particles Finished",
    category: "flow",
    pure: true,
    pins: () => [
      pin("execOut", "then", "out", EXEC),
      pin("reason", "Reason", "out", enumRef(ENGINE_PARTICLES_FINISHED_REASON_ENUM_ID)),
    ],
    codegen: () => ({ reason: "(ctx.args.reason)" }),
  },
  {
    id: "flow.event.commandRun",
    title: "Event On Command Run",
    category: "flow",
    pure: true,
    pins: (properties) => {
      const params = Array.isArray(properties.parameters)
        ? (properties.parameters as Array<{ name: string; type?: string }>)
        : [];
      return [
        pin("execOut", "then", "out", EXEC),
        ...params.map((param) =>
          pin(memberArgPinId(param.name, COMMAND_RUN_PIN_IDS), param.name, "out", pinTypeForCommandParam(param.type)),
        ),
      ];
    },
    codegen: (ctx) => {
      const params = Array.isArray(ctx.node.properties.parameters)
        ? (ctx.node.properties.parameters as Array<{ name: string }>)
        : [];
      const out: Record<string, string> = {};
      for (const param of params) {
        out[memberArgPinId(param.name, COMMAND_RUN_PIN_IDS)] = `(ctx.commandArgs[${JSON.stringify(param.name)}])`;
      }
      if (Object.keys(out).length === 0) return;
      return out;
    },
  },
  {
    id: "flow.event.custom",
    title: "Event Custom",
    category: "flow",
    pure: true,
    pins: (properties) => [
      pin("execOut", "then", "out", EXEC),
      // A delegate running this event on the object that owns it, drawn in
      // the title bar like Unreal's: connect it to Bind Event and similar.
      {
        ...pin(OUTPUT_DELEGATE_PIN_ID, "Output Delegate", "out", signatureDelegateType(properties)),
        placement: "header",
      },
      ...dataMemberPins(properties, "out", CUSTOM_EVENT_PIN_IDS),
    ],
    codegen: (ctx) => {
      const out: Record<string, string> = {};
      for (const pinDef of ctx.node.pins) {
        if (pinDef.kind === "exec" || pinDef.direction !== "out") continue;
        if (pinDef.id === OUTPUT_DELEGATE_PIN_ID) continue;
        out[pinDef.id] = `(ctx.commandArgs[${JSON.stringify(pinDef.name)}])`;
      }
      const name = typeof ctx.node.properties.name === "string" ? ctx.node.properties.name : "";
      if (name && ctx.node.pins.some((pinDef) => pinDef.id === OUTPUT_DELEGATE_PIN_ID)) {
        out[OUTPUT_DELEGATE_PIN_ID] = eventDelegateExpression(
          ctx,
          "ctx.self",
          name,
          "event",
          signatureParameterNames(ctx.node.properties),
        );
      }
      if (Object.keys(out).length === 0) return;
      return out;
    },
  },
  {
    id: "flow.event.call",
    title: "Call Custom Event",
    category: "flow",
    pins: (properties) => {
      const classId =
        typeof properties.classId === "string" && properties.classId.trim()
          ? properties.classId.trim()
          : "Object";
      return [
        pin("execIn", "exec", "in", EXEC),
        pin("execOut", "then", "out", EXEC),
        memberTargetPin(properties, "target", classId),
        ...dataMemberPins(properties, "in", CALL_PIN_IDS),
      ];
    },
    codegen: (ctx) => {
      const raw =
        typeof ctx.node.properties.name === "string"
          ? ctx.node.properties.name
          : "Custom";
      const eventName = jsIdent(raw);
      const targetExpr = ctx.input("target");
      const args: string[] = [];
      for (const pinDef of ctx.node.pins) {
        if (
          pinDef.direction !== "in" ||
          pinDef.kind === "exec" ||
          pinDef.id === "target"
        ) {
          continue;
        }
        args.push(`${objectLiteralKey(pinDef.name)}: ${shareIfContainerType(ctx, pinDef.type, ctx.input(pinDef.id))}`);
      }
      const argsArg = args.length > 0 ? `, { ${args.join(", ")} }` : "";
      ctx.emit(
        `ctx.invokeCustomEvent(${targetExpr}, ${JSON.stringify(eventName)}${argsArg});`,
      );
    },
  },
  {
    id: "flow.event.callParent",
    title: "Call Parent Event",
    category: "flow",
    pins: (properties) => [
      pin("execIn", "exec", "in", EXEC),
      pin("execOut", "then", "out", EXEC),
      ...callParentArgs(properties).flatMap((arg) => [
        pin(arg.inId, arg.name, "in", arg.type),
        pin(arg.outId, arg.name, "out", arg.type),
      ]),
    ],
    codegen: (ctx) => {
      const parentClassId =
        typeof ctx.node.properties.parentClassId === "string" &&
        ctx.node.properties.parentClassId.trim()
          ? ctx.node.properties.parentClassId.trim()
          : "Object";
      const catalogEvent = catalogEventExport(ctx.node.properties);
      const rawName =
        typeof ctx.node.properties.eventName === "string"
          ? ctx.node.properties.eventName
          : "Custom";
      const eventName = catalogEvent ?? jsIdent(rawName);
      const args = callParentArgs(ctx.node.properties);
      // A catalog event forwards the running event's arguments; a wired
      // input replaces one. Custom events send exactly their inputs.
      const fields = args
        .filter((arg) => !catalogEvent || ctx.isWired(arg.inId))
        .map((arg) => `${objectLiteralKey(arg.key)}: ${shareIfContainerType(ctx, arg.type, ctx.input(arg.inId))}`);
      if (args.length === 0) {
        if (catalogEvent) {
          ctx.emit(`ctx.invokeEvent(${JSON.stringify(parentClassId)}, ${JSON.stringify(eventName)}, ctx.args);`);
        } else {
          ctx.emit(`ctx.invokeEvent(${JSON.stringify(parentClassId)}, ${JSON.stringify(eventName)});`);
        }
        return;
      }
      const sent = catalogEvent
        ? `{ ...ctx.args${fields.map((field) => `, ${field}`).join("")} }`
        : `{ ${fields.join(", ")} }`;
      // A tick's arguments hold no Delta Seconds unless one is connected here: it is the run's own.
      const runs = catalogEvent !== undefined && TICK_EVENTS.has(catalogEvent);
      const passThrough = args
        .map((arg) => ` ${ctx.output(arg.outId)} = ${runs && !ctx.isWired(arg.inId) ? "ctx.deltaSeconds" : `__args[${JSON.stringify(arg.key)}]`};`)
        .join("");
      ctx.emit(
        `{ const __args = ${sent}; ctx.invokeEvent(${JSON.stringify(parentClassId)}, ${JSON.stringify(eventName)}, __args);${passThrough} }`,
      );
    },
  },
  {
    id: "flow.event.editorBeginPlay",
    title: "Event On Editor Begin Play",
    category: "flow",
    pure: true,
    editorOnly: true,
    pins: () => [pin("execOut", "then", "out", EXEC)],
    codegen: () => {
      /* entry point emitted by the compiler */
    },
  },
  {
    id: "flow.event.editorStartup",
    title: "Event On Editor Startup",
    category: "flow",
    pure: true,
    editorOnly: true,
    pins: () => [pin("execOut", "then", "out", EXEC)],
    codegen: () => {
      /* entry point emitted by the compiler */
    },
  },
  {
    id: "flow.event.sceneOpen",
    title: "Event On Scene Open",
    category: "flow",
    pure: true,
    editorOnly: true,
    pins: () => [pin("execOut", "then", "out", EXEC)],
    codegen: () => {
      /* entry point emitted by the compiler */
    },
  },
  {
    id: "flow.event.sceneSaved",
    title: "Event On Scene Saved",
    category: "flow",
    pure: true,
    editorOnly: true,
    pins: () => [pin("execOut", "then", "out", EXEC)],
    codegen: () => {
      /* entry point emitted by the compiler */
    },
  },
  {
    id: "flow.event.editorShutdown",
    title: "Event On Editor Shutdown",
    category: "flow",
    pure: true,
    editorOnly: true,
    pins: () => [pin("execOut", "then", "out", EXEC)],
    codegen: () => {
      /* entry point emitted by the compiler */
    },
  },
  {
    // Compiles to an export named `run` that no host dispatches: tools and tests call it.
    id: "flow.entry",
    title: "Entry",
    category: "flow",
    internal: true,
    pins: () => [pin("execOut", "then", "out", EXEC)],
    codegen: () => {
      /* entry is a no-op marker */
    },
  },
  {
    // Compiled away (`collapseReroutes`): wires through it compile as direct wires. Pure so every
    // scripting host offers it, Animation rule and pose graphs included; it carries exec too.
    id: REROUTE_NODE_TYPE,
    title: "Reroute",
    category: "flow",
    pure: true,
    searchAliases: ["knot", "redirect", "wire"],
    pins: () => [
      { ...pin("in", "In", "in", RESOLVING_WILDCARD), anyKind: true },
      { ...pin("out", "Out", "out", RESOLVING_WILDCARD), anyKind: true },
    ],
    codegen: (ctx) => ({ out: ctx.input("in") }),
  },
  {
    id: "flow.branch",
    title: "Branch",
    searchAliases: ["if", "else"],
    category: "flow",
    pins: () => [
      pin("execIn", "exec", "in", EXEC),
      pin("condition", "condition", "in", BOOL),
      pin("true", "true", "out", EXEC),
      pin("false", "false", "out", EXEC),
    ],
    codegen: () => {
      /* handled specially by compiler */
    },
  },
  {
    id: "flow.sequence",
    title: "Sequence",
    category: "flow",
    pins: (properties) => {
      const count = sequenceOutputCount(properties);
      const pins = [pin("execIn", "exec", "in", EXEC)];
      for (let i = 0; i < count; i++) {
        pins.push(pin(`then${i}`, `then_${i}`, "out", EXEC));
      }
      return pins;
    },
    codegen: () => {
      /* handled specially by compiler */
    },
  },
  {
    id: "flow.switchInt",
    title: "Switch on Int",
    category: "flow",
    pins: (properties) => [
      pin("execIn", "exec", "in", EXEC),
      pin("value", "value", "in", INT),
      ...intSwitchCasesOf(properties).map((value) =>
        switchCasePin(String(value)),
      ),
      pin("default", "Default", "out", EXEC),
    ],
    codegen: () => {
      /* structuredFlow: handled by compiler */
    },
    structuredFlow: {
      kind: "switchOnInt",
      valuePin: "value",
      defaultPin: "default",
    },
  },
  {
    id: "flow.switchString",
    title: "Switch on String",
    category: "flow",
    pins: (properties) => [
      pin("execIn", "exec", "in", EXEC),
      pin("value", "value", "in", STRING),
      ...stringSwitchCasesOf(properties).map((value) =>
        switchCasePin(value),
      ),
      pin("default", "Default", "out", EXEC),
    ],
    codegen: () => {
      /* structuredFlow: handled by compiler */
    },
    structuredFlow: {
      kind: "switchOnString",
      valuePin: "value",
      defaultPin: "default",
    },
  },
  {
    id: "flow.function.input",
    title: "Input",
    category: "flow",
    declaredPinOrder: true,
    pure: true,
    pins: (properties) =>
      functionEndpointPins(properties, "input"),
    codegen: (ctx) => {
      const out: Record<string, string> = {};
      for (const pinDef of ctx.node.pins) {
        if (pinDef.kind === "exec") continue;
        // Keyed by pin id (the row's id); the function's arguments arrive by name.
        out[pinDef.id] = isByReferenceFunctionInput(ctx.node, pinDef)
          ? byReferenceArgumentValue(pinDef.name)
          : `ctx.args[${JSON.stringify(pinDef.name)}]`;
      }
      if (Object.keys(out).length === 0) return;
      return out;
    },
  },
  {
    id: "flow.function.output",
    title: "Output",
    category: "flow",
    declaredPinOrder: true,
    pins: (properties) =>
      functionEndpointPins(properties, "output"),
    codegen: (ctx) => {
      const fields: string[] = [];
      // A function with several execution outputs tells its caller which one this is; the first needs no telling.
      const entries = ctx.node.pins.filter((pinDef) => pinDef.direction === "in" && pinDef.kind === "exec");
      const reached = entries.findIndex((pinDef) => pinDef.id === ctx.enteredBy);
      if (reached > 0) fields.push(`${REACHED_OUTPUT_KEY}: ${JSON.stringify(entries[reached]!.name)}`);
      for (const pinDef of ctx.node.pins) {
        if (pinDef.direction !== "in" || pinDef.kind === "exec") continue;
        // An output nothing sets is a missing value: a Structure's is a new one (an Enum input always holds a member).
        const unset = pinDef.type.kind === "structRef" && !ctx.isWired(pinDef.id) && pinDef.defaultValue === undefined &&
          readPinDefaultForPin(ctx.node.properties, pinDef) === undefined;
        fields.push(
          `${objectLiteralKey(pinDef.name)}: ${unset ? missingValue(ctx, pinDef.type) : shareIfContainerType(ctx, pinDef.type, ctx.input(pinDef.id))}`,
        );
      }
      const outputs = `{ ${fields.join(", ")} }`;
      if (ctx.returnValue) ctx.returnValue(outputs);
      else ctx.emit(`return ${outputs};`);
    },
  },
  {
    id: "flow.forLoop",
    title: "For Loop",
    category: "flow",
    pins: () => [
      pin("execIn", "exec", "in", EXEC),
      pin("firstIndex", "firstIndex", "in", INT),
      pin("lastIndex", "lastIndex", "in", INT),
      pin("loopBody", "loopBody", "out", EXEC),
      pin("index", "index", "out", INT),
      pin("completed", "completed", "out", EXEC),
    ],
    codegen: () => {
      /* structuredFlow: handled by compiler */
    },
    structuredFlow: {
      kind: "forLoop",
      firstIndexPin: "firstIndex",
      lastIndexPin: "lastIndex",
      loopBodyPin: "loopBody",
      completedPin: "completed",
      indexPin: "index",
    },
  },
  {
    id: "flow.forEach",
    title: "For Each",
    category: "flow",
    pins: () => [
      pin("execIn", "exec", "in", EXEC),
      pin("array", "array", "in", arrayOf(RESOLVING_WILDCARD)),
      pin("loopBody", "loopBody", "out", EXEC),
      pin("element", "element", "out", RESOLVING_WILDCARD),
      pin("index", "index", "out", INT),
      pin("completed", "completed", "out", EXEC),
    ],
    codegen: () => {
      /* structuredFlow: handled by compiler */
    },
    structuredFlow: {
      kind: "forEach",
      arrayPin: "array",
      loopBodyPin: "loopBody",
      completedPin: "completed",
      elementPin: "element",
      indexPin: "index",
    },
  },
  {
    id: "flow.forEachMap",
    title: "For Each Map",
    category: "flow",
    pins: () => [
      pin("execIn", "exec", "in", EXEC),
      pin("map", "map", "in", mapOf(MAP_K, MAP_V)),
      pin("loopBody", "loopBody", "out", EXEC),
      pin("key", "key", "out", MAP_K),
      pin("value", "value", "out", MAP_V),
      pin("index", "index", "out", INT),
      pin("completed", "completed", "out", EXEC),
    ],
    codegen: () => {
      /* structuredFlow: handled by compiler */
    },
    structuredFlow: {
      kind: "forEachMap",
      mapPin: "map",
      loopBodyPin: "loopBody",
      completedPin: "completed",
      keyPin: "key",
      valuePin: "value",
      indexPin: "index",
    },
  },
  {
    id: "flow.whileLoop",
    title: "While Loop",
    category: "flow",
    pins: () => [
      pin("execIn", "exec", "in", EXEC),
      pin("condition", "Condition", "in", BOOL),
      pin("loopBody", "Loop Body", "out", EXEC),
      pin("completed", "Completed", "out", EXEC),
    ],
    codegen: () => {
      /* structuredFlow: handled by compiler */
    },
    structuredFlow: {
      kind: "whileLoop",
      conditionPin: "condition",
      loopBodyPin: "loopBody",
      completedPin: "completed",
    },
  },
  {
    id: "flow.break",
    title: "Break",
    category: "flow",
    pins: () => [pin("execIn", "exec", "in", EXEC)],
    codegen: () => {
      /* structuredFlow: handled by compiler */
    },
    structuredFlow: { kind: "break" },
  },
  {
    id: "flow.doOnce",
    title: "Do Once",
    category: "flow",
    pins: () => [
      pin("execIn", "exec", "in", EXEC),
      pin("reset", "reset", "in", EXEC),
      pin("then", "then", "out", EXEC),
    ],
    codegen: () => {
      /* structuredFlow: handled by compiler */
    },
    structuredFlow: {
      kind: "doOnce",
      resetPin: "reset",
      thenPin: "then",
    },
  },
  {
    id: "flow.doN",
    title: "Do N",
    category: "flow",
    pins: () => [
      pin("execIn", "exec", "in", EXEC),
      pin("n", "n", "in", INT, "data", true, 1),
      pin("reset", "reset", "in", EXEC),
      pin("then", "then", "out", EXEC),
      pin("counter", "counter", "out", INT),
    ],
    codegen: () => {
      /* structuredFlow: handled by compiler */
    },
    structuredFlow: {
      kind: "doN",
      nPin: "n",
      resetPin: "reset",
      thenPin: "then",
      counterPin: "counter",
    },
  },
  {
    id: "flow.flipFlop",
    title: "Flip Flop",
    category: "flow",
    pins: () => [
      pin("execIn", "exec", "in", EXEC),
      pin("a", "a", "out", EXEC),
      pin("b", "b", "out", EXEC),
      pin("isA", "isA", "out", BOOL),
    ],
    codegen: () => {
      /* structuredFlow: handled by compiler */
    },
    structuredFlow: {
      kind: "flipFlop",
      aPin: "a",
      bPin: "b",
      isAPin: "isA",
    },
  },
  {
    id: "flow.gate",
    title: "Gate",
    category: "flow",
    pins: () => [
      pin("enter", "enter", "in", EXEC),
      pin("open", "open", "in", EXEC),
      pin("close", "close", "in", EXEC),
      pin("toggle", "toggle", "in", EXEC),
      pin("exit", "exit", "out", EXEC),
    ],
    codegen: () => {
      /* structuredFlow: handled by compiler */
    },
    structuredFlow: {
      kind: "gate",
      openPin: "open",
      closePin: "close",
      togglePin: "toggle",
      exitPin: "exit",
      startClosed: true,
    },
  },
];

/** A case's output, named by its value as written: Title Case would make -1 `1` and maxHP `Max Hp`. */
function switchCasePin(value: string): GraphPin {
  return { ...pin(flowSwitchCasePinId(value), value, "out", EXEC), literalLabel: true };
}

function functionEndpointPins(
  properties: Record<string, unknown>,
  endpoint: "input" | "output",
) {
  const rows = Array.isArray(properties.pins)
    ? (properties.pins as Array<VariableTypeSpec & {
        id?: string;
        name?: string;
        direction?: string;
        byReference?: boolean;
      }>)
    : [];
  const want = endpoint === "input" ? "in" : "out";
  const asDirection = endpoint === "input" ? "out" : "in";
  const mapped = rows.flatMap((row) => {
    if (!row || typeof row.name !== "string" || row.name.length === 0) {
      return [];
    }
    if (row.direction !== want) return [];
    // Typed like the function's Call nodes: an Array stays an Array and a Delegate keeps its Signature.
    const byReference = endpoint === "input" && row.byReference === true && row.typeId !== "exec";
    return [
      {
        ...pin(
          // The row's id, so a renamed input keeps its wires; exec rows are `exec` / `then`.
          row.typeId !== "exec" && typeof row.id === "string" && row.id ? row.id : row.name,
          row.name,
          asDirection,
          row.typeId === "exec" ? EXEC : pinTypeForVariable(row),
        ),
        // A Pass-By-Reference input supplies the caller's variable to reference inputs.
        ...(byReference ? { reference: "writable" as const, byReference: true } : {}),
      },
    ];
  });
  // A function with values but no exec row on this side (a Pure one that only computes) has no exec pin here.
  if (mapped.length > 0 || rows.some((row) => row?.typeId !== undefined && row.typeId !== "exec")) return mapped;
  return endpoint === "input"
    ? [pin("exec", "then", "out", EXEC)]
    : [pin("then", "then", "in", EXEC)];
}

/** The most Then outputs a Sequence node can have. */
export const SEQUENCE_MAX_OUTPUTS = 32;
/** Then outputs of a new Sequence node, and of one whose `count` is not a finite number. */
export const SEQUENCE_DEFAULT_OUTPUTS = 2;

/** Sequence outputs: a whole `count` from 1 to {@link SEQUENCE_MAX_OUTPUTS}, or {@link SEQUENCE_DEFAULT_OUTPUTS} when it is not a finite number. */
export function sequenceOutputCount(properties: Record<string, unknown>): number {
  const raw = Number(properties.count ?? SEQUENCE_DEFAULT_OUTPUTS);
  if (!Number.isFinite(raw)) return SEQUENCE_DEFAULT_OUTPUTS;
  return Math.max(1, Math.min(SEQUENCE_MAX_OUTPUTS, Math.floor(raw)));
}

function pinTypeForCommandParam(type: string | undefined): PinType {
  switch (type) {
    case "bool":
      return BOOL;
    case "int":
      return INT;
    case "string":
    case "enum":
      return STRING;
    default:
      return FLOAT;
  }
}

for (const definition of flowNodes) {
  if (Object.hasOwn(EVENT_BY_TYPE_ID, definition.id)) catalogEventDefinitions.set(definition.id, definition);
}
