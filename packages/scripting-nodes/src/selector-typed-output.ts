import { pinDefaultPropertyKey } from "@haptic/scripting";

/**
 * A node whose output is typed by what its selector input picks: the literal
 * Class (or Scene Layer asset) on the pin types the output, so it wires into
 * pins that need that Class without a Cast. While the selector is wired, the
 * editor passes the wired Class through the same `default:<pinId>` key when it
 * builds pins (the Class the source pin is typed as, else `baseClassId`; an
 * asset selector always gets `baseClassId`), so canvas, validation and compile
 * agree. An `object` selector has no literal: the output is the Object passed
 * in, typed as the Class of the wire into it (Finish Deferred Spawn Actor).
 */
export type SelectorTypedOutput = {
  /** The selector input pin. */
  pinId: string;
  /** The selector's declared class: the output's class while nothing is picked. */
  baseClassId: string;
  /**
   * `class`: the pin holds a Class id. `object`: the pin takes an Object, so only a wire types the output.
   * `sceneLayerAsset`: a Scene Layer asset guid.
   */
  selector: "class" | "object" | "sceneLayerAsset";
};

const classSelector = (pinId: string, baseClassId: string): SelectorTypedOutput => ({
  pinId,
  baseClassId,
  selector: "class",
});

/** Every node whose output follows its selector. Get Subsystem and Get Component Ref narrow from a node setting instead. */
export const SELECTOR_TYPED_OUTPUT_NODES: ReadonlyMap<string, SelectorTypedOutput> = new Map([
  ["casting.cast", classSelector("class", "Object")],
  ["object.create", classSelector("class", "Object")],
  ["assetRegistry.getAssetsByClass", classSelector("class", "Object")],
  ["literal.makeClass", classSelector("in", "Object")],
  ["actor.spawn", classSelector("classId", "Actor")],
  ["actor.deferredSpawn", classSelector("classId", "Actor")],
  ["actor.finishDeferredSpawn", { pinId: "actor", baseClassId: "Actor", selector: "object" }],
  ["actor.getOfClass", classSelector("classId", "Actor")],
  ["actor.getAllOfClass", classSelector("classId", "Actor")],
  ["component.getFirstOfType", classSelector("classId", "ActorComponent")],
  ["component.getAllOfType", classSelector("classId", "ActorComponent")],
  ["component.get", classSelector("classId", "ActorComponent")],
  ["component.add", classSelector("classId", "ActorComponent")],
  ["scene-layer.create", { pinId: "asset", baseClassId: "SceneLayer", selector: "sceneLayerAsset" }],
]);

function pinLiteral(properties: Record<string, unknown>, pinId: string): string {
  const value = properties[pinDefaultPropertyKey(pinId)];
  return typeof value === "string" ? value.trim() : "";
}

/** The Class literal on `pinId` (`default:<pinId>`), trimmed, or `fallback` when it is empty or missing. */
export function pinDefaultClassId(
  properties: Record<string, unknown>,
  pinId: string,
  fallback: string,
): string {
  return pinLiteral(properties, pinId) || fallback;
}

/** `SceneLayer:<guid>` for the Scene Layer asset on `pinId`, else the plain `SceneLayer` class. */
export function pinDefaultSceneLayerClassId(
  properties: Record<string, unknown>,
  pinId: string,
): string {
  const guid = pinLiteral(properties, pinId);
  return guid ? `SceneLayer:${guid}` : "SceneLayer";
}
