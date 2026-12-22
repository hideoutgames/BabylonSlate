import { afterEach, describe, expect, it } from "vitest";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import {
  createActor, createDefaultScene, createMeshComponent, identitySerializedTransform,
  type SerializedActor, type SerializedComponent, type SerializedScene,
} from "@haptic/core";
import { createDefaultSpritePayload, type ModelPayload } from "@haptic/assets";
import { EditorSceneSync } from "./editor-scene-sync";
import { encodeTriangleGlb } from "./glb-test-fixtures";
import { setSceneInstancing } from "./instance-pool";
import type { MeshAssetContext } from "./mesh-assets";
import { encodeRgbaPng } from "./png-encode";
import { ResourceCache } from "./resource-cache";
import { isTransformOnlySceneEdit } from "./scene-transform-edit";
import { RENDERING_GROUP } from "./sorting";
import { createTestEngine } from "./test-support/test-engine";

const engines: Array<ReturnType<typeof createTestEngine>> = [];
afterEach(() => { for (const { scene, engine } of engines.splice(0)) { scene.dispose(); engine.dispose(); } });

const png = (value: number) => encodeRgbaPng(8, 8, new Uint8Array(256).fill(value));
const model = (materialGuid: string) => ({ materialSlots: [{ index: 0, name: "slot", materialGuid }], skeletonGuid: null, importScale: 1, simpleColliders: [], autoLod: false }) as unknown as ModelPayload;
const component = (id: string, classId: string, properties: Record<string, unknown>, parentId: string | null = null): SerializedComponent =>
  ({ id, classId, parentId, properties, transform: identitySerializedTransform() });

function setup() {
  const handle = createTestEngine();
  engines.push(handle);
  handle.engine.getCaps().instancedArrays = true;
  setSceneInstancing(handle.scene, true);
  const materials = new Map(["rock", "moss"].map((name) => [name, new StandardMaterial(name, handle.scene)]));
  const sync = new EditorSceneSync(handle.scene, undefined, { resolveMaterial: (guid) => materials.get(guid) ?? null });
  const assets: MeshAssetContext = {
    resourceCache: new ResourceCache(),
    textureBytes: new Map([["day", png(200)], ["night", png(20)]]),
    spritePayloads: new Map([["hero", { ...createDefaultSpritePayload(), textureGuid: "day", width: 8, height: 8 }]]),
    modelBytes: new Map([["cart", encodeTriangleGlb()], ["wheel", encodeTriangleGlb()]]),
    modelPayloads: new Map([["cart", model("rock")], ["wheel", model("moss")]]),
  };
  sync.setMeshAssets(assets);
  const names = (actorId: string) => sync.visualMeshesForActor(actorId).map((mesh) => mesh.material?.name ?? "none");
  const settle = async () => {
    for (let round = 0; round < 4; round++) {
      await sync.whenEditorModelsReady().catch(() => {});
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
  };
  return { scene: handle.scene, sync, assets, names, settle };
}

const mesh = (id: string, properties: Record<string, unknown> = {}, parentId: string | null = null): SerializedComponent => {
  const created = createMeshComponent(id, "box");
  return { ...created, parentId, properties: { ...created.properties, ...properties } };
};
const sceneOf = (actors: SerializedActor[], over: Partial<SerializedScene> = {}): SerializedScene => ({ ...createDefaultScene(), actors, ...over });
const another = createActor("other", "Other", { components: [mesh("other-mesh")] });

const CHILDREN: Record<string, SerializedComponent> = {
  Mesh: mesh("child-mesh"),
  Sprite: component("child-sprite", "SpriteComponent", { assetGuid: "hero" }),
  "3D Text": component("child-text", "Text3DComponent", { text: "Exit" }),
  Light: component("child-light", "LightComponent", { kind: "point", intensity: 1, range: 500 }),
};

describe("an actor attached to one with a Material", () => {
  const crate = createActor("crate", "Crate", { components: [mesh("crate-mesh", { materialGuid: "rock" })] });

  it.each(Object.keys(CHILDREN))("keeps its own %s look when its parent is dragged or another actor changes", (kind) => {
    const { sync, names } = setup();
    const child = createActor("child", "Child", { parentId: "crate", components: [structuredClone(CHILDREN[kind]!)] });
    const before = sceneOf([crate, child]);
    sync.apply(before);
    const loaded = names("child");
    expect(loaded).not.toContain("rock");
    const dragged = sceneOf([{ ...crate, transform: { ...crate.transform, position: [100, 0, 0] } }, child]);
    // As `applyScene` in `create-engine.ts` does for a gizmo drag or a Transform edit.
    expect(isTransformOnlySceneEdit(before, dragged) && sync.applyPoses(dragged)).toBe(true);
    expect(names("child")).toEqual(loaded);
    sync.apply(sceneOf([crate, child, another]));
    expect(names("child")).toEqual(loaded);
    expect(names("crate")).toContain("rock");
  });

  it("keeps the Material it names itself, listed before or after its parent", () => {
    const child = createActor("child", "Child", { parentId: "crate", components: [mesh("child-mesh", { materialGuid: "moss" })] });
    const plain = createActor("crate", "Crate", { components: [mesh("crate-mesh")] });
    for (const parent of [crate, plain]) {
      for (const actors of [[parent, child], [child, parent]]) {
        const { sync, names } = setup();
        sync.apply(sceneOf(actors));
        expect(names("child")).toEqual(["moss"]);
        sync.apply(sceneOf([...actors, another]));
        expect(names("child")).toEqual(["moss"]);
      }
    }
  });

  it("keeps its own Model's slots", async () => {
    const { sync, names, settle } = setup();
    const actors = [
      createActor("cart", "Cart", { components: [mesh("cart-mesh", { assetGuid: "cart" })] }),
      createActor("wheel", "Wheel", { parentId: "cart", components: [mesh("wheel-mesh", { assetGuid: "wheel" })] }),
    ];
    sync.apply(sceneOf(actors));
    await settle();
    sync.apply(sceneOf([...actors, another]));
    await settle();
    expect(names("wheel")).toEqual(["moss"]);
  });

  it("keeps its Sprite on its Sorting Layer", () => {
    const { sync, assets } = setup();
    sync.setMeshAssets({ ...assets, sortingLayers: ["Background", "Default", "Foreground", "UI"] });
    const actors = ["Background", "Foreground"].map((sortingLayer) => createActor(sortingLayer, sortingLayer, {
      parentId: "crate", components: [component(`${sortingLayer}-sprite`, "SpriteComponent", { assetGuid: "hero", sortingLayer })],
    }));
    const groups = () => actors.map(({ id }) => sync.meshForActor(id)!.renderingGroupId);
    sync.apply(sceneOf([crate, ...actors]));
    sync.apply(sceneOf([crate, ...actors, another]));
    expect(groups()).toEqual([RENDERING_GROUP.background, RENDERING_GROUP.foreground]);
  });
});

it("draws a Mesh beside a Sprite, or attached to it, with the world's meshes", () => {
  const { sync, assets } = setup();
  sync.setMeshAssets({ ...assets, sortingLayers: ["Background", "Default", "Foreground", "UI"] });
  const actor = createActor("sign", "Sign", { components: [
    component("glow", "SpriteComponent", { assetGuid: "hero", sortingLayer: "Foreground" }), mesh("board"), mesh("lamp", {}, "glow"),
  ] });
  const group = (id: string) => sync.visualMeshesForActor("sign").find((part) => part.name.includes(`|${id}`))!.renderingGroupId;
  sync.apply(sceneOf([actor]));
  expect([group("glow"), group("board"), group("lamp")]).toEqual([RENDERING_GROUP.foreground, RENDERING_GROUP.world, RENDERING_GROUP.world]);
});

it("draws a component attached to another with its own Material, or none", () => {
  const { sync, scene } = setup();
  sync.apply(sceneOf([createActor("desk", "Desk", {
    components: [mesh("top", { materialGuid: "rock" }), mesh("lamp", { materialGuid: "moss" }, "top"), mesh("book", {}, "top")],
  })]));
  const material = (id: string) => scene.meshes.filter((entry) => entry.name.startsWith(`editorActor:desk|${id}`)).map((entry) => entry.material?.name ?? "none");
  expect(material("top")).toContain("rock");
  expect(material("lamp")).toContain("moss");
  expect(material("lamp")).not.toContain("rock");
  expect(material("book")).not.toContain("rock");
});

it("moves a component attached to another one onto it, through a component without a visual, and back", () => {
  const { sync, scene } = setup();
  const at = (entry: SerializedComponent, x: number): SerializedComponent => ({ ...entry, transform: { ...identitySerializedTransform(), position: [x, 0, 0] } });
  const desk = (lampParent: string | null, mountParent: string | null = null) => sceneOf([createActor("desk", "Desk", { components: [
    at(mesh("top"), 100), component("mount", "SceneComponent", {}, mountParent), at(mesh("lamp", {}, lampParent), 10),
  ] })]);
  const lampX = () => scene.getMeshByName("editorActor:desk|lamp")!.computeWorldMatrix(true).getTranslation().x;
  sync.apply(desk(null));
  expect(lampX()).toBe(10);
  sync.apply(desk("top"));
  expect(lampX()).toBe(110);
  sync.apply(desk("mount"));
  expect(lampX()).toBe(10);
  sync.apply(desk("mount", "top"));
  expect(lampX()).toBe(110);
});

describe("a visual replaced once its new asset has loaded", () => {
  it("keeps its Render Transform", async () => {
    const { sync, settle } = setup();
    const turned = { translation: [0, 0], rotation: 30, scale: [1, 1], shear: [0, 0], pivot: [0.5, 0.5] } as unknown as SerializedActor["renderTransform"];
    const picture = (textureGuid: string) => sceneOf([createActor("picture", "Picture", {
      classId: "SceneLayerActor", renderTransform: turned, components: [component("image", "2DTextureComponent", { textureGuid })],
    })], { viewportMode: "2d", overlayEditor: true } as Partial<SerializedScene>);
    const degrees = () => {
      const world = sync.meshForActor("picture")!.computeWorldMatrix(true).m;
      return Math.round(Math.atan2(world[1]!, world[0]!) * 180 / Math.PI);
    };
    sync.apply(picture("day"));
    await settle();
    const authored = degrees();
    expect(Math.abs(authored)).toBe(30);
    const first = sync.meshForActor("picture");
    sync.apply(picture("night"));
    await settle();
    expect(sync.meshForActor("picture")).not.toBe(first);
    expect(degrees()).toBe(authored);
  });

  it("keeps its collision outlines hidden while it is not selected", async () => {
    const { sync, scene, settle } = setup();
    const crate = (assetGuid: string) => sceneOf([createActor("crate", "Crate", { components: [
      mesh("m", { assetGuid }), component("c", "ColliderComponent", { shape: { kind: "box", halfExtents: { x: 50, y: 50, z: 50 } } }),
    ] })]);
    const outlines = () => scene.meshes.filter((entry) => entry.name.startsWith("editorActor:crate|c:dash:"));
    sync.apply(crate("cart"));
    await settle();
    expect(outlines().length).toBeGreaterThan(0);
    expect(outlines().some((dash) => dash.isEnabled())).toBe(false);
    sync.apply(crate("wheel"));
    await settle();
    expect(outlines().length).toBeGreaterThan(0);
    expect(outlines().some((dash) => dash.isEnabled())).toBe(false);
  });
});

it("shows an edited Sprite's new Pivot and Pixels per Unit in the open Scene", async () => {
  const { sync, assets, settle } = setup();
  const document = sceneOf([createActor("hero", "Hero", { components: [component("body", "SpriteComponent", { assetGuid: "hero" })] })]);
  sync.apply(document);
  await settle();
  const box = () => { const { minimum, maximum } = sync.meshForActor("hero")!.getBoundingInfo().boundingBox; return [minimum.x, maximum.x].map((x) => Math.round(x * 100) / 100); };
  const before = box();
  const hero = assets.spritePayloads!.get("hero")!;
  sync.setMeshAssets({ ...assets, spritePayloads: new Map([["hero", { ...hero, pivot: { x: 0, y: 0.5 }, pixelsPerUnit: hero.pixelsPerUnit * 2 }]]) });
  sync.apply(document);
  await settle();
  const after = box();
  expect(after[1]! - after[0]!).toBeCloseTo((before[1]! - before[0]!) / 2, 1);
  expect(after[0]).toBeCloseTo(0, 5);
});
