import {
  arrayOf, assetRef, BOOL, classRef, ENGINE_ASSET_LOAD_HANDLE_STATE_ENUM_ID, ENGINE_ASSET_LOAD_PRIORITY_ENUM_ID,
  ENGINE_ASSET_LOAD_STATE_ENUM_ID, enumRef, EXEC, FLOAT, pin, STRING, type NodeDefinition,
} from "@haptic/scripting";

/** The empty asset type is the wildcard: any Content Browser asset wires in and picks. */
const ASSET = assetRef("");
const ASSETS = arrayOf(ASSET);
/** Any Class. */
const CLASS = classRef("Object");

const priorityPin = () => pin("priority", "Priority", "in", enumRef(ENGINE_ASSET_LOAD_PRIORITY_ENUM_ID), "data", true, "Normal");
const sessionWidePin = () => pin("sessionWide", "Session Wide", "in", BOOL, "data", true, false);
const handleIn = () => pin("handle", "Handle", "in", STRING);


type Subject = "asset" | "assets" | "class";

/**
 * Request, then wait: Async Load continues gameplay while the load runs;
 * Blocking loads at High priority and holds the simulation (like Load Scene
 * Blocking) until the load settles.
 */
function loadNode(
  id: string, title: string, subject: Subject, blocking: boolean, searchAliases: readonly string[],
): NodeDefinition {
  // With no Class or Asset the node loads nothing and runs Failed; an empty Assets array has nothing to wait for.
  const input = subject === "class" ? { ...pin("class", "Class", "in", CLASS), whenEmpty: "loads nothing and runs Failed" }
    : subject === "assets" ? pin("assets", "Assets", "in", ASSETS)
    : { ...pin("asset", "Asset", "in", ASSET), whenEmpty: "loads nothing and runs Failed" };
  // The Asset(s) pass through to an output of their own: an input and an output must not share an id.
  const passThrough = `${input.id}Out`;
  return {
    id, title, category: "assets", latent: true, searchAliases,
    pins: () => [
      pin("execIn", "Exec", "in", EXEC),
      pin("completed", "Completed", "out", EXEC), pin("failed", "Failed", "out", EXEC),
      input,
      ...(blocking ? [] : [priorityPin()]),
      sessionWidePin(),
      ...(subject === "class" ? [] : [pin(passThrough, input.name, "out", input.type)]),
      pin("handle", "Handle", "out", STRING),
      pin("error", "Error", "out", STRING),
    ],
    codegen: ctx => {
      const key = ctx.node.id.replace(/[^A-Za-z0-9_$]/g, "_");
      const value = `__loadInput_${key}`, handle = `__loadHandle_${key}`, result = `__loadResult_${key}`;
      const request = subject === "class" ? "requestClassLoad" : "requestAssetLoad";
      const target = subject === "asset" ? `[${value}]` : value;
      const priority = blocking ? '"High"' : ctx.input("priority");
      ctx.emit(`const ${value} = ${ctx.input(input.id)};`);
      const load = `ctx.${request}(${target}, { priority: ${priority}, sessionWide: ${ctx.input("sessionWide")} })`;
      const wait = `(yield ctx.waitForAssetLoad(${handle}${blocking ? ", { blocking: true }" : ""}))`;
      if (subject === "assets") {
        ctx.emit(`const ${handle} = ${load};`);
        ctx.emit(`const ${result} = ${wait};`);
      } else {
        const none = JSON.stringify(`No ${subject === "class" ? "Class" : "asset"} was chosen, so nothing was loaded.`);
        ctx.emit(`const ${handle} = ${value} ? ${load} : "";`);
        ctx.emit(`const ${result} = ${value} ? ${wait} : { success: false, errorMessage: ${none} };`);
      }
      if (subject !== "class") ctx.emit(`${ctx.output(passThrough)} = ${value};`);
      ctx.emit(`${ctx.output("handle")} = ${handle};`);
      ctx.emit(`${ctx.output("error")} = ${result}.errorMessage;`);
      ctx.branch?.(`${result}.success`, "Completed", "Failed");
    },
  };
}

export const assetLoadingNodes: NodeDefinition[] = [
  loadNode("assets.asyncLoad", "Load Asset (Async)", "asset", false,
    ["preload", "streamable", "soft", "soft reference", "load asset", "request async load", "stream"]),
  loadNode("assets.asyncLoadMany", "Load Assets (Async)", "assets", false,
    ["preload", "preload assets", "streamable", "soft", "soft reference", "load assets", "stream"]),
  loadNode("assets.asyncLoadClass", "Load Class (Async)", "class", false,
    ["preload", "preload class", "streamable", "soft", "soft class", "load class", "stream"]),
  loadNode("assets.loadBlocking", "Load Asset (Blocking)", "asset", true,
    ["load synchronous", "synchronous", "sync load", "flush async loading", "blocking load", "preload", "loading screen"]),
  loadNode("assets.loadManyBlocking", "Load Assets (Blocking)", "assets", true,
    ["load synchronous", "synchronous", "sync load", "flush async loading", "blocking load", "preload assets", "loading screen"]),
  loadNode("assets.loadClassBlocking", "Load Class (Blocking)", "class", true,
    ["load synchronous", "synchronous", "sync load", "flush async loading", "blocking load", "preload class", "loading screen"]),
  {
    id: "assets.requestLoad", title: "Request Load (Async)", category: "assets",
    searchAliases: ["preload", "streamable", "soft", "request load", "stream", "async load"],
    pins: () => [
      pin("execIn", "Exec", "in", EXEC), pin("execOut", "Then", "out", EXEC),
      pin("assets", "Assets", "in", ASSETS), priorityPin(), sessionWidePin(),
      pin("handle", "Handle", "out", STRING),
    ],
    codegen: ctx => {
      ctx.emit(`${ctx.output("handle")} = ctx.requestAssetLoad(${ctx.input("assets")}, { priority: ${ctx.input("priority")}, sessionWide: ${ctx.input("sessionWide")} });`);
    },
  },
  {
    id: "assets.waitForHandle", title: "Wait For Load Handle", category: "assets", latent: true,
    searchAliases: ["await load", "wait for load", "wait for streamable", "wait for preload", "wait for asset"],
    pins: () => [
      pin("execIn", "Exec", "in", EXEC),
      pin("completed", "Completed", "out", EXEC), pin("failed", "Failed", "out", EXEC),
      handleIn(), pin("error", "Error", "out", STRING),
    ],
    codegen: ctx => {
      const result = `__loadResult_${ctx.node.id.replace(/[^A-Za-z0-9_$]/g, "_")}`;
      ctx.emit(`const ${result} = (yield ctx.waitForAssetLoad(${ctx.input("handle")}));`);
      ctx.emit(`${ctx.output("error")} = ${result}.errorMessage;`);
      ctx.branch?.(`${result}.success`, "Completed", "Failed");
    },
  },
  {
    id: "assets.getHandleState", title: "Get Load Handle State", category: "assets", pure: true,
    searchAliases: ["streamable state", "is loading", "load status"],
    pins: () => [handleIn(), pin("state", "State", "out", enumRef(ENGINE_ASSET_LOAD_HANDLE_STATE_ENUM_ID))],
    codegen: ctx => ({ state: `ctx.getAssetLoadHandleState(${ctx.input("handle")})` }),
  },
  {
    id: "assets.getHandleProgress", title: "Get Load Handle Progress", category: "assets", pure: true,
    searchAliases: ["streamable progress", "loading progress", "percent loaded"],
    pins: () => [handleIn(), pin("progress", "Progress", "out", FLOAT)],
    codegen: ctx => ({ progress: `ctx.getAssetLoadHandleProgress(${ctx.input("handle")})` }),
  },
  {
    id: "assets.releaseHandle", title: "Release Load Handle", category: "assets",
    searchAliases: ["release preload", "release streamable", "cancel load", "free handle"],
    pins: () => [pin("execIn", "Exec", "in", EXEC), pin("execOut", "Then", "out", EXEC), handleIn()],
    codegen: ctx => { ctx.emit(`ctx.releaseAssetLoad(${ctx.input("handle")});`); },
  },
  {
    id: "assets.unload", title: "Unload Asset", category: "assets",
    searchAliases: ["release asset", "free asset", "unload", "evict"],
    pins: () => [pin("execIn", "Exec", "in", EXEC), pin("execOut", "Then", "out", EXEC), { ...pin("asset", "Asset", "in", ASSET), whenEmpty: "unloads nothing" }, sessionWidePin()],
    codegen: ctx => { ctx.emit(`ctx.unloadAsset(${ctx.input("asset")}, { sessionWide: ${ctx.input("sessionWide")} });`); },
  },
  {
    id: "assets.getLoadState", title: "Get Asset Load State", category: "assets", pure: true,
    searchAliases: ["is loaded", "asset status", "load status"],
    pins: () => [{ ...pin("asset", "Asset", "in", ASSET), whenEmpty: "reads Unloaded" }, pin("state", "State", "out", enumRef(ENGINE_ASSET_LOAD_STATE_ENUM_ID))],
    codegen: ctx => ({ state: `ctx.getAssetLoadState(${ctx.input("asset")})` }),
  },
  {
    id: "assets.isLoaded", title: "Is Asset Loaded", category: "assets", pure: true,
    searchAliases: ["is asset ready", "has loaded", "load status"],
    pins: () => [{ ...pin("asset", "Asset", "in", ASSET), whenEmpty: "reads false" }, pin("loaded", "Loaded", "out", BOOL)],
    codegen: ctx => ({ loaded: `(ctx.getAssetLoadState(${ctx.input("asset")}) === "Loaded")` }),
  },
];
