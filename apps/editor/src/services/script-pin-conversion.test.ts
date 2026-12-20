import { describe, expect, it, vi } from "vitest";
import { engineParentOf } from "@haptic/editor-kit";
import type { SerializedPin } from "@haptic/graph-ui";
import { classHierarchyFromParentOf } from "./graph-class-symbols";
import { scriptCatalogPaletteNode } from "./script-palette";
import { scriptPinConversion } from "./script-pin-conversion";

const USER_PARENTS: Record<string, string> = {
  "Class:pawn": "Actor",
  "Class:grand-pawn": "Class:pawn",
  "Class:mesh": "MeshComponent",
  "Class:mover": "MovementComponent",
};
const hierarchy = classHierarchyFromParentOf((id) => USER_PARENTS[id] ?? engineParentOf(id));

function reference(classId: string): SerializedPin {
  return { id: "ref", name: "Ref", kind: "data", direction: "out", type: { kind: "objectRef", classId } };
}

function input(type: SerializedPin["type"]): SerializedPin {
  return { id: "value", name: "Value", kind: "data", direction: "in", type };
}

const convert = () => scriptPinConversion({ hierarchy, paletteNodeFor: (nodeType) => scriptCatalogPaletteNode(nodeType) });

describe("scriptPinConversion", () => {
  it.each([
    ["Actor", "vec3", "transform.getLocation", "target", "out", "Convert to Vector3"],
    ["Actor", "rotator", "transform.getRotation", "target", "out", "Convert to Rotator"],
    ["Actor", "transform", "transform.get", "target", "out", "Convert to Transform"],
    ["Actor", "string", "actor.getName", "target", "out", "Convert to String"],
    ["Class:grand-pawn", "vec3", "transform.getLocation", "target", "out", "Convert to Vector3"],
    ["MeshComponent", "vec3", "transform.getComponentWorldLocation", "target", "out", "Convert to Vector3"],
    ["MeshComponent", "rotator", "transform.getComponentWorldRotation", "target", "out", "Convert to Rotator"],
    ["MeshComponent", "transform", "transform.getComponentWorldTransform", "target", "out", "Convert to Transform"],
    ["MeshComponent", "string", "object.getDisplayName", "object", "name", "Convert to String"],
    ["Class:mesh", "transform", "transform.getComponentWorldTransform", "target", "out", "Convert to Transform"],
    ["MovementComponent", "string", "object.getDisplayName", "object", "name", "Convert to String"],
  ])("converts %s into a %s input with %s", (classId, kind, nodeType, inPinId, outPinId, label) => {
    const conversion = convert()(reference(classId), input({ kind }));
    expect(conversion).toMatchObject({ label, inPinId, outPinId, paletteNode: { id: nodeType } });
    // The converter is the catalog node Add Node adds, and its pins carry the wire through.
    expect(conversion!.paletteNode).toEqual(scriptCatalogPaletteNode(nodeType));
    const pins = conversion!.paletteNode.pins ?? [];
    expect(pins.find((pin) => pin.id === inPinId)).toMatchObject({ direction: "in", type: { kind: "objectRef" } });
    expect(pins.find((pin) => pin.id === outPinId)).toMatchObject({ direction: "out", type: { kind } });
  });

  it("converts a Palette Color into a Color input with Get Palette Color, and never a Color into a Palette Color", () => {
    const paletteColor: SerializedPin = { ...reference("Actor"), type: { kind: "paletteColor" } };
    const conversion = convert()(paletteColor, input({ kind: "color" }));
    expect(conversion).toMatchObject({ label: "Convert to Color", inPinId: "value", outPinId: "color", paletteNode: { id: "colorPalettes.getColor" } });
    const pins = conversion!.paletteNode.pins ?? [];
    expect(pins.find((pin) => pin.id === "value")).toMatchObject({ direction: "in", type: { kind: "paletteColor" } });
    expect(pins.find((pin) => pin.id === "color")).toMatchObject({ direction: "out", type: { kind: "color" } });
    expect(convert()({ ...paletteColor, type: { kind: "color" } }, input({ kind: "paletteColor" }))).toBeNull();
  });

  it("converts a Texture into a Sprite input with Convert to Sprite, and nothing else into or out of a Sprite", () => {
    const texture: SerializedPin = { ...reference("Actor"), type: { kind: "assetRef", assetType: "Texture" } };
    const conversion = convert()(texture, input({ kind: "assetRef", assetType: "Sprite" }));
    expect(conversion).toMatchObject({ label: "Convert to Sprite", inPinId: "texture", outPinId: "sprite", paletteNode: { id: "render.convertToSprite" } });
    const pins = conversion!.paletteNode.pins ?? [];
    expect(pins.find((pin) => pin.id === "texture")).toMatchObject({ direction: "in", type: { kind: "assetRef", assetType: "Texture" } });
    expect(pins.find((pin) => pin.id === "sprite")).toMatchObject({ direction: "out", type: { kind: "assetRef", assetType: "Sprite" } });
    expect(convert()({ ...texture, type: { kind: "assetRef", assetType: "RenderTargetTexture" } }, input({ kind: "assetRef", assetType: "Sprite" }))).toBeNull();
    expect(convert()(texture, input({ kind: "assetRef", assetType: "Material" }))).toBeNull();
    expect(convert()({ ...texture, type: { kind: "assetRef", assetType: "Sprite" } }, input({ kind: "assetRef", assetType: "Texture" }))).toBeNull();
  });

  it.each([
    ["int", "string", "literal.toStringInt", "Convert to String"],
    ["float", "string", "literal.toStringFloat", "Convert to String"],
    ["bool", "string", "literal.toStringBool", "Convert to String"],
    ["vec2", "string", "literal.toStringVec2", "Convert to String"],
    ["vec3", "string", "literal.toStringVec3", "Convert to String"],
    ["vec4", "string", "literal.toStringVec4", "Convert to String"],
    ["rotator", "string", "literal.toStringRotator", "Convert to String"],
    ["color", "string", "literal.toStringColor", "Convert to String"],
    ["vec2", "vec3", "vector.vec2ToVec3", "Convert to Vector3"],
    ["vec3", "vec2", "vector.vec3ToVec2", "Convert to Vector2"],
  ])("converts a %s into a %s input with %s", (sourceKind, targetKind, nodeType, label) => {
    const source: SerializedPin = { ...reference("Actor"), type: { kind: sourceKind } };
    const conversion = convert()(source, input({ kind: targetKind }));
    expect(conversion).toMatchObject({ label, inPinId: "in", outPinId: "out", paletteNode: { id: nodeType } });
    expect(conversion!.paletteNode).toEqual(scriptCatalogPaletteNode(nodeType));
    const pins = conversion!.paletteNode.pins ?? [];
    expect(pins.find((pin) => pin.id === "in")).toMatchObject({ direction: "in", type: { kind: sourceKind } });
    expect(pins.find((pin) => pin.id === "out")).toMatchObject({ direction: "out", type: { kind: targetKind } });
  });

  it.each([
    ["int", "bool"],
    ["float", "objectRef"],
    ["string", "int"],
    ["string", "float"],
    ["quat", "string"],
    ["transform", "string"],
    ["vec4", "vec3"],
    ["vec2", "vec4"],
    ["rotator", "vec3"],
  ])("keeps refusing a %s wire on a %s input", (sourceKind, targetKind) => {
    const source: SerializedPin = { ...reference("Actor"), type: { kind: sourceKind } };
    const target = targetKind === "objectRef" ? input({ kind: "objectRef", classId: "MeshComponent" }) : input({ kind: targetKind });
    expect(convert()(source, target)).toBeNull();
  });

  it.each([
    ["MovementComponent", "vec3"],
    ["SaveGameComponent", "rotator"],
    ["Class:mover", "vec3"],
  ])("gives transform-less %s no %s conversion", (classId, kind) => {
    expect(convert()(reference(classId), input({ kind }))).toBeNull();
  });

  it.each<[string, SerializedPin, SerializedPin]>([
    ["a float source", { ...reference("Actor"), type: { kind: "float" } }, input({ kind: "vec3" })],
    ["a class reference", { ...reference("Actor"), type: { kind: "classRef", classId: "Actor" } }, input({ kind: "vec3" })],
    ["a reference that is neither an Actor nor a component", reference("Object"), input({ kind: "vec3" })],
    ["a Float input", reference("Actor"), input({ kind: "float" })],
    ["an Object input", reference("Actor"), input({ kind: "objectRef", classId: "Actor" })],
    ["a Vector3 Array input", reference("Actor"), input({ kind: "array", element: { kind: "vec3" } })],
    ["a wildcard input", reference("Actor"), input({ kind: "resolvingWildcard", group: "T" })],
  ])("converts nothing for %s", (_case, source, target) => {
    expect(convert()(source, target)).toBeNull();
  });

  it("builds each converter's row once and reuses it", () => {
    const paletteNodeFor = vi.fn((nodeType: string) => scriptCatalogPaletteNode(nodeType));
    const conversion = scriptPinConversion({ hierarchy, paletteNodeFor });
    const first = conversion(reference("Actor"), input({ kind: "vec3" }));
    const second = conversion(reference("Class:pawn"), input({ kind: "vec3" }));
    expect(second!.paletteNode).toBe(first!.paletteNode);
    conversion(reference("Actor"), input({ kind: "string" }));
    expect(paletteNodeFor.mock.calls.map(([nodeType]) => nodeType)).toEqual(["transform.getLocation", "actor.getName"]);
  });
});
