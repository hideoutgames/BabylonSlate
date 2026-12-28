import { describe, expect, it } from "vitest";
import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import { gltfByNumbers } from "@haptic/assets/test-support/gltf-by-numbers";
import { createTestEngine } from "./test-support/test-engine";
import { captureGlbBlueprint } from "./glb-geometry-handover";
import { loadModelContainer, modelMaterialIndexOf } from "./model-container";

const RED_TO_BLUE = [1, 0, 0, 0, 1, 0, 0, 0, 1];

describe("glTF vertex colors", () => {
  it("gives every mesh of a colored Material four components, white where the file has none", async () => {
    // One Material draws a mesh with VEC3 colors, one with normalized VEC4 bytes and one with none; another draws no color at all.
    const primitive = (material: number, color?: number) => ({ material, attributes: { POSITION: 0, NORMAL: 1, ...(color === undefined ? {} : { COLOR_0: color }) } });
    const bytes = gltfByNumbers({
      nodes: [{ mesh: 0 }],
      materials: [{}, {}],
      meshes: [{ primitives: [primitive(0, 2), primitive(0, 3), primitive(0), primitive(1)] }],
    }, [
      { values: [0, 0, 0, 1, 0, 0, 0, 1, 0], size: 3 },
      { values: [0, 0, 1, 0, 0, 1, 0, 0, 1], size: 3 },
      { values: RED_TO_BLUE, size: 3 },
      { values: Uint8Array.from([255, 0, 0, 51, 0, 255, 0, 51, 0, 0, 255, 51]), size: 4, normalized: true },
    ]);
    const { scene, engine } = createTestEngine();
    try {
      const container = await loadModelContainer(scene, bytes, "colors.glb");
      const drawn = container.meshes.filter((mesh) => mesh.getTotalVertices() > 0);
      const colors = drawn.map((mesh) => mesh.getVerticesData(VertexBuffer.ColorKind));
      const close = (values: number[]) => values.map((value) => expect.closeTo(value, 5));
      expect(drawn.map(modelMaterialIndexOf)).toEqual([0, 0, 0, 1]);
      expect(colors.map((entry) => entry && Array.from(entry))).toEqual([
        [1, 0, 0, 1, 0, 1, 0, 1, 0, 0, 1, 1],
        close([1, 0, 0, 0.2, 0, 1, 0, 0.2, 0, 0, 1, 0.2]),
        Array(12).fill(1),
        null,
      ]);
      // The Material's graph says what alpha does: an opaque one ignores it.
      expect(drawn.some((mesh) => mesh.hasVertexAlpha)).toBe(false);
      // Play rebuilds a static Model from the editor's copy, which reads colors four at a time.
      expect(captureGlbBlueprint(container)!.geometries.map(({ colors: kept }) => kept?.length)).toEqual([12, 12, 12, undefined]);
      container.dispose();
    } finally {
      scene.dispose();
      engine.dispose();
    }
  });
});
