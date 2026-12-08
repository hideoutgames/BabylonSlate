import { afterEach, describe, expect, it } from "vitest";
import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import { Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import type { LinesMesh } from "@babylonjs/core/Meshes/linesMesh";
import { UtilityLayerRenderer } from "@babylonjs/core/Rendering/utilityLayerRenderer";
import type { SerializedComponent } from "@haptic/core";
import { createTestEngine } from "./test-support/test-engine";
import { createSelectionBoundsOutlines, outlinesActorBounds, selectionBoundsCorners } from "./selection-bounds-outline";
import { SELECTION_COLOR } from "./selection-style";

const handles: ReturnType<typeof createTestEngine>[] = [];
afterEach(() => {
  while (handles.length) {
    const handle = handles.pop()!;
    handle.scene.dispose();
    handle.engine.dispose();
  }
});
const sceneOf = () => {
  const handle = createTestEngine();
  handles.push(handle);
  return handle.scene;
};

const component = (classId: string): SerializedComponent => ({ id: classId, classId, properties: {}, parentId: null });
const xy = (points: readonly Vector3[]) => points.map((point) => [+point.x.toFixed(4), +point.y.toFixed(4)]);

describe("outlinesActorBounds", () => {
  it.each([
    ["a Sprite in a world scene", ["SpriteComponent"], false, true],
    ["a Tilemap in a world scene", ["TilemapComponent"], false, true],
    ["a 2D Text in a Scene Layer", ["2DTextComponent"], true, true],
    ["a 2D Panel in a Scene Layer", ["2DPanelComponent"], true, true],
    ["a Scene Layer container that draws nothing", ["2DVerticalBoxComponent"], true, true],
    ["an actor with no components in a Scene Layer", [], true, true],
    ["a 3D mesh", ["MeshComponent"], false, false],
    ["a 3D mesh in a Scene Layer", ["MeshComponent"], true, false],
    ["a Sprite with a 3D mesh", ["SpriteComponent", "MeshComponent"], false, false],
    ["a light in a world scene", ["LightComponent"], false, false],
    ["an empty world actor", [], false, false],
  ])("%s: %s", (_name, classIds, overlay, expected) => {
    expect(outlinesActorBounds({ components: classIds.map(component) }, overlay)).toBe(expected);
  });

  it("outlines an unknown actor by nothing", () => {
    expect(outlinesActorBounds(undefined, true)).toBe(false);
  });
});

describe("selectionBoundsCorners", () => {
  it("frames a 2D Text's text box, not its glyphs, turned and scaled with it", () => {
    const scene = sceneOf();
    // The text root is its wrap plane: 4 x 1 units, as `text2d-mesh` builds it.
    const text = MeshBuilder.CreatePlane("text", { width: 4, height: 1 }, scene);
    text.metadata = { text2d: true };
    text.position.set(10, 5, 0);
    text.scaling.set(2, 3, 1);
    text.rotationQuaternion = Quaternion.RotationAxis(Vector3.Forward(), Math.PI / 2);
    const glyph = MeshBuilder.CreatePlane("glyph", { width: 0.3, height: 0.5 }, scene);
    glyph.parent = text;
    glyph.position.set(-1.5, 0, 0);
    // Turned a quarter: local x (8 wide after scale) runs along world y, local y (3 high) along world -x.
    expect(xy(selectionBoundsCorners(text, [text, glyph]))).toEqual([[11.5, 1], [11.5, 9], [8.5, 9], [8.5, 1], [11.5, 1]]);
  });

  it("frames every visual of any other element, as the 2D box sizes it", () => {
    const scene = sceneOf();
    const origin = MeshBuilder.CreatePlane("origin", { size: 1 }, scene);
    origin.metadata = { editorPickProxy: true };
    const left = MeshBuilder.CreatePlane("left", { size: 1 }, scene);
    left.parent = origin;
    left.position.x = -2;
    const right = MeshBuilder.CreatePlane("right", { width: 2, height: 3 }, scene);
    right.parent = origin;
    right.position.x = 2;
    expect(xy(selectionBoundsCorners(origin, [left, right]))).toEqual([[-2.5, -1.5], [3, -1.5], [3, 1.5], [-2.5, 1.5], [-2.5, -1.5]]);
  });
});

describe("createSelectionBoundsOutlines", () => {
  const setup = () => {
    const scene = sceneOf();
    const layer = new UtilityLayerRenderer(scene);
    const util = layer.utilityLayerScene;
    const lines = () => util.meshes.filter((mesh) => mesh.name.startsWith("selection-bounds-outline")) as LinesMesh[];
    const corners = (mesh: LinesMesh) => {
      const positions = mesh.getVerticesData(VertexBuffer.PositionKind)!;
      return Array.from({ length: positions.length / 3 }, (_, index) => [+positions[index * 3]!.toFixed(4), +positions[index * 3 + 1]!.toFixed(4)]);
    };
    const frame = () => {
      scene.incrementRenderId();
      util.onBeforeRenderObservable.notifyObservers(util);
    };
    return { scene, layer, lines, corners, frame };
  };

  it("outlines a placed element at least the minimum, a 0 x 0 one included, centred, and follows a zoom change", () => {
    const { scene, layer, lines, corners, frame } = setup();
    let minimum = 0.24;
    const outlines = createSelectionBoundsOutlines(layer, { minOutlineWorld: () => minimum });
    const empty = MeshBuilder.CreatePlane("empty", { size: 1 }, scene);
    empty.position.set(1, 2, 0);
    // A zero-size laid-out frame: its matrix cannot be inverted, so the world rectangle is used.
    empty.scaling.set(0, 0, 1);
    const line = MeshBuilder.CreatePlane("line", { size: 1 }, scene);
    line.scaling.set(3, 0, 1);
    const free = MeshBuilder.CreatePlane("free", { size: 1 }, scene);
    free.position.set(-5, 0, 0);
    free.scaling.set(0.1, 0.1, 1);
    outlines.set([{ origin: empty, visuals: [], minimum: true }, { origin: line, visuals: [], minimum: true }, { origin: free, visuals: [] }]);
    expect(corners(lines()[0]!)).toEqual([[0.88, 1.88], [1.12, 1.88], [1.12, 2.12], [0.88, 2.12], [0.88, 1.88]]);
    // A zero-height line keeps its width.
    expect(corners(lines()[1]!)).toEqual([[-1.5, -0.12], [1.5, -0.12], [1.5, 0.12], [-1.5, 0.12], [-1.5, -0.12]]);
    // Free elements have no minimum.
    expect(corners(lines()[2]!)).toEqual([[-5.05, -0.05], [-4.95, -0.05], [-4.95, 0.05], [-5.05, 0.05], [-5.05, -0.05]]);
    // Zoomed in twice as far, 24 px is half the world size.
    minimum = 0.12;
    frame();
    expect(corners(lines()[0]!)).toEqual([[0.94, 1.94], [1.06, 1.94], [1.06, 2.06], [0.94, 2.06], [0.94, 1.94]]);
    outlines.dispose();
    layer.dispose();
  });

  it("draws one selection-coloured rectangle per element, follows a move, and draws nothing for an empty selection", () => {
    const { scene, layer, lines, corners, frame } = setup();
    const outlines = createSelectionBoundsOutlines(layer);
    const a = MeshBuilder.CreatePlane("a", { width: 2, height: 1 }, scene);
    const b = MeshBuilder.CreatePlane("b", { size: 1 }, scene);
    b.position.set(5, 0, 0);
    outlines.set([{ origin: a, visuals: [a] }, { origin: b, visuals: [b] }]);
    expect(lines()).toHaveLength(2);
    expect(lines().every((mesh) => mesh.color.equals(SELECTION_COLOR) && !mesh.isPickable)).toBe(true);
    expect(corners(lines()[0]!)).toEqual([[-1, -0.5], [1, -0.5], [1, 0.5], [-1, 0.5], [-1, -0.5]]);
    expect(corners(lines()[1]!)).toEqual([[4.5, -0.5], [5.5, -0.5], [5.5, 0.5], [4.5, 0.5], [4.5, -0.5]]);

    b.position.y = 2;
    frame();
    expect(corners(lines()[1]!)).toEqual([[4.5, 1.5], [5.5, 1.5], [5.5, 2.5], [4.5, 2.5], [4.5, 1.5]]);

    // The same targets again rebuild nothing.
    const before = lines();
    outlines.set([{ origin: a, visuals: [a] }, { origin: b, visuals: [b] }]);
    expect(lines()).toEqual(before);

    outlines.set([]);
    expect(lines()).toEqual([]);
    expect(before.every((mesh) => mesh.isDisposed())).toBe(true);
    outlines.dispose();
    layer.dispose();
  });
});
