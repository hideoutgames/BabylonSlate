/**
 * Functions of the node API that no node compiles to: written here, in the same shape as a compiled
 * node function (`function (ctx, …)` over `ctx` members only), and listed with the rest.
 */
import type { NodeApiFunction } from "./node-api-build";

/** The callee of `loadAsset`, as code writes it. */
export const LOAD_ASSET_CALL = "Engine.Assets.loadAsset";

/**
 * `Engine.Assets.loadAsset(reference, type?)`: the value an asset or class pin holds for the asset an Asset
 * Reference (`<path>#<guid>`, or a bare guid) names: a Class or Code asset's class id, any other asset's guid. Play
 * and exported games load a Code class's dependencies with it, so this resolves and never waits. `type` (an asset
 * type, or `Class`) checks the asset's type. The compiler passes the type argument written at the call
 * (`loadAsset<Texture>(…)`) as `type` and where the call is as a third, hidden argument, for the error messages.
 */
const LOAD_ASSET_SOURCE = `(() => {
  const fail = (message, where) => { throw new Error("Engine.Assets.loadAsset: " + message + (where ? " (" + where + ")" : "") + "."); };
  return function (ctx, reference, type, where) {
    const text = typeof reference === "string" ? reference.trim() : "";
    const hash = text.lastIndexOf("#");
    const guid = (hash >= 0 ? text.slice(hash + 1) : text).trim();
    if (!guid || /[\\s#]/.test(guid)) fail(JSON.stringify(String(reference)) + " is not an Asset Reference", where);
    const label = (hash >= 0 ? text.slice(0, hash).trim() : "") || guid;
    const data = ctx.assetRegistry.getAssetData(guid);
    if (!data.Asset) fail("the asset " + label + " is not in this game", where);
    const actual = data.Type === "Class" || data.Type === "Code" ? "Class" : data.Type;
    if (type !== undefined && type !== null && type !== "" && type !== actual) fail("expected " + type + ", but " + label + " is " + actual, where);
    return actual === "Class" ? data.Class : guid;
  };
})()`;

export const NODE_API_HANDWRITTEN: readonly NodeApiFunction[] = [
  {
    id: "handwritten:Engine.Assets.loadAsset",
    title: "Load Asset",
    namespace: "Assets",
    name: "loadAsset",
    params: [
      { name: "reference", type: "String", optional: false },
      { name: "type", type: "String", optional: true },
    ],
    returns: "T",
    fields: [],
    description: "The asset an Asset Reference names, as asset and class pins take it; with a type, checks the asset is of it.",
    async: false,
    source: LOAD_ASSET_SOURCE,
    usesContext: true,
    handWritten: true,
    hiddenParams: 1,
  },
];
