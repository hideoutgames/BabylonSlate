import { describe, expect, it } from "vitest";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { Scene } from "@babylonjs/core/scene";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import {
  EditorSceneSync,
  applySceneToBabylonScene,
  editorComponentMeshName,
  editorMeshName,
  renderLayoutWorldMatrix,
  syncSceneRenderTransforms,
} from "@haptic/render";
import { createTestEngine } from "@haptic/render/test-engine";
// The renderer draws lit surfaces on the light block, as a shipped Engine does.
import "@haptic/render/light-block-engine";
import {
  createActor,
  createDefaultScene,
  createDefaultSceneSettings,
  createMeshComponent,
  createSceneStreamingActor,
  createSkyboxComponent,
  identitySerializedTransform,
  overlayTextSize,
  renderTransformOf,
  resolveOverlayLayout,
  type SerializedComponent,
} from "@haptic/core";
import {
  PREFAB_ROOT_ID,
  authoredPrefabComponents,
  defaultPrefabComponents,
  instantiatePrefabComponents,
  mergePrefabComponents,
  prefabComponentsFromGraph,
  prefabPreviewLoadKey,
  prefabPreviewTransformKey,
  prefabSelectedActorIds,
  prefabSelectedIdFromPick,
  previewSceneFor,
  reparentPrefabComponents,
  componentSubtreeIds,
  applyPrefabComponentTransform,
  applyPrefabPivotDelta,
  authoredTransformFromPreview,
} from "./prefab-preview";

describe("prefabComponentsFromGraph", () => {
  it("uses authored components including an empty list", () => {
    expect(prefabComponentsFromGraph({ components: [] })).toEqual([]);
    const mesh = createMeshComponent("hero-mesh", "box");
    expect(prefabComponentsFromGraph({ components: [mesh] })).toEqual([mesh]);
  });

  it("shows no components for a class that never authored any, as Play spawns none", () => {
    expect(prefabComponentsFromGraph({})).toEqual([]);
    expect(prefabComponentsFromGraph(null)).toEqual([]);
  });

  it("creates the box in 3D and nothing in a 2D scene or Scene Layer", () => {
    expect(defaultPrefabComponents("3d").map((component) => component.properties.meshKind)).toEqual(["box"]);
    expect(defaultPrefabComponents("2d")).toEqual([]);
  });

  it("reports whether a graph authored components at all", () => {
    expect(authoredPrefabComponents({})).toBeUndefined();
    expect(authoredPrefabComponents(null)).toBeUndefined();
    expect(authoredPrefabComponents({ components: [] })).toEqual([]);
  });

  it("merges parent components under local overrides without removing inherited", () => {
    const parentMesh = createMeshComponent("prefab-mesh", "box");
    const merged = mergePrefabComponents(
      [{ classId: "HeroBase", components: [parentMesh] }],
      [
        {
          ...parentMesh,
          properties: { ...parentMesh.properties, meshKind: "sphere" },
        },
        createMeshComponent("child-only", "cylinder"),
      ],
    );
    expect(merged).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: "prefab-mesh",
          inheritedFrom: "HeroBase",
          properties: expect.objectContaining({ meshKind: "sphere" }),
        }),
        expect.objectContaining({
          id: "child-only",
        }),
      ]),
    );
    expect(merged.find((row) => row.id === "child-only")?.inheritedFrom).toBe(
      undefined,
    );
  });

  it("remaps prefab component ids onto a spawned actor", () => {
    const mesh = createMeshComponent("prefab-mesh", "sphere");
    expect(instantiatePrefabComponents([mesh], "actor-4")).toEqual([
      {
        id: "actor-4-MeshComponent-1",
        classId: "MeshComponent",
        properties: { ...mesh.properties },
        parentId: null,
        sourceId: "prefab-mesh",
        transform: mesh.transform,
      },
    ]);
  });

  it("copies a component's Class variable values onto the placed actor", () => {
    const gauge = { id: "gauge", classId: "Gauge", properties: {}, variables: { "member-max": 250 }, parentId: null };
    expect(instantiatePrefabComponents([gauge], "hero")[0]!.variables).toEqual({ "member-max": 250 });
  });

  it("copies authored local transforms onto spawned components", () => {
    const mesh = {
      ...createMeshComponent("prefab-mesh", "box"),
      transform: {
        position: [3, 0, 1] as [number, number, number],
        rotation: [0, 0, 0, 1] as [number, number, number, number],
        scale: [1, 1, 1] as [number, number, number],
      },
    };
    expect(instantiatePrefabComponents([mesh], "hero")[0]?.transform).toEqual(
      mesh.transform,
    );
  });

  it("remaps nested parentIds onto the spawned actor", () => {
    const root = createMeshComponent("root", "box");
    const child = {
      ...createMeshComponent("child", "sphere"),
      parentId: "root",
    };
    const spawned = instantiatePrefabComponents([root, child], "hero");
    expect(spawned[1]?.parentId).toBe(spawned[0]?.id);
  });
});

describe("reparentPrefabComponents", () => {
  const a = createMeshComponent("a", "box");
  const b = createMeshComponent("b", "sphere");
  const c = createMeshComponent("c", "cylinder");

  it("nests a component under the drop target", () => {
    expect(reparentPrefabComponents([a, b, c], "a", "c")).toEqual([
      { ...a, parentId: "c" },
      b,
      c,
    ]);
  });

  it("puts components dropped into a Grid Panel in its next free cells", () => {
    const grid = { ...createMeshComponent("grid", "box"), classId: "2DGridPanelComponent", properties: { columnFill: [1, 1] } };
    const taken = { ...createMeshComponent("taken", "box"), parentId: "grid", properties: { layoutSlot: { columnSpan: 2 } } };
    const result = reparentPrefabComponents([grid, taken, a, b], "a", "grid", ["a", "b"]);
    expect(result.map((component) => [component.parentId, component.properties.layoutSlot])).toEqual([
      [null, undefined], ["grid", { columnSpan: 2 }], ["grid", { row: 1 }], ["grid", { row: 1, column: 1 }],
    ]);
  });

  it("unparents when dropped on the prefab root", () => {
    const nested = { ...c, parentId: "a" };
    expect(
      reparentPrefabComponents([a, b, nested], "c", PREFAB_ROOT_ID),
    ).toEqual([a, b, { ...nested, parentId: null }]);
  });

  it("rejects a cycle", () => {
    const child = { ...b, parentId: "a" };
    expect(reparentPrefabComponents([a, child], "a", "b")).toEqual([a, child]);
  });

  it("reparents collapsed selection roots when the drag id is selected", () => {
    const child = { ...createMeshComponent("d", "box"), parentId: "a" };
    expect(
      reparentPrefabComponents([a, b, c, child], "a", "c", ["a", "b", "d"]),
    ).toEqual([
      { ...a, parentId: "c" },
      { ...b, parentId: "c" },
      c,
      child,
    ]);
  });

  it("moves only the dragged component when it is not selected", () => {
    expect(reparentPrefabComponents([a, b, c], "a", "c", ["b"])).toEqual([
      { ...a, parentId: "c" },
      b,
      c,
    ]);
  });

  it("rejects the whole selection when any root would cycle", () => {
    const nested = { ...b, parentId: "a" };
    expect(
      reparentPrefabComponents([a, nested, c], "c", "b", ["a", "c"]),
    ).toEqual([a, nested, c]);
  });

  it("inserts before a sibling without changing parent", () => {
    expect(
      reparentPrefabComponents([a, b, c], "c", "a", [], "before"),
    ).toEqual([c, a, b]);
    const nested = { ...c, parentId: "b" };
    expect(
      reparentPrefabComponents([a, b, nested], "c", "a", [], "before"),
    ).toEqual([
      { ...nested, parentId: null },
      a,
      b,
    ]);
  });

  it("inserts after a sibling and treats Prefab Root as unparent", () => {
    expect(
      reparentPrefabComponents([a, b, c], "a", "b", [], "after"),
    ).toEqual([b, a, c]);
    const nested = { ...c, parentId: "a" };
    expect(
      reparentPrefabComponents([a, b, nested], "c", PREFAB_ROOT_ID, [], "before"),
    ).toEqual([a, b, { ...nested, parentId: null }]);
  });
});

describe("componentSubtreeIds", () => {
  it("includes nested children", () => {
    const root = createMeshComponent("root", "box");
    const child = {
      ...createMeshComponent("child", "sphere"),
      parentId: "root",
    };
    expect([...componentSubtreeIds([root, child], "root")].sort()).toEqual([
      "child",
      "root",
    ]);
  });
});

describe("previewSceneFor", () => {
  it("renders one camera-facing streaming label attached to its preview origin", () => {
    const components = createSceneStreamingActor("stream", "target-scene", "A").components;
    const streaming = components[0]!;
    const text = components[1]!;
    streaming.transform!.position = [400, 0, 0];
    text.properties.text = "Stale authored label";
    const { scene, engine } = createTestEngine();
    try {
      applySceneToBabylonScene(scene, previewSceneFor(components));
      const label = scene.getMeshByName(editorMeshName(text.id))!;
      expect(label).not.toBeNull();
      expect(label.billboardMode).toBe(Mesh.BILLBOARDMODE_ALL);
      expect(label.parent).toBe(scene.getMeshByName(editorMeshName(streaming.id)));
      label.computeWorldMatrix(true);
      expect(label.absolutePosition.x).toBeCloseTo(400);
      // The label floats 80 cm above the streaming origin.
      expect(label.absolutePosition.y).toBeCloseTo(80);
      expect(scene.getMeshByName(editorComponentMeshName(streaming.id, `${streaming.id}:label`))).toBeNull();
      const width = label.getBoundingInfo().boundingBox.extendSize.x;

      streaming.properties.sceneName = "BBBBBBBB";
      applySceneToBabylonScene(scene, previewSceneFor(components));
      expect(scene.getMeshByName(editorMeshName(text.id))!.getBoundingInfo().boundingBox.extendSize.x).toBeGreaterThan(width);
      expect(text.properties.text).toBe("Stale authored label");
    } finally {
      scene.dispose();
      engine.dispose();
    }
  });

  it("builds a preview actor per component plus Prefab Root at the origin", () => {
    const mesh = {
      ...createMeshComponent("prefab-mesh", "box"),
      transform: {
        position: [2, 0, 0] as [number, number, number],
        rotation: [0, 0, 0, 1] as [number, number, number, number],
        scale: [1, 1, 1] as [number, number, number],
      },
    };
    const child = {
      ...createMeshComponent("child-mesh", "sphere"),
      parentId: "prefab-mesh",
    };
    const scene = previewSceneFor([mesh, child]);
    expect(scene.name).toBe("Prefab preview");
    expect(scene.actors.map((actor) => actor.id)).toEqual([
      PREFAB_ROOT_ID,
      "prefab-mesh",
      "child-mesh",
    ]);
    expect(scene.actors[0]?.transform.position).toEqual([0, 0, 0]);
    expect(scene.actors[0]?.parentId).toBeNull();
    expect(scene.actors[0]?.components[0]?.properties.meshKind).toBe("pivot");
    expect(scene.actors[1]?.transform).toEqual(mesh.transform);
    expect(scene.actors[1]?.parentId).toBeNull();
    expect(scene.actors[1]?.components).toHaveLength(1);
    expect(scene.actors[1]?.components[0]).toMatchObject({
      id: "prefab-mesh",
      classId: "MeshComponent",
      parentId: null,
      properties: { meshKind: "box" },
    });
    expect(scene.actors[1]?.components[0]?.transform).toEqual({
      position: [0, 0, 0],
      rotation: [0, 0, 0, 1],
      scale: [1, 1, 1],
    });
    expect(scene.actors[2]?.parentId).toBe("prefab-mesh");
    expect(scene.actors[2]?.transform).toEqual(child.transform);
  });

  it("places spring arm children at the socket and maps gizmo commits back to local space", () => {
    const arm = {
      id: "arm",
      classId: "SpringArmComponent",
      properties: { armLength: 5 },
      parentId: null,
    };
    const camera = {
      id: "cam",
      classId: "CameraComponent",
      properties: {},
      parentId: "arm",
      transform: {
        position: [0, 1, 0] as [number, number, number],
        rotation: [0, 0, 0, 1] as [number, number, number, number],
        scale: [1, 1, 1] as [number, number, number],
      },
    };
    const components = [arm, camera];
    const preview = previewSceneFor(components).actors.find((actor) => actor.id === "cam")!;
    expect(preview.transform.position).toEqual([0, 1, -5]);
    expect(authoredTransformFromPreview(components, "cam", preview.transform)).toEqual(camera.transform);
  });

  it("shows top-level components at the Root Scale, children through them, and maps gizmo commits back to authored values", () => {
    const body = { ...createMeshComponent("body", "box"), transform: { position: [1, 0, 0] as [number, number, number], rotation: [0, 0, 0, 1] as [number, number, number, number], scale: [1, 1, 1] as [number, number, number] } };
    const hat = { ...createMeshComponent("hat", "cone"), parentId: "body", transform: { position: [0, 1, 0] as [number, number, number], rotation: [0, 0, 0, 1] as [number, number, number, number], scale: [1, 1, 1] as [number, number, number] } };
    const actors = previewSceneFor([body, hat], "3d", [2, 3, 1]).actors;
    expect(actors.find((actor) => actor.id === "body")!.transform).toEqual({ position: [2, 0, 0], rotation: [0, 0, 0, 1], scale: [2, 3, 1] });
    expect(actors.find((actor) => actor.id === "hat")!.transform).toEqual(hat.transform);
    // The Prefab Root marker stays at the origin, unscaled.
    expect(actors[0]!.transform.scale).toEqual([1, 1, 1]);
    // A gizmo drop at (4, 3, 0) in the scaled preview stores (2, 1, 0).
    const dropped = { position: [4, 3, 0] as [number, number, number], rotation: [0, 0, 0, 1] as [number, number, number, number], scale: [4, 3, 1] as [number, number, number] };
    expect(authoredTransformFromPreview([body, hat], "body", dropped, [2, 3, 1]))
      .toEqual({ position: [2, 1, 0], rotation: [0, 0, 0, 1], scale: [2, 1, 1] });
    expect(authoredTransformFromPreview([body, hat], "hat", hat.transform, [2, 3, 1])).toEqual(hat.transform);
    // The preview reloads when only the Root Scale changes.
    expect(prefabPreviewTransformKey([body, hat], [2, 3, 1])).not.toBe(prefabPreviewTransformKey([body, hat]));
    expect(prefabPreviewTransformKey([body, hat], [1, 1, 1])).toBe(prefabPreviewTransformKey([body, hat]));
  });

  it("keeps the near-black studio clear and omits the default 3D skybox", () => {
    const scene = previewSceneFor([createMeshComponent("prefab-mesh", "box")]);
    expect(scene.settings.environmentColor).toEqual(
      createDefaultSceneSettings().environmentColor,
    );
    expect(scene.settings.environmentColor).not.toEqual(
      createDefaultScene().settings.environmentColor,
    );
    const ids = scene.actors.map((actor) => actor.id);
    expect(ids).not.toContain("actor-skybox");
    expect(ids).not.toContain("actor-sun");
  });

  it("attaches a Class cable's end at its Target Component in the editor preview", () => {
    const mount = {
      ...createMeshComponent("mount", "box"),
      transform: { ...identitySerializedTransform(), position: [1, 0, 0] as [number, number, number] },
    };
    const hook = {
      ...createMeshComponent("hook", "sphere"),
      parentId: "mount",
      transform: { ...identitySerializedTransform(), position: [2, -1, 0] as [number, number, number] },
    };
    // Picking a Target Component resets End Position to the target's origin.
    const cable: SerializedComponent = {
      id: "cable",
      classId: "CableComponent",
      parentId: null,
      transform: identitySerializedTransform(),
      properties: { targetComponentId: "hook", endPosition: [0, 0, 0], cableLength: 5, numSegments: 4, numSides: 4 },
    };
    const { scene, engine } = createTestEngine();
    const sync = new EditorSceneSync(scene);
    try {
      sync.apply(previewSceneFor([mount, hook, cable]));
      const mesh = scene.getMeshByName(editorComponentMeshName("cable", "cable"))!;
      const positions = mesh.getVerticesData(VertexBuffer.PositionKind)!;
      const world = mesh.computeWorldMatrix(true);
      // Mean of the last ring's four distinct vertices: the simulated end particle.
      const end = Vector3.Zero();
      for (let side = 0; side < 4; side++) end.addInPlace(Vector3.FromArray(positions, (4 * 5 + side) * 3));
      Vector3.TransformCoordinatesToRef(end.scaleInPlace(0.25), world, end);
      expect(end.x).toBeCloseTo(3, 4);
      expect(end.y).toBeCloseTo(-1, 4);
      expect(end.z).toBeCloseTo(0, 4);
      expect(cable.properties.targetComponentId).toBe("hook");
    } finally {
      sync.dispose();
      scene.dispose();
      engine.dispose();
    }
  });

  it("still previews an authored SkyboxComponent", () => {
    const sky = createSkyboxComponent("hero-sky");
    const scene = previewSceneFor([sky]);
    expect(scene.actors.map((actor) => actor.id)).toEqual([
      PREFAB_ROOT_ID,
      "hero-sky",
    ]);
    expect(scene.actors[1]?.components[0]?.classId).toBe("SkyboxComponent");
  });
});

describe("prefab viewport pick", () => {
  const componentIds = new Set(["prefab-mesh", "child-mesh"]);

  it("selects Prefab Root or a component on a hit and clears on a miss", () => {
    expect(prefabSelectedIdFromPick(PREFAB_ROOT_ID, componentIds)).toBe(
      PREFAB_ROOT_ID,
    );
    expect(prefabSelectedIdFromPick("prefab-mesh", componentIds)).toBe(
      "prefab-mesh",
    );
    expect(prefabSelectedIdFromPick("unknown", componentIds)).toBeNull();
    expect(prefabSelectedIdFromPick(null, componentIds)).toBeNull();
  });

  it("attaches the gizmo to the selected preview actor", () => {
    expect(prefabSelectedActorIds(null)).toEqual([]);
    expect(prefabSelectedActorIds(PREFAB_ROOT_ID)).toEqual([PREFAB_ROOT_ID]);
    expect(prefabSelectedActorIds("prefab-mesh")).toEqual(["prefab-mesh"]);
  });
});

describe("applyPrefabComponentTransform", () => {
  it("writes a local transform onto the matching component", () => {
    const mesh = createMeshComponent("prefab-mesh", "box");
    const next = applyPrefabComponentTransform(mesh ? [mesh] : [], "prefab-mesh", {
      position: [1, 2, 3],
      rotation: [0, 0, 0, 1],
      scale: [2, 2, 2],
    });
    expect(next[0]?.transform).toEqual({
      position: [1, 2, 3],
      rotation: [0, 0, 0, 1],
      scale: [2, 2, 2],
    });
  });
});

describe("applyPrefabPivotDelta", () => {
  it("offsets root-level locals by the inverse helper translation and leaves nested locals", () => {
    const root = {
      ...createMeshComponent("root", "box"),
      transform: {
        position: [2, 0, 0] as [number, number, number],
        rotation: [0, 0, 0, 1] as [number, number, number, number],
        scale: [1, 1, 1] as [number, number, number],
      },
    };
    const nested = {
      ...createMeshComponent("child", "sphere"),
      parentId: "root",
      transform: {
        position: [4, 1, 0] as [number, number, number],
        rotation: [0, 0, 0, 1] as [number, number, number, number],
        scale: [1, 1, 1] as [number, number, number],
      },
    };
    const next = applyPrefabPivotDelta([root, nested], {
      position: [1, 0, 0],
      rotation: [0, 0, 0, 1],
      scale: [1, 1, 1],
    });
    expect(next[0]?.transform?.position).toEqual([1, 0, 0]);
    expect(next[1]?.transform?.position).toEqual([4, 1, 0]);
  });

  it("moves the origin by the drag as drawn under a Root Scale, so the components stay where the preview shows them", () => {
    const root = {
      ...createMeshComponent("root", "box"),
      transform: { position: [2, 0, 0] as [number, number, number], rotation: [0, 0, 0, 1] as [number, number, number, number], scale: [1, 1, 1] as [number, number, number] },
    };
    // Drawn at x = 4 under Root Scale 2; the origin moves 1 to the right, so it is drawn 3 from it, authored 1.5.
    const [moved] = applyPrefabPivotDelta([root], { position: [1, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] }, [2, 2, 2]);
    expect(moved!.transform!.position).toEqual([1.5, 0, 0]);
    expect(moved!.transform!.scale).toEqual([1, 1, 1]);
  });

  it("returns the same list when the helper is identity", () => {
    const mesh = createMeshComponent("prefab-mesh", "box");
    expect(
      applyPrefabPivotDelta([mesh], {
        position: [0, 0, 0],
        rotation: [0, 0, 0, 1],
        scale: [1, 1, 1],
      }),
    ).toEqual([mesh]);
  });
});

describe("prefabPreviewLoadKey", () => {
  it("stays stable when the component list is cloned with the same payload", () => {
    const mesh = createMeshComponent("prefab-material", "box");
    mesh.properties.materialGuid = "mat-rock";
    const clone = {
      ...mesh,
      properties: { ...mesh.properties },
      transform: mesh.transform
        ? {
            position: [...mesh.transform.position] as [number, number, number],
            rotation: [...mesh.transform.rotation] as [
              number,
              number,
              number,
              number,
            ],
            scale: [...mesh.transform.scale] as [number, number, number],
          }
        : undefined,
    };
    expect(prefabPreviewLoadKey([clone])).toBe(prefabPreviewLoadKey([mesh]));
  });

  it("changes when a MeshComponent materialGuid changes", () => {
    const mesh = createMeshComponent("prefab-material", "box");
    const before = prefabPreviewLoadKey([mesh]);
    mesh.properties.materialGuid = "mat-rock";
    expect(prefabPreviewLoadKey([mesh])).not.toBe(before);
  });
});

describe("Prefab preview of slotted components", () => {
  const component = (id: string, classId: string, parentId: string | null, properties: Record<string, unknown> = {}): SerializedComponent => ({ id, classId, parentId, properties, transform: identitySerializedTransform() });
  /** Each component's rectangle (x, y, width, height): as the Prefab viewport lays its stand-in out, and as an instance has it. */
  const rects = (components: SerializedComponent[]) => {
    const read = (result: ReturnType<typeof resolveOverlayLayout>, actorOf: (id: string) => string) =>
      components.map(({ id }) => { const { x, y, width, height } = result.entries.get(`${actorOf(id)}/${id}`)!.rect; return [x, y, width, height]; });
    return {
      preview: read(resolveOverlayLayout(previewSceneFor(components, "2d").actors), (id) => id),
      placed: read(resolveOverlayLayout([createActor("placed", "Placed", { classId: "SceneLayerActor", components })]), () => "placed"),
    };
  };

  const icon = (id: string, parentId: string) => component(id, "2DTextureComponent", parentId, { layoutSize: { minWidth: 80, maxWidth: 80, minHeight: 30, maxHeight: 30 } });

  it("lays a menu of buttons with content out as its instance does", () => {
    const { preview, placed } = rects([component("column", "2DVerticalBoxComponent", null, { width: 200, heightMode: "content", gap: 10 }),
      ...["play", "quit"].flatMap((id) => [component(id, "2DButtonComponent", "column", { layoutContainer: { paddingLeft: 20, paddingRight: 20, paddingTop: 5, paddingBottom: 5 } }), icon(`${id}-icon`, id)])]);
    expect(placed).toEqual([[0, 0, 200, 90], [0, 25, 200, 40], [0, 25, 80, 30], [0, -25, 200, 40], [0, -25, 80, 30]]);
    expect(preview).toEqual(placed);
  });

  it("shows each root element at the size and place its instance has it, beside one its content sizes", () => {
    const at = (entry: SerializedComponent, x: number, y: number): SerializedComponent => ({ ...entry, transform: { ...identitySerializedTransform(), position: [x, y, 0] } });
    const { preview, placed } = rects([at(component("card", "2DPanelComponent", null, { layoutContainer: { sizeToContent: true, paddingLeft: 10, paddingRight: 10 } }), 20, 40), icon("icon", "card"),
      at(component("slider", "2DSliderComponent", null, { width: 400, height: 60 }), 0, -150), at(component("badge", "2DMaterialComponent", null), -200, 0)]);
    expect(placed).toEqual([[20, 40, 100, 30], [20, 40, 80, 30], [0, -150, 400, 60], [-200, 0, 100, 100]]);
    expect(preview).toEqual(placed);
  });

  it("centres what a panel holds that a button beside it makes a button, as its instance does", () => {
    const pressable = [component("panel", "2DPanelComponent", null, { layoutSize: { minWidth: 200, minHeight: 100 }, layoutContainer: { sizeToContent: true } }),
      icon("icon", "panel"), component("hit", "2DButtonComponent", "panel")];
    const { preview, placed } = rects(pressable);
    expect(placed.slice(0, 2)).toEqual([[0, 0, 200, 100], [0, 0, 80, 30]]);
    expect(preview.slice(0, 2)).toEqual(placed.slice(0, 2));
    // Without the button the panel's content fills it, up to its own Size Limits, in both.
    const plain = rects([pressable[0]!, component("icon", "2DTextureComponent", "panel")]);
    expect(plain.placed).toEqual([[0, 0, 200, 100], [0, 0, 200, 100]]);
    expect(plain.preview).toEqual(plain.placed);
  });

  it("draws a slotted text stand-in where a placed instance draws its text component, at its own size", () => {
    const slot = { horizontalAlignment: "right", verticalAlignment: "top", paddingRight: 25, paddingTop: 10 };
    const components: SerializedComponent[] = [
      { id: "hit", classId: "2DPanelComponent", parentId: null, properties: {}, transform: identitySerializedTransform() },
      { id: "label", classId: "2DTextComponent", parentId: "hit", properties: { text: "Go go go go go", wrapWidth: 100, wrapHeight: 50, layoutSlot: slot }, transform: identitySerializedTransform() },
    ];
    const preview = previewSceneFor(components, "2d");
    expect(preview.actors.find((actor) => actor.id === "label")?.layoutSlot).toEqual(slot);
    // The Prefab's panel is 400 × 200 px (scale 4 × 2): its stand-in carries that scale, as the placed actor does.
    preview.actors = preview.actors.map((actor) => actor.id === "hit" ? { ...actor, transform: { ...actor.transform, scale: [4, 2, 1] } } : actor);
    const instance = createDefaultScene("2d");
    instance.actors = [{ ...createActor("button", "Button", { components }), transform: { position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [4, 2, 1] } }];
    const world = (document: typeof instance, name: string) => {
      const { engine, scene } = createTestEngine();
      try {
        applySceneToBabylonScene(scene, document);
        const mesh = scene.getMeshByName(name)!;
        mesh.computeWorldMatrix(true);
        return Array.from(mesh.getWorldMatrix().m);
      } finally { scene.dispose(); engine.dispose(); }
    };
    const standIn = world(preview, editorMeshName("label")), placed = world(instance, editorComponentMeshName("button", "label"));
    standIn.forEach((value, index) => expect(value).toBeCloseTo(placed[index]!));
    // Right / Top in the 400 × 200 px panel, at the text's own size (its 100 px Wrap Width, as high as its lines there):
    // scale 1 and the corner less the slot padding.
    const height = overlayTextSize({ text: "Go go go go go" }, "2DTextComponent", {}, 100, true)[1];
    expect([standIn[0], standIn[5], standIn[12], standIn[13]].map((value) => Number(value!.toFixed(6)))).toEqual([1, 1, 125, Number((100 - 10 - height / 2).toFixed(6))]);
  });
});

describe("Prefab preview of render-transformed components", () => {
  const at = (x: number, y: number, scale: [number, number, number]) => ({ position: [x, y, 0] as [number, number, number], rotation: [0, 0, 0, 1] as [number, number, number, number], scale });
  /** Each component's drawn world matrix: its stand-in's in the Prefab preview, its own visual's in a placed instance. */
  const drawn = (components: SerializedComponent[], ids: readonly string[]) => {
    const read = (document: ReturnType<typeof createDefaultScene>, visual: (sync: EditorSceneSync, scene: Scene, id: string) => AbstractMesh) => {
      const { engine, scene } = createTestEngine();
      try {
        const sync = new EditorSceneSync(scene);
        sync.apply(document);
        syncSceneRenderTransforms(scene);
        return ids.map((id) => {
          const mesh = visual(sync, scene, id);
          return { drawn: Array.from(mesh.computeWorldMatrix(true).m), laidOut: Array.from(renderLayoutWorldMatrix(mesh).m) };
        });
      } finally { scene.dispose(); engine.dispose(); }
    };
    const instance = createDefaultScene("2d");
    instance.actors = [createActor("placed", "Placed", { classId: "SceneLayerActor", components })];
    return {
      // A stand-in's own visual (its root, or the visual under an origin root).
      preview: read(previewSceneFor(components, "2d"), (sync, _scene, id) => sync.visualMeshesForActor(id)[0]!),
      placed: read(instance, (_sync, scene, id) => scene.getMeshByName(editorComponentMeshName("placed", id))!),
    };
  };
  const same = (actual: number[], expected: number[]) => actual.forEach((value, index) => expect(value).toBeCloseTo(expected[index]!, 5));

  it("draws stand-ins in a layout box with the box's render transform, as the placed instance draws its components", () => {
    const components: SerializedComponent[] = [
      { id: "box", classId: "2DVerticalBoxComponent", parentId: null, transform: identitySerializedTransform(),
        properties: { width: 4, height: 3, renderTransform: renderTransformOf({ rotation: 30, scale: [1.2, 1.2], pivot: [0, 0] }) } },
      { id: "a", classId: "2DMaterialComponent", parentId: "box", transform: at(0, 0, [1, 1, 1]), properties: {} },
      { id: "b", classId: "2DMaterialComponent", parentId: "box", transform: at(0, 0, [1, 1, 1]), properties: { renderTransform: renderTransformOf({ rotation: -15 }) } },
    ];
    const { preview, placed } = drawn(components, ["a", "b"]);
    for (const [index, entry] of preview.entries()) {
      same(entry.drawn, placed[index]!.drawn);
      same(entry.laidOut, placed[index]!.laidOut);
      // Turned, not where it is laid out.
      expect(entry.drawn[12]).not.toBeCloseTo(entry.laidOut[12]!, 3);
    }
  });

  it("draws stand-ins under a visual component with its render transform, as the placed instance draws its components", () => {
    const components: SerializedComponent[] = [
      { id: "panel", classId: "2DPanelComponent", parentId: null, transform: at(1, 0, [6, 4, 1]),
        properties: { renderTransform: renderTransformOf({ rotation: 25, shear: [10, 0], pivot: [0, 1] }) } },
      { id: "inner", classId: "2DMaterialComponent", parentId: "panel", transform: at(0, 0, [1, 1, 1]),
        properties: { layoutSlot: { horizontalAlignment: "left", verticalAlignment: "top" } } },
    ];
    const { preview, placed } = drawn(components, ["panel", "inner"]);
    for (const [index, entry] of preview.entries()) {
      same(entry.drawn, placed[index]!.drawn);
      same(entry.laidOut, placed[index]!.laidOut);
    }
    // The child follows the panel's transform.
    expect(preview[1]!.drawn[12]).not.toBeCloseTo(preview[1]!.laidOut[12]!, 3);
  });
});
