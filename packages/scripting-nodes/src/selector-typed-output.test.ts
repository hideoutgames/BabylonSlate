import { describe, expect, it } from "vitest";
import type { PinType } from "@haptic/scripting";
import { createDefaultNodeRegistry, SELECTOR_TYPED_OUTPUT_NODES } from "./index";

const registry = createDefaultNodeRegistry();

function outputType(typeId: string, pinId: string, properties: Record<string, unknown>): PinType | undefined {
  const def = registry.get(typeId);
  if (!def) throw new Error(`missing node ${typeId}`);
  return def.pins(properties).find((entry) => entry.id === pinId && entry.direction === "out")?.type;
}

const object = (classId: string): PinType => ({ kind: "objectRef", classId });
const objects = (classId: string): PinType => ({ kind: "array", element: object(classId) });

/** Each node: its output pin, the type it takes with `Hero` picked, and with nothing picked. */
const CLASS_CASES: Array<{ typeId: string; selector: string; out: string; picked: PinType; unpicked: PinType }> = [
  { typeId: "actor.spawn", selector: "classId", out: "out", picked: object("Hero"), unpicked: object("Actor") },
  { typeId: "actor.deferredSpawn", selector: "classId", out: "out", picked: object("Hero"), unpicked: object("Actor") },
  // An Object selector: the editor puts the wired Object's Class on `default:actor` while it builds pins.
  { typeId: "actor.finishDeferredSpawn", selector: "actor", out: "out", picked: object("Hero"), unpicked: object("Actor") },
  { typeId: "actor.getOfClass", selector: "classId", out: "out", picked: object("Hero"), unpicked: object("Actor") },
  { typeId: "actor.getAllOfClass", selector: "classId", out: "out", picked: objects("Hero"), unpicked: objects("Actor") },
  { typeId: "component.getFirstOfType", selector: "classId", out: "out", picked: object("Hero"), unpicked: object("ActorComponent") },
  { typeId: "component.getAllOfType", selector: "classId", out: "out", picked: objects("Hero"), unpicked: objects("ActorComponent") },
  { typeId: "component.get", selector: "classId", out: "out", picked: object("Hero"), unpicked: object("ActorComponent") },
  { typeId: "component.add", selector: "classId", out: "out", picked: object("Hero"), unpicked: object("ActorComponent") },
  { typeId: "object.create", selector: "class", out: "object", picked: object("Hero"), unpicked: object("Object") },
  { typeId: "casting.cast", selector: "class", out: "result", picked: object("Hero"), unpicked: object("Object") },
  {
    typeId: "assetRegistry.getAssetsByClass", selector: "class", out: "classes",
    picked: { kind: "array", element: { kind: "classRef", classId: "Hero" } },
    unpicked: { kind: "array", element: { kind: "classRef", classId: "Object" } },
  },
  {
    typeId: "literal.makeClass", selector: "in", out: "out",
    picked: { kind: "classRef", classId: "Hero" },
    unpicked: { kind: "classRef", classId: "Object" },
  },
];

describe("selector-typed outputs", () => {
  it.each(CLASS_CASES)("$typeId types its output as the Class picked on its selector", ({ typeId, selector, out, picked, unpicked }) => {
    expect(outputType(typeId, out, { [`default:${selector}`]: "Hero" })).toEqual(picked);
    expect(outputType(typeId, out, { [`default:${selector}`]: "  Hero  " })).toEqual(picked);
    // Nothing picked: the selector's own declared Class.
    expect(outputType(typeId, out, {})).toEqual(unpicked);
    expect(outputType(typeId, out, { [`default:${selector}`]: "" })).toEqual(unpicked);
    expect(outputType(typeId, out, { [`default:${selector}`]: "   " })).toEqual(unpicked);
    expect(outputType(typeId, out, { [`default:${selector}`]: 7 })).toEqual(unpicked);
    // Another pin's default does not type the output.
    expect(outputType(typeId, out, { "default:other": "Hero" })).toEqual(unpicked);
  });

  it("types Create Scene Layer's Layer as the picked asset's Scene Layer class, else a plain Scene Layer", () => {
    expect(outputType("scene-layer.create", "out", { "default:asset": "guid-hud" })).toEqual(object("SceneLayer:guid-hud"));
    expect(outputType("scene-layer.create", "out", { "default:asset": " guid-hud " })).toEqual(object("SceneLayer:guid-hud"));
    expect(outputType("scene-layer.create", "out", {})).toEqual(object("SceneLayer"));
    expect(outputType("scene-layer.create", "out", { "default:asset": "  " })).toEqual(object("SceneLayer"));
  });

  it("keeps each selector pin's declared Class whatever is picked, and lists exactly the nodes that narrow", () => {
    expect([...SELECTOR_TYPED_OUTPUT_NODES.keys()].sort()).toEqual(
      [...CLASS_CASES.map((entry) => entry.typeId), "scene-layer.create"].sort(),
    );
    for (const [typeId, selector] of SELECTOR_TYPED_OUTPUT_NODES) {
      const pins = registry.get(typeId)!.pins({ [`default:${selector.pinId}`]: "Hero" });
      const input = pins.find((entry) => entry.id === selector.pinId && entry.direction === "in");
      expect(input?.type, typeId).toEqual(
        selector.selector === "sceneLayerAsset"
          ? { kind: "assetRef", assetType: "SceneLayer" }
          : selector.selector === "object"
            ? { kind: "objectRef", classId: selector.baseClassId }
            : { kind: "classRef", classId: selector.baseClassId },
      );
    }
  });
});
