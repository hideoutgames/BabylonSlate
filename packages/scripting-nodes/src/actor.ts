import { classVariableKey } from "@haptic/core";
import {
  diagnostic,
  listValidationRules,
  pin,
  pinDefaultPropertyKey,
  pinTypeForVariable,
  readPinDefault,
  registerValidationRule,
  type CodegenContext,
  type Diagnostic,
  type GraphPin,
  type LogicGraph,
  type NodeDefinition,
  type TypeContext,
  type VariableTypeSpec,
  EXEC,
  classRef,
  objectRef,
  BOOL,
  STRING,
  arrayOf,
  TRANSFORM,
} from "@haptic/scripting";
import { shareIfContainerType } from "./cow-helpers";
import { memberArgPinId, objectLiteralKey } from "./member-pins";
import { selfActorPin, subject } from "./self-pin";
import { liveReferenceCall } from "./live-reference";
import { wiredClassInput, withPick } from "./picked-input";
import { pinDefaultClassId } from "./selector-typed-output";

/** The Actor Class picked on the Class pin, or Actor; Out is typed as it. */
const pickedActorClass = (properties: Record<string, unknown>) => pinDefaultClassId(properties, "classId", "Actor");

/**
 * The nodes that take the picked Class's Expose on Spawn variables as inputs, each to the id of the pin the Class
 * is picked on: Spawn Actor, Spawn Actor Deferred and Create Object.
 */
export const SPAWN_VARIABLE_CLASS_PINS: ReadonlyMap<string, string> = new Map([
  ["actor.spawn", "classId"],
  ["actor.deferredSpawn", "classId"],
  ["object.create", "class"],
]);

/**
 * One Expose on Spawn variable of the Class picked on a spawn or create node, as the node keeps it in
 * `spawnVariables`: the variable's stable member id (its pin id), name (its pin label), type and
 * default. The editor refreshes the rows from the Class and its parents (`applySpawnVariables`); pins follow them.
 */
export type SpawnVariableRow = {
  id: string;
  name: string;
  typeId?: string;
  typeClassId?: string;
  container?: "single" | "array" | "map";
  keyTypeId?: string;
  keyTypeClassId?: string;
  /** Delegate variables: the delegate's input types. */
  signature?: VariableTypeSpec[];
  defaultValue?: unknown;
  /** The input must be wired or set: an empty one is an error (`pin.missing_input`). */
  required?: true;
};

/** The fixed pins of Spawn Actor, Spawn Actor Deferred and Create Object, which a variable's pin never takes. */
const SPAWN_FIXED_PIN_IDS: ReadonlySet<string> = new Set(["execIn", "execOut", "classId", "transform", "out", "class", "object"]);

/** The pin of an Expose on Spawn variable: its member id, so a rename keeps its wire and value. */
export function spawnVariablePinId(memberId: string): string {
  return memberArgPinId(memberId, SPAWN_FIXED_PIN_IDS);
}

/** The node's `spawnVariables` rows with an id and a name, in order. */
export function spawnVariableRows(properties: Record<string, unknown>): SpawnVariableRow[] {
  const rows = properties.spawnVariables;
  if (!Array.isArray(rows)) return [];
  return rows.filter((row): row is SpawnVariableRow =>
    !!row && typeof row === "object" && typeof (row as SpawnVariableRow).id === "string" && !!(row as SpawnVariableRow).id &&
    typeof (row as SpawnVariableRow).name === "string" && !!(row as SpawnVariableRow).name);
}

/**
 * The input pin of one Expose on Spawn row: typed and defaulted as the variable, optional unless the variable is
 * required, which also makes an empty input an error.
 */
export function spawnVariablePin(row: SpawnVariableRow): GraphPin {
  const input = pin(spawnVariablePinId(row.id), row.name, "in", pinTypeForVariable(row), "data", row.required !== true, row.defaultValue);
  return row.required === true ? { ...input, mustBeSet: true } : input;
}

/**
 * The values record a spawn or create node passes: only the inputs wired or set on the node, by the key the new object
 * keeps each variable under, so the others keep the Class default. Null when there are none.
 */
export function spawnVariableValues(ctx: CodegenContext): string | null {
  const values = spawnVariableRows(ctx.node.properties).flatMap((row) => {
    const pinId = spawnVariablePinId(row.id);
    if (!ctx.isWired(pinId) && ctx.node.properties[pinDefaultPropertyKey(pinId)] === undefined) return [];
    const type = ctx.node.pins.find((entry) => entry.id === pinId && entry.direction === "in")?.type;
    // The new object owns its value: an array or Map passed in is shared with the caller's.
    return [`${objectLiteralKey(classVariableKey(row.name))}: ${shareIfContainerType(ctx, type, ctx.input(pinId))}`];
  });
  return values.length ? `{ ${values.join(", ")} }` : null;
}

/**
 * Spawn Actor and Spawn Actor Deferred. A Class that is already prepared
 * spawns at once, in the same frame; a cold one prepares at High priority
 * while the simulation is held, like Load Class (Blocking), so the node waits
 * (it compiles as latent) but reads as an ordinary function call. Load Class
 * (Async) first avoids the hold. The deferred node stops before Begin Play,
 * for Finish Deferred Spawn Actor. Out is typed as the Class picked on the
 * node, or the Class wired in. A picked Class adds one input per Expose On
 * Spawn variable (`spawnVariables`); only a wired input or a value set on the
 * node is passed, so the others keep the Class default.
 */
function spawnNode(
  id: string,
  title: string,
  call: "spawnActorAsync" | "beginDeferredSpawnActorAsync",
): NodeDefinition {
  return {
    id,
    title,
    category: "actor",
    searchAliases: ["spawn", "spawn actor", "create actor", "instantiate", "expose on spawn",
      ...(call === "beginDeferredSpawnActorAsync" ? ["deferred", "begin deferred spawn"] : [])],
    latent: true,
    showAsFunction: true,
    pins: (properties) => [
      pin("execIn", "exec", "in", EXEC),
      pin("execOut", "then", "out", EXEC),
      // The Class decides what is spawned: with none the node spawns nothing (never a plain Actor).
      { ...pin("classId", "Class", "in", classRef("Actor")), requiredToRun: "spawn anything" },
      pin("transform", "Transform", "in", TRANSFORM, "data", true),
      ...spawnVariableRows(properties).map(spawnVariablePin),
      pin("out", "out", "out", objectRef(pickedActorClass(properties))),
    ],
    codegen: (ctx) => {
      const values = spawnVariableValues(ctx);
      const out = ctx.output("out");
      ctx.emit(withPick(ctx, "classId", "spawned nothing", (classId) =>
        `${out} = (yield ctx.${values ? "$" : ""}${call}(${[classId, ctx.input("transform"), ...(values ? [values] : [])].join(", ")}));`,
      { name: out, label: "Out" }));
    },
  };
}

export const actorNodes: NodeDefinition[] = [
  {
    id: "actor.getSelf",
    title: "Get Self",
    category: "actor",
    pure: true,
    pins: () => [pin("out", "out", "out", objectRef("Actor"))],
    codegen: () => ({ out: `ctx.self` }),
  },
  {
    id: "actor.destroy",
    title: "Destroy Actor",
    searchAliases: ["kill", "delete"],
    category: "actor",
    pins: () => [
      pin("execIn", "exec", "in", EXEC),
      pin("execOut", "then", "out", EXEC),
      selfActorPin("target"),
    ],
    codegen: (ctx) => {
      ctx.emit(`ctx.destroyActor(${ctx.input("target")});`);
    },
  },
  {
    id: "actor.getName",
    title: "Get Actor Name",
    category: "actor",
    pure: true,
    pins: () => [
      selfActorPin("target"),
      pin("out", "out", "out", STRING),
    ],
    codegen: (ctx) => ({
      out: `ctx.getActorName(${ctx.input("target")})`,
    }),
  },
  {
    id: "actor.isValid",
    title: "Is Valid",
    searchAliases: ["null"],
    category: "actor",
    pure: true,
    pins: () => [
      pin("target", "Object", "in", objectRef("Object")),
      pin("out", "out", "out", BOOL),
    ],
    codegen: (ctx) => ({ out: liveReferenceCall(ctx, ctx.input("target")) }),
  },
  spawnNode("actor.spawn", "Spawn Actor", "spawnActorAsync"),
  spawnNode("actor.deferredSpawn", "Spawn Actor Deferred", "beginDeferredSpawnActorAsync"),
  {
    id: "actor.finishDeferredSpawn",
    title: "Finish Deferred Spawn Actor",
    category: "actor",
    // Out is the Actor passed in, typed as the Class it is wired from (`default:actor` while wired), so no Cast is needed.
    pins: (properties) => [
      pin("execIn", "exec", "in", EXEC),
      pin("execOut", "then", "out", EXEC),
      subject(pin("actor", "Target", "in", objectRef("Actor"))),
      pin("out", "out", "out", objectRef(pinDefaultClassId(properties, "actor", "Actor"))),
    ],
    codegen: (ctx) => {
      ctx.emit(`${ctx.output("out")} = ctx.finishDeferredSpawnActor(${ctx.input("actor")});`);
    },
  },
  {
    id: "actor.getAllOfClass",
    title: "Get All Actors of Class",
    category: "actor",
    pure: true,
    pins: (properties) => [
      { ...pin("classId", "Class", "in", classRef("Actor")), whenEmpty: "finds nothing" },
      pin("out", "Out", "out", arrayOf(objectRef(pickedActorClass(properties)))),
    ],
    codegen: (ctx) => ({
      out: `ctx.getAllActorsOfClass(${wiredClassInput(ctx, "classId", "found nothing and its Out is an empty Array")})`,
    }),
  },
  {
    id: "actor.getOfClass",
    title: "Get Actor of Class",
    category: "actor",
    pure: true,
    pins: (properties) => [
      { ...pin("classId", "Class", "in", classRef("Actor")), whenEmpty: "finds nothing" },
      pin("out", "Out", "out", objectRef(pickedActorClass(properties))),
    ],
    codegen: (ctx) => ({
      out: `ctx.getActorOfClass(${wiredClassInput(ctx, "classId", "found nothing and its Out is None")})`,
    }),
  },
  {
    id: "actor.attach",
    title: "Attach Actor",
    category: "actor",
    pins: () => [
      pin("execIn", "exec", "in", EXEC),
      pin("execOut", "then", "out", EXEC),
      selfActorPin("target", "Target"),
      pin("parent", "Parent", "in", objectRef("Actor")),
    ],
    codegen: (ctx) => {
      ctx.emit(
        `ctx.attachActor(${ctx.input("target")}, ${ctx.input("parent")});`,
      );
    },
  },
  {
    id: "actor.attachToBone",
    title: "Attach to Bone",
    category: "actor",
    pins: () => [
      pin("execIn", "Exec", "in", EXEC),
      pin("execOut", "Then", "out", EXEC),
      selfActorPin("actor", "Actor"),
      subject(pin("target", "Target", "in", objectRef("Actor"))),
      pin("boneName", "Bone Name", "in", STRING),
    ],
    codegen: (ctx) => {
      ctx.emit(`ctx.attachToBone(${ctx.input("actor")}, ${ctx.input("target")}, ${ctx.input("boneName")});`);
    },
  },
  {
    id: "actor.detach",
    title: "Detach Actor",
    category: "actor",
    pins: () => [
      pin("execIn", "exec", "in", EXEC),
      pin("execOut", "then", "out", EXEC),
      selfActorPin("target", "Target"),
    ],
    codegen: (ctx) => {
      ctx.emit(`ctx.detachActor(${ctx.input("target")});`);
    },
  },
  {
    id: "actor.getParent",
    title: "Get Parent",
    category: "actor",
    pure: true,
    pins: () => [
      selfActorPin("target", "Target"),
      pin("out", "Out", "out", objectRef("Actor")),
    ],
    codegen: (ctx) => ({
      out: `ctx.getParent(${ctx.input("target")})`,
    }),
  },
  {
    id: "actor.setOwner",
    title: "Set Owner",
    category: "actor",
    pins: () => [
      pin("execIn", "exec", "in", EXEC),
      pin("execOut", "then", "out", EXEC),
      selfActorPin("target", "Target"),
      pin("owner", "Owner", "in", objectRef("Actor")),
    ],
    codegen: (ctx) => {
      ctx.emit(
        `ctx.setOwner(${ctx.input("target")}, ${ctx.input("owner")});`,
      );
    },
  },
  {
    id: "actor.getOwner",
    title: "Get Owner",
    category: "actor",
    pure: true,
    pins: () => [
      selfActorPin("target", "Target"),
      pin("out", "Out", "out", objectRef("Actor")),
    ],
    codegen: (ctx) => ({
      out: `ctx.getOwner(${ctx.input("target")})`,
    }),
  },
];

/** Attach to Bone with no Bone Name typed or wired attaches nothing; whether Target has a named bone is known only at run time. */
function validateAttachBoneNames(graphs: readonly LogicGraph[], ctx: TypeContext): Diagnostic[] {
  return graphs.flatMap((graph) => graph.nodes.flatMap((node) => {
    if (node.typeId !== "actor.attachToBone") return [];
    const name = readPinDefault(node.properties, "boneName");
    if (typeof name === "string" && name.trim() !== "") return [];
    if (graph.edges.some((edge) => edge.targetNodeId === node.id && edge.targetPinId === "boneName")) return [];
    return [diagnostic({
      severity: "warning",
      code: "actor.bone_name",
      message: "Attach to Bone has no Bone Name, so it attaches nothing. Pick a bone or socket of the Target's model.",
      assetGuid: ctx.assetGuid,
      graphId: graph.id,
      nodeId: node.id,
      pinId: "boneName",
    })];
  }));
}

/** Register the Attach to Bone name check. */
export function registerActorValidationRules(): void {
  if (listValidationRules().some((rule) => rule.id === "actor.boneName")) return;
  registerValidationRule({ id: "actor.boneName", run: validateAttachBoneNames });
}
