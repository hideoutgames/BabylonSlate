import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import { isUnlitMaterial } from "./unlit-material";
import { unlitBinding } from "./unlit-material-blocks";
import type { IFontData } from "@babylonjs/core/Meshes/Builders/textBuilder";
import { PolygonMeshBuilder } from "@babylonjs/core/Meshes/polygonMesh";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createActor, createDefaultScene, createText3DComponent } from "@haptic/core";
import { createTestEngine } from "./test-support/test-engine";
import { bundledAsciiTypeFace } from "./default-typeface";
import {
  actorVisualFingerprint,
  applySceneToBabylonScene,
  editorMeshName,
} from "./scene-loader";
import { createText3DMesh, resolveText3DFontData } from "./text3d-mesh";

function clockwiseRect(x0: number, y0: number, x1: number, y1: number): string {
  return `m ${x0} ${y1} l ${x0} ${y0} l ${x1} ${y0} l ${x1} ${y1} l ${x0} ${y1} `;
}

const TEXT3D_TEST_FONTFACE_T: IFontData = {
  resolution: 1000,
  underlineThickness: 50,
  boundingBox: { yMin: 0, yMax: 700 },
  glyphs: {
    T: {
      ha: 600,
      o: [
        clockwiseRect(50, 600, 550, 700),
        clockwiseRect(250, 0, 350, 600),
      ]
        .join("")
        .trimEnd(),
    },
    " ": { ha: 300, o: "" },
  },
};

// Outer contours wind clockwise in Y-up font space; holes wind the other way.
function outerRect(x0: number, y0: number, x1: number, y1: number): string {
  return `m ${x0} ${y0} l ${x0} ${y1} l ${x1} ${y1} l ${x1} ${y0} `;
}

function holeRect(x0: number, y0: number, x1: number, y1: number): string {
  return `m ${x0} ${y0} l ${x1} ${y0} l ${x1} ${y1} l ${x0} ${y1} `;
}

function triangleArea(mesh: Mesh): number {
  const positions = mesh.getVerticesData(VertexBuffer.PositionKind)!;
  const indices = mesh.getIndices()!;
  let area = 0;
  for (let i = 0; i < indices.length; i += 3) {
    const [a, b, c] = [indices[i]! * 3, indices[i + 1]! * 3, indices[i + 2]! * 3];
    const ux = positions[b]! - positions[a]!;
    const uy = positions[b + 1]! - positions[a + 1]!;
    const uz = positions[b + 2]! - positions[a + 2]!;
    const vx = positions[c]! - positions[a]!;
    const vy = positions[c + 1]! - positions[a + 1]!;
    const vz = positions[c + 2]! - positions[a + 2]!;
    area += Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2;
  }
  return area;
}

describe("3D Text mesh", () => {
  const handles: Array<{ engine: { dispose: () => void }; scene: { dispose: () => void } }> =
    [];

  afterEach(() => {
    while (handles.length > 0) {
      const handle = handles.pop();
      handle?.scene.dispose();
      handle?.engine.dispose();
    }
  });

  it("builds a flat T glyph with one unlit two-sided material", () => {
    const handle = createTestEngine();
    handles.push(handle);
    const mesh = createText3DMesh(handle.scene, "letter-t", {
      text: "T",
      size: 1,
      color: [1, 0, 0],
      fontAssetGuid: "font-t",
      alignment: "left",
    }, {
      fontFacetypeBytes: new Map([
        ["font-t", new TextEncoder().encode(JSON.stringify(TEXT3D_TEST_FONTFACE_T))],
      ]),
    });
    expect(mesh).toBeInstanceOf(Mesh);
    expect((mesh.metadata as { text3d?: boolean }).text3d).toBe(true);
    expect(mesh.subMeshes).toHaveLength(1);
    const positions = mesh.getVerticesData(VertexBuffer.PositionKind);
    expect(positions).not.toBeNull();
    const zs = new Set<number>();
    for (let i = 2; i < positions!.length; i += 3) {
      zs.add(Number(positions![i]!.toFixed(5)));
    }
    expect(zs.size).toBe(1);
    const indices = mesh.getIndices();
    expect(indices).not.toBeNull();
    expect(indices!.length).toBe(12);
    expect(isUnlitMaterial(mesh.material)).toBe(true);
    expect(mesh.material!.backFaceCulling).toBe(false);
    expect(unlitBinding(mesh)).toMatchObject({ color: [1, 0, 0], texture: null });
  });

  it("builds bundled T with at most four triangles", () => {
    const handle = createTestEngine();
    handles.push(handle);
    const mesh = createText3DMesh(handle.scene, "bundled-t", {
      text: "T",
      size: 1,
      color: [1, 1, 1],
      fontAssetGuid: null,
      alignment: "left",
    });
    const indices = mesh.getIndices();
    expect(indices).not.toBeNull();
    expect(indices!.length).toBeLessThanOrEqual(12);
  });

  it("keeps a later contour's hole when the first contour has none", () => {
    const handle = createTestEngine();
    handles.push(handle);
    const font: IFontData = {
      resolution: 1000,
      underlineThickness: 50,
      boundingBox: { yMin: 0, yMax: 700 },
      glyphs: {
        I: {
          ha: 700,
          o: [
            outerRect(0, 0, 100, 700),
            outerRect(200, 0, 600, 700),
            holeRect(300, 200, 500, 500),
          ]
            .join("")
            .trimEnd(),
        },
      },
    };
    const mesh = createText3DMesh(handle.scene, "bar-and-ring", {
      text: "I",
      size: 1,
      fontAssetGuid: "font-ring",
      alignment: "left",
    }, {
      fontFacetypeBytes: new Map([
        ["font-ring", new TextEncoder().encode(JSON.stringify(font))],
      ]),
    });
    // Bar 0.07 plus ring 0.28 minus its 0.06 counter.
    expect(triangleArea(mesh)).toBeCloseTo(0.29, 5);
  });

  it("falls back to a plane when no glyph paths exist", () => {
    const handle = createTestEngine();
    handles.push(handle);
    const mesh = createText3DMesh(handle.scene, "blank", {
      text: " ",
      size: 2,
      color: [1, 1, 1],
      fontAssetGuid: "font-t",
      alignment: "left",
    }, {
      fontFacetypeBytes: new Map([
        ["font-t", new TextEncoder().encode(JSON.stringify(TEXT3D_TEST_FONTFACE_T))],
      ]),
    });
    expect((mesh.metadata as { text3d?: boolean }).text3d).toBe(true);
    expect(mesh.subMeshes).toHaveLength(1);
    const indices = mesh.getIndices();
    expect(indices).not.toBeNull();
    expect(indices!.length).toBe(6);
    expect(isUnlitMaterial(mesh.material)).toBe(true);
    expect(mesh.material!.backFaceCulling).toBe(false);
  });

  it("uses the bundled ASCII TypeFace when no Font facetype is present", () => {
    expect(bundledAsciiTypeFace.glyphs.T).toBeDefined();
    expect(bundledAsciiTypeFace.glyphs.e).toBeDefined();
    expect(bundledAsciiTypeFace.glyphs.x).toBeDefined();
    expect(bundledAsciiTypeFace.glyphs.t).toBeDefined();
    const resolved = resolveText3DFontData(
      {
        text: "Text",
        size: 1,
        color: [1, 1, 1],
        fontAssetGuid: "missing",
        alignment: "left",
      },
      { fontFacetypeBytes: new Map() },
    );
    expect(resolved.bundled).toBe(true);
  });

  it("prefers a Font facetype chunk over the bundled TypeFace", () => {
    const bytes = new TextEncoder().encode(JSON.stringify(TEXT3D_TEST_FONTFACE_T));
    const properties = {
      text: "T",
      size: 1,
      color: [1, 1, 1] as [number, number, number],
      fontAssetGuid: "font-1",
      alignment: "left" as const,
    };
    const assets = { fontFacetypeBytes: new Map([["font-1", bytes]]) };
    const resolved = resolveText3DFontData(properties, assets);
    expect(resolved.bundled).toBe(false);
    expect(resolved.font.glyphs.T?.ha).toBe(600);
    // Rebuilds from the same cached chunk reuse its parsed TypeFace.
    expect(resolveText3DFontData(properties, assets).font).toBe(resolved.font);
    // An edited Font installs a new chunk under the same guid.
    const edited = new TextEncoder().encode(JSON.stringify({
      ...TEXT3D_TEST_FONTFACE_T,
      glyphs: { ...TEXT3D_TEST_FONTFACE_T.glyphs, T: { ...TEXT3D_TEST_FONTFACE_T.glyphs.T, ha: 700 } },
    }));
    const reloaded = { fontFacetypeBytes: new Map([["font-1", edited]]) };
    expect(resolveText3DFontData(properties, reloaded).font.glyphs.T?.ha).toBe(700);
  });

  it("builds an editor mesh for Text3DComponent and fingerprints text edits", () => {
    const handle = createTestEngine();
    handles.push(handle);
    const actor = createActor("label", "Label", {
      components: [createText3DComponent("text-comp")],
    });
    const sceneData = { ...createDefaultScene(), actors: [actor] };
    applySceneToBabylonScene(handle.scene, sceneData);
    const mesh = handle.scene.getMeshByName(editorMeshName("label"));
    expect(mesh).not.toBeNull();
    expect((mesh?.metadata as { text3d?: boolean } | null)?.text3d).toBe(true);
    const before = actorVisualFingerprint(actor);
    actor.components[0]!.properties.text = "Hi";
    expect(actorVisualFingerprint(actor)).not.toBe(before);
    actor.components[0]!.properties.alignment = "right";
    expect(actorVisualFingerprint(actor)).not.toBe(
      actorVisualFingerprint({
        ...actor,
        components: [
          {
            ...actor.components[0]!,
            properties: { ...actor.components[0]!.properties, alignment: "left" },
          },
        ],
      }),
    );
  });

  it("keeps the bottom line at the origin and extra lines above", () => {
    const handle = createTestEngine();
    handles.push(handle);
    const assets = {
      fontFacetypeBytes: new Map([
        ["font-t", new TextEncoder().encode(JSON.stringify(TEXT3D_TEST_FONTFACE_T))],
      ]),
    };
    const single = createText3DMesh(
      handle.scene,
      "one-line",
      { text: "T", size: 1, fontAssetGuid: "font-t", alignment: "left" },
      assets,
    );
    const stacked = createText3DMesh(
      handle.scene,
      "two-line",
      { text: "T\nT", size: 1, fontAssetGuid: "font-t", alignment: "left" },
      assets,
    );
    const crlf = createText3DMesh(
      handle.scene,
      "crlf",
      { text: "T\r\nT", size: 1, fontAssetGuid: "font-t", alignment: "left" },
      assets,
    );
    single.refreshBoundingInfo();
    stacked.refreshBoundingInfo();
    crlf.refreshBoundingInfo();
    const singleBox = single.getBoundingInfo().boundingBox;
    const stackedBox = stacked.getBoundingInfo().boundingBox;
    const crlfBox = crlf.getBoundingInfo().boundingBox;
    expect(stackedBox.minimum.y).toBeCloseTo(singleBox.minimum.y, 4);
    expect(stackedBox.maximum.y).toBeGreaterThan(singleBox.maximum.y + 0.2);
    expect(crlfBox.maximum.y).toBeCloseTo(stackedBox.maximum.y, 4);
    expect(crlfBox.maximum.x - crlfBox.minimum.x).toBeCloseTo(
      stackedBox.maximum.x - stackedBox.minimum.x,
      4,
    );
  });

  it("anchors the block left, center, or right on X with a bottom pivot", () => {
    const handle = createTestEngine();
    handles.push(handle);
    const assets = {
      fontFacetypeBytes: new Map([
        ["font-t", new TextEncoder().encode(JSON.stringify(TEXT3D_TEST_FONTFACE_T))],
      ]),
    };
    const left = createText3DMesh(
      handle.scene,
      "align-left",
      { text: "T", size: 1, fontAssetGuid: "font-t", alignment: "left" },
      assets,
    );
    const center = createText3DMesh(
      handle.scene,
      "align-center",
      { text: "T", size: 1, fontAssetGuid: "font-t", alignment: "center" },
      assets,
    );
    const right = createText3DMesh(
      handle.scene,
      "align-right",
      { text: "T", size: 1, fontAssetGuid: "font-t", alignment: "right" },
      assets,
    );
    left.refreshBoundingInfo();
    center.refreshBoundingInfo();
    right.refreshBoundingInfo();
    const leftBox = left.getBoundingInfo().boundingBox;
    const centerBox = center.getBoundingInfo().boundingBox;
    const rightBox = right.getBoundingInfo().boundingBox;
    expect(leftBox.minimum.x).toBeCloseTo(0, 4);
    expect((centerBox.minimum.x + centerBox.maximum.x) / 2).toBeCloseTo(0, 4);
    expect(rightBox.maximum.x).toBeCloseTo(0, 4);
    expect(leftBox.minimum.y).toBeCloseTo(centerBox.minimum.y, 4);
    expect(rightBox.minimum.y).toBeCloseTo(centerBox.minimum.y, 4);
  });

  it.each([["left", [[0, 0.5], [0, 1.1]]], ["center", [[-0.25, 0.25], [-0.55, 0.55]]], ["right", [[-0.5, 0], [-1.1, 0]]]] as const)("aligns every line of a block by itself: %s", (alignment, expected) => {
    const handle = createTestEngine();
    handles.push(handle);
    // A T draws 0.5 wide and advances 0.6; an empty line and one of spaces draw nothing.
    const mesh = createText3DMesh(handle.scene, "lines", { text: "T\n\n  \nTT", size: 1, fontAssetGuid: "font-t", alignment },
      { fontFacetypeBytes: new Map([["font-t", new TextEncoder().encode(JSON.stringify(TEXT3D_TEST_FONTFACE_T))]]) });
    const at = mesh.getVerticesData(VertexBuffer.PositionKind)!, middle = Math.max(...at.filter((_, i) => i % 3 === 1)) / 2;
    const extent = (upper: boolean) => { const xs: number[] = []; for (let i = 0; i < at.length; i += 3) if (at[i + 1]! > middle === upper) xs.push(at[i]!); return [Math.min(...xs), Math.max(...xs)].map((x) => Number(x.toFixed(4)) + 0); };
    expect([extent(true), extent(false)]).toEqual(expected);
  });

  // Zone labels: once every letter of every text was triangulated as a mesh of its own, with buffers on the GPU, then merged.
  it("triangulates each character once per font and makes no mesh but the text's own", () => {
    const handle = createTestEngine();
    handles.push(handle);
    const triangulated = vi.spyOn(PolygonMeshBuilder.prototype, "buildVertexData");
    const assets = { fontFacetypeBytes: new Map([["font-t", new TextEncoder().encode(JSON.stringify(TEXT3D_TEST_FONTFACE_T))]]) };
    const make = (text: string, size: number) =>
      createText3DMesh(handle.scene, text, { text, size, fontAssetGuid: "font-t", alignment: "left" }, assets);
    try {
      const long = make("TTTT\nT TT", 2);
      // The font's T is two contours.
      expect(triangulated).toHaveBeenCalledTimes(2);
      const short = make("TT", 5);
      expect(triangulated).toHaveBeenCalledTimes(2);
      expect(handle.scene.meshes).toEqual([long, short]);
      expect(long.getTotalIndices()).toBe(7 * 12);
      // Advance 600 of 1000 units at size 2: the fourth T of the line ends at 3 x 1.2 + 1.1, less the first's 0.1 margin.
      long.refreshBoundingInfo();
      expect(long.getBoundingInfo().boundingBox.maximum.x).toBeCloseTo(3 * 1.2 + 1.1 - 0.1, 5);
      // Two lines of cap height 1.4, one line height (750 units) apart.
      expect(long.getBoundingInfo().boundingBox.extendSize.y * 2).toBeCloseTo(1.4 + 1.5, 5);
    } finally {
      triangulated.mockRestore();
    }
  });

  it("reuses cached CPU geometry across separate Scenes with identical bounds and counts", () => {
    const firstHandle = createTestEngine();
    const secondHandle = createTestEngine();
    handles.push(firstHandle, secondHandle);
    const bytes = new TextEncoder().encode(JSON.stringify(TEXT3D_TEST_FONTFACE_T));
    const assets = { fontFacetypeBytes: new Map([["font-t", bytes]]) };
    const first = createText3DMesh(
      firstHandle.scene,
      "cached-first",
      { text: "T", size: 1.5, fontAssetGuid: "font-t", alignment: "center" },
      assets,
    );
    const second = createText3DMesh(
      secondHandle.scene,
      "cached-second",
      { text: "T", size: 1.5, fontAssetGuid: "font-t", alignment: "center" },
      assets,
    );
    first.refreshBoundingInfo();
    second.refreshBoundingInfo();
    expect(second.getTotalVertices()).toBe(first.getTotalVertices());
    expect(second.getTotalIndices()).toBe(first.getTotalIndices());
    const boxA = first.getBoundingInfo().boundingBox;
    const boxB = second.getBoundingInfo().boundingBox;
    expect(boxB.minimum.x).toBeCloseTo(boxA.minimum.x, 5);
    expect(boxB.maximum.x).toBeCloseTo(boxA.maximum.x, 5);
    expect(boxB.minimum.y).toBeCloseTo(boxA.minimum.y, 5);
    expect(boxB.maximum.y).toBeCloseTo(boxA.maximum.y, 5);
    // Disposing the first Scene must not disturb the second Scene's independent GPU buffers.
    firstHandle.scene.dispose();
    expect(second.isDisposed()).toBe(false);
    expect(second.getTotalVertices()).toBeGreaterThan(0);
  });

  it("defensively copies cached CPU geometry so mutating a materialized mesh cannot corrupt subsequent cache hits", () => {
    const handle = createTestEngine();
    handles.push(handle);
    const bytes = new TextEncoder().encode(JSON.stringify(TEXT3D_TEST_FONTFACE_T));
    const assets = { fontFacetypeBytes: new Map([["font-t", bytes]]) };
    // Prime the cache, then materialize a cached mesh and mutate its vertex positions in place.
    createText3DMesh(handle.scene, "prime", { text: "T", size: 2, fontAssetGuid: "font-t", alignment: "left" }, assets);
    const cachedMesh = createText3DMesh(handle.scene, "mutated", { text: "T", size: 2, fontAssetGuid: "font-t", alignment: "left" }, assets);
    const positions = cachedMesh.getVerticesData(VertexBuffer.PositionKind) as Float32Array;
    const originalX = positions[0]!;
    positions[0] = 9999;

    const freshMesh = createText3DMesh(handle.scene, "fresh", { text: "T", size: 2, fontAssetGuid: "font-t", alignment: "left" }, assets);
    const freshPositions = freshMesh.getVerticesData(VertexBuffer.PositionKind) as Float32Array;
    expect(freshPositions[0]).toBeCloseTo(originalX, 5);
  });
});
