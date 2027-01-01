import { describe, expect, it } from "vitest";
import { createDefaultMaterialDocument, type MaterialDocument } from "./document";
import { lowerMaterialDocument } from "./lower";
import { setMaterialPinType } from "./pin-defaults";
import { createTypeResolver } from "./resolve";
import { validateMaterialDocument } from "./validate";

/** A Material whose Append Vectors join, in turn, what each names; the last one feeds Base Color. */
function appending(...joins: Array<Partial<Record<"a" | "b", string>>>): MaterialDocument {
  const doc = createDefaultMaterialDocument("Append");
  doc.edges = [];
  const add = (id: string, type: string, properties = {}) => doc.nodes.push({ id, type, position: { x: 0, y: 0 }, properties });
  const wire = (source: string, target: string, pin: string) => doc.edges.push({ id: `${source}-${target}-${pin}`, sourceNodeId: source, sourcePinId: "out", targetNodeId: target, targetPinId: pin });
  add("two", "const.vec2", { value: [0.1, 0.2] });
  add("three", "const.vec3", { value: [0.3, 0.4, 0.5] });
  joins.forEach((pins, index) => {
    add(`join${index}`, "vector.append");
    for (const [pin, source] of Object.entries(pins)) wire(source, `join${index}`, pin);
  });
  wire(`join${joins.length - 1}`, "output", "baseColor");
  return doc;
}
const typesOf = (doc: MaterialDocument, id: string) => {
  const resolver = createTypeResolver(doc);
  return [resolver.inputType(id, "a"), resolver.inputType(id, "b"), resolver.outputType(id, "out")];
};

describe("Append Vector", () => {
  it("is as wide as its inputs together, each kept at its own width", () => {
    expect(typesOf(appending({}), "join0")).toEqual(["float", "float", "vec2"]);
    expect(typesOf(appending({ a: "two" }), "join0")).toEqual(["vec2", "float", "vec3"]);
    expect(typesOf(appending({ a: "two", b: "two" }), "join0")).toEqual(["vec2", "vec2", "vec4"]);
    const chained = appending({}, { a: "join0" }, { a: "join1" });
    expect(typesOf(chained, "join2")).toEqual(["vec3", "float", "vec4"]);
    expect(validateMaterialDocument(chained).filter((entry) => entry.severity === "error")).toEqual([]);
  });

  it("takes an unwired pin at the type Convert Pin gives it", () => {
    const doc = setMaterialPinType(appending({ a: "two" }), "join0", "b", "vec2")!;
    doc.nodes.find((node) => node.id === "join0")!.properties["default:b"] = [0.7, 0.8];
    expect(typesOf(doc, "join0")).toEqual(["vec2", "vec2", "vec4"]);
    const plan = lowerMaterialDocument(doc);
    expect(plan.ok && plan.plan.operations.find((operation) => operation.id === "join0")).toMatchObject({
      resolvedType: "vec4", inputs: { b: { kind: "constant", type: "vec2", value: [0.7, 0.8] } }, properties: { widths: ["vec2", "vec2"] },
    });
  });

  it("reports more than four channels", () => {
    expect(validateMaterialDocument(appending({ a: "three", b: "two" }))).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: "material.appendVector", nodeId: "join0", message: expect.stringContaining("joins 5 channels") }),
    ]));
  });

  it("resolves in a loop, which is reported as one", () => {
    const doc = appending({}, { a: "join0" });
    doc.edges.push({ id: "back", sourceNodeId: "join1", sourcePinId: "out", targetNodeId: "join0", targetPinId: "a" });
    expect(typesOf(doc, "join1")[2]).toMatch(/^vec/);
    expect(validateMaterialDocument(doc).map((entry) => entry.code)).toContain("material.cycle");
  });
});
