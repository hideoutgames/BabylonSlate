import { describe, expect, it, vi } from "vitest";
import type { NestedMenuItem } from "@haptic/editor-kit";
import { createDefaultMaterialDocument, newCustomGlslProperties, type MaterialDocument } from "@haptic/shader-graph";
import { materialPinMenuItems } from "./material-pin-menu";

/** A Material with Multiply (A wired from Base Color, B unwired), a Custom GLSL node and Degrees To Radians. */
function material(multiply: Record<string, unknown> = {}): MaterialDocument {
  const doc = createDefaultMaterialDocument();
  doc.nodes.push(
    { id: "mul", type: "math.multiply", position: { x: 0, y: 0 }, properties: multiply },
    { id: "glsl", type: "custom.glsl", position: { x: 0, y: 0 }, properties: newCustomGlslProperties() },
    { id: "radians", type: "math.radians", position: { x: 0, y: 0 }, properties: {} },
  );
  doc.edges.push({ id: "color-mul", sourceNodeId: "baseColor", sourcePinId: "out", targetNodeId: "mul", targetPinId: "a" });
  return doc;
}

/** The Convert Pin radio group: its choices, the checked one, and its pick. */
function convertChoices(items: NestedMenuItem[]) {
  expect(items.map((item) => item.id)).toEqual(["convert-pin"]);
  const submenu = items[0]!;
  if (submenu.type !== "submenu") throw new Error("Convert Pin is a submenu");
  expect(submenu).toMatchObject({ label: "Convert Pin", testId: "material-pin-convert" });
  const group = submenu.items[0];
  if (group?.type !== "radio-group") throw new Error("Convert Pin holds one radio group");
  return {
    choices: group.items.map((item) => [item.label, item.testId]),
    current: group.value,
    closeOnClick: group.closeOnClick,
    choose: group.onValueChange,
  };
}

describe("materialPinMenuItems", () => {
  it("offers Float to Vector4 on an unwired generic input, its own type checked", () => {
    const convert = convertChoices(materialPinMenuItems(material({ "pinType:b": "vec2" }), "mul", "b", vi.fn()));
    expect(convert.choices).toEqual([
      ["Float", "material-pin-convert-float"],
      ["Vector2", "material-pin-convert-vec2"],
      ["Vector3", "material-pin-convert-vec3"],
      ["Vector4", "material-pin-convert-vec4"],
    ]);
    expect(convert.current).toBe("vec2");
    expect(convert.closeOnClick).toBe(true);
    expect(convertChoices(materialPinMenuItems(material(), "radians", "value", vi.fn())).current).toBe("float");
  });

  it("commits one document with the pin converted and its default re-expressed, wires untouched", () => {
    const doc = material({ "default:b": [2] });
    const commit = vi.fn();
    convertChoices(materialPinMenuItems(doc, "mul", "b", commit)).choose("vec3");
    expect(commit).toHaveBeenCalledTimes(1);
    const next = commit.mock.calls[0]![0] as MaterialDocument;
    expect(next.nodes.find((node) => node.id === "mul")?.properties).toEqual({ "pinType:b": "vec3", "default:b": [2, 2, 2] });
    expect(next.edges).toBe(doc.edges);
  });

  it("commits nothing when the checked type is picked again", () => {
    const commit = vi.fn();
    convertChoices(materialPinMenuItems(material({ "pinType:b": "vec3" }), "mul", "b", commit)).choose("vec3");
    expect(commit).not.toHaveBeenCalled();
  });

  it.each([
    ["a wired input", "mul", "a"],
    ["an output", "mul", "out"],
    ["a declared Custom GLSL input", "glsl", "a"],
    ["a declared Material Output input", "output", "roughness"],
    ["a missing node", "gone", "b"],
  ])("offers nothing on %s", (_label, nodeId, pinId) => {
    expect(materialPinMenuItems(material(), nodeId, pinId, vi.fn())).toEqual([]);
  });
});
