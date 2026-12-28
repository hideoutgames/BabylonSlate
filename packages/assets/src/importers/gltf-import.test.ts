import { describe, expect, it } from "vitest";
import type { MaterialDocument } from "@haptic/shader-graph";
import { gltfByNumbers, type GltfNumbers } from "../test-support/gltf-by-numbers";
import { importModel } from "./model";

const TRIANGLE: GltfNumbers = { values: [0, 0, 0, 1, 0, 0, 0, 1, 0], size: 3 };

const importFile = (json: Record<string, unknown>, accessors: GltfNumbers[]) =>
  importModel(gltfByNumbers(json, accessors), { fileName: "Thing.glb", existingGuids: new Set() });

describe("importing a glTF file", () => {
  it("draws the vertex colors of a file that has no materials", async () => {
    const colorSource = async (attributes: Record<string, number>) => {
      const results = await importFile({ nodes: [{ mesh: 0 }], meshes: [{ primitives: [{ attributes }] }] }, [TRIANGLE, { values: [1, 0, 0, 0, 1, 0, 0, 0, 1], size: 3 }]);
      const material = results.find((result) => result.type === "Material")!.payload as unknown as MaterialDocument;
      const edge = material.edges.find((entry) => entry.targetPinId === "baseColor")!;
      return [material.nodes.find((node) => node.id === edge.sourceNodeId)!.type, edge.sourcePinId];
    };
    expect(await colorSource({ POSITION: 0, COLOR_0: 1 })).toEqual(["input.vertexColor", "rgb"]);
    expect(await colorSource({ POSITION: 0 })).toEqual(["const.color", "out"]);
  });
});
