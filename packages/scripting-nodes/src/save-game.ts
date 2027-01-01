import {
  arrayOf, mapOf, objectRef, assetRef, BOOL, BOXED_WILDCARD, EXEC, INT, STRING,
  defaultValueLiteral, pin, pinTypeForMember, structRef, type NodeDefinition, type PinType,
} from "@haptic/scripting";
import { outputPinType, shareIfContainerType } from "./cow-helpers";
import { subject } from "./self-pin";

/** Save field types named differently from their pin types. */
const SAVE_FIELD_PIN_TYPE_IDS: Readonly<Record<string, string>> = { vector2: "vec2", vector3: "vec3", vector4: "vec4" };

function savePinType(type: string, typeClassId: unknown): PinType {
  if (type === "actor") return objectRef("Actor");
  if (type === "asset") return assetRef("");
  if (type === "struct" || type === "enum") return pinTypeForMember(type, typeof typeClassId === "string" ? typeClassId : "");
  return pinTypeForMember(SAVE_FIELD_PIN_TYPE_IDS[type] ?? type);
}

/**
 * Stable field ids are authored in nodes; display names may change freely. `typeClassId` names a Structure
 * field's Structure or an Enum field's Enum; a Map field's key uses `keyTypeId` and `keyTypeClassId` the same way.
 */
function saveFieldPinType(properties: Record<string, unknown>): PinType {
  if (typeof properties.typeId !== "string") return BOXED_WILDCARD;
  const base = savePinType(properties.typeId, properties.typeClassId);
  if (properties.container === "array") return arrayOf(base);
  if (properties.container === "map") return mapOf(savePinType(typeof properties.keyTypeId === "string" ? properties.keyTypeId : "string", properties.keyTypeClassId), base);
  return base;
}

const INFO = structRef("engine:SaveGameInfo");
const slotPins = () => [
  pin("slot", "Slot", "in", STRING, "data", true, ""),
  pin("profile", "Profile", "in", STRING, "data", true, ""),
];

function operation(method: string, title: string, valueType?: PinType): NodeDefinition {
  return {
    id: `saveGame.${method}`, title, category: "save-game", latent: true, ...(method === "newGame" ? { nodeApiLive: true as const } : {}),
    pins: () => [
      pin("execIn", "Exec", "in", EXEC),
      pin("completed", "Completed", "out", EXEC), pin("failed", "Failed", "out", EXEC),
      ...(method === "newGame" ? [] : method === "listSaves" ? slotPins().slice(1) : slotPins()),
      // Failure is the Failed pin and Error, as on every latent node; Error Code names the kind for a Switch.
      pin("error", "Error", "out", STRING), pin("errorCode", "Error Code", "out", STRING),
      ...(valueType ? [pin("value", method === "listSaves" ? "Saves" : method === "newGame" ? "Save Data" : "Save", "out", valueType)] : []),
      // A save made in another Scene loads its fields only; Change Scene to Saved Scene, then Load Game again restores its actors.
      ...(method === "loadGame" ? [pin("actorsRestored", "Actors Restored", "out", BOOL), pin("savedScene", "Saved Scene", "out", assetRef("Scene"))] : []),
    ],
    codegen: (ctx) => {
      const result = `__save_${ctx.node.id.replace(/[^A-Za-z0-9_$]/g, "_")}`;
      const args = method === "newGame" ? "" : method === "listSaves"
        ? `{ profile: ${ctx.input("profile")} || undefined }`
        : `{ slot: ${ctx.input("slot")} || undefined, profile: ${ctx.input("profile")} || undefined }`;
      ctx.emit(`const ${result} = (yield ctx.${method}(${args}));`);
      ctx.emit(`${ctx.output("error")} = ${result}.ok ? "" : ${result}.error.message;`);
      ctx.emit(`${ctx.output("errorCode")} = ${result}.ok ? "" : ${result}.error.code;`);
      if (method === "loadGame" && valueType) {
        // Save holds a SaveGameInfo alone, as List Saves gives it.
        ctx.emit(`const { actorsRestored: ${result}_restored = false, savedScene: ${result}_scene = "", ...${result}_info } = ${result}.ok ? ${result}.value : ${defaultValueLiteral(valueType)};`);
        ctx.emit(`${ctx.output("value")} = ${result}_info;`);
        ctx.emit(`${ctx.output("actorsRestored")} = ${result}_restored;`);
        ctx.emit(`${ctx.output("savedScene")} = ${result}_scene;`);
      } else if (valueType) ctx.emit(`${ctx.output("value")} = ${result}.ok ? ${result}.value : ${defaultValueLiteral(valueType)};`);
      ctx.branch?.(`${result}.ok`, "Completed", "Failed");
    },
  };
}

function fieldNode(write: boolean, migration = false): NodeDefinition {
  const method = `${write ? "set" : "get"}${migration ? "SaveMigration" : "Save"}Field`;
  const operation = migration ? (write ? "migrationSetField" : "migrationGetField") : (write ? "setField" : "getField");
  return {
    id: `saveGame.${operation}`,
    title: `${write ? "Set" : "Get"} ${migration ? "Migration" : "Save"} Field`, category: "save-game", pure: !write,
    pins: (properties) => [
      ...(write ? [pin("execIn", "Exec", "in", EXEC), pin("execOut", "Then", "out", EXEC)] : []),
      ...(properties.fieldId ? [] : [pin("fieldId", "Field ID", "in", STRING)]),
      pin("value", String(properties.fieldName ?? "Value"), write ? "in" : "out", saveFieldPinType(migration && properties.typeId === "actor" ? { ...properties, typeId: "string" } : properties)),
    ],
    codegen: (ctx) => {
      const id = ctx.node.properties.fieldId ? JSON.stringify(ctx.node.properties.fieldId) : ctx.input("fieldId");
      const type = JSON.stringify(String(ctx.node.properties.typeId ?? "string"));
      const container = JSON.stringify(ctx.node.properties.container === "array" || ctx.node.properties.container === "map" ? ctx.node.properties.container : "single");
      if (write) ctx.emit(`ctx.${method}(${id}, ${ctx.input("value")}, ${type}, ${container});`);
      else return { value: shareIfContainerType(ctx, outputPinType(ctx, "value"), `ctx.${method}(${id}, ${type}, ${container})`) };
    },
  };
}

export const saveGameNodes: NodeDefinition[] = [
  {
    id: "saveGame.getSaveData", title: "Get Save Data", category: "save-game", pure: true, nodeApiLive: true,
    pins: () => [pin("data", "Save Data", "out", BOXED_WILDCARD)],
    codegen: (ctx) => ({ data: shareIfContainerType(ctx, outputPinType(ctx, "data"), "ctx.getSaveData()") }),
  },
  fieldNode(false), fieldNode(true), fieldNode(false, true), fieldNode(true, true),
  operation("newGame", "New Game", BOXED_WILDCARD),
  operation("saveGame", "Save Game", INFO), operation("loadGame", "Load Game", INFO),
  {
    id: "saveGame.isLoading", title: "Is Loading", category: "save-game", searchAliases: ["loading", "load game", "save game", "streamed scene", "restore"],
    pins: () => [pin("execIn", "Exec", "in", EXEC), pin("false", "False", "out", EXEC), pin("true", "True", "out", EXEC)],
    codegen: (ctx) => { ctx.branch?.("ctx.isLoading()", "True", "False"); },
  },
  operation("listSaves", "List Saves", arrayOf(INFO)), operation("deleteSave", "Delete Save"),
  {
    id: "saveGame.registerActor", title: "Register Save Actor", category: "save-game",
    pins: () => [pin("execIn", "Exec", "in", EXEC), pin("execOut", "Then", "out", EXEC),
      subject(pin("actor", "Target", "in", objectRef("Actor"))), pin("persistentId", "Persistent ID", "in", STRING, "data", true, "")],
    codegen: (ctx) => { ctx.emit(`ctx.registerSaveActor(${ctx.input("actor")}, ${ctx.input("persistentId")} || undefined);`); },
  },
  {
    id: "saveGame.registerMigration", title: "Register Save Migration", category: "save-game",
    pins: () => [pin("execIn", "Exec", "in", EXEC), pin("execOut", "Then", "out", EXEC), pin("fromVersion", "From Version", "in", INT, "data", true, 1)],
    codegen: (ctx) => { ctx.emit(`ctx.registerSaveMigration(${ctx.input("fromVersion")}, "onSaveMigration");`); },
  },
  {
    id: "flow.event.saveMigration", title: "Event On Save Migration", category: "save-game", pure: true,
    pins: () => [pin("execOut", "Then", "out", EXEC), pin("fromVersion", "From Version", "out", INT)],
    codegen: () => ({ fromVersion: "ctx.args.saveMigrationData.schemaVersion" }),
  },
  {
    id: "flow.event.gameLoaded", title: "Event On Game Loaded", category: "save-game", pure: true,
    pins: () => [pin("execOut", "Then", "out", EXEC)],
    codegen: () => {
      /* Entry point emitted by the compiler; this event has no data outputs. */
    },
  },
];
