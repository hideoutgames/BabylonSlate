import { afterEach, describe, expect, it } from "vitest";
import { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { Node } from "@babylonjs/core/node";
import { createDefaultTilemapPayload, normalizeTilesetPayload, setTile } from "@haptic/assets";
import { createActor, createDefaultScene, type SerializedActor, type SerializedComponent, type SerializedScene } from "@haptic/core";
import { createTestEngine } from "./test-support/test-engine";
import { EditorSceneSync } from "./editor-scene-sync";
import type { MeshAssetContext } from "./mesh-assets";

const handles: Array<ReturnType<typeof createTestEngine>> = [];
afterEach(() => {
  for (const { scene, engine } of handles.splice(0)) {
    scene.dispose();
    engine.dispose();
  }
});

function tilemapAssets(): MeshAssetContext {
  const base = setTile(createDefaultTilemapPayload(), "layer-1", 0, 0, 1);
  const map = { ...setTile(base, "layer-1", 40, 0, 1), tilesets: [{ guid: "atlas", firstGid: 1, tileCount: 1 }] };
  return { tilemaps: new Map([["map", map]]), tilesets: new Map([["atlas", normalizeTilesetPayload({})]]) };
}

function syncFor(assets?: MeshAssetContext) {
  const handle = createTestEngine();
  handles.push(handle);
  const sync = new EditorSceneSync(handle.scene);
  if (assets) sync.setMeshAssets(assets);
  return sync;
}

/** The meshes of an actor that `counts`, by name, without descending into another actor's root. */
function meshesOf(sync: EditorSceneSync, scene: SerializedScene, actorId: string, counts: (mesh: AbstractMesh) => boolean): string[] {
  const others = new Set(scene.actors.filter((actor) => actor.id !== actorId).map((actor) => sync.meshForActor(actor.id)));
  const names: string[] = [];
  const pending: Node[] = [sync.meshForActor(actorId)!];
  for (let node = pending.pop(); node; node = pending.pop()) {
    if (others.has(node as never)) continue;
    if (node instanceof AbstractMesh && node.isEnabled() && node.isVisible && node.getTotalVertices() > 0 && counts(node)) names.push(node.name);
    pending.push(...node.getChildren());
  }
  return names.sort();
}
/**
 * The meshes an actor draws (Babylon selects only an enabled `isVisible` mesh with vertices; a zero `visibility` pick
 * plane or origin draws nothing).
 */
const drawn = (sync: EditorSceneSync, scene: SerializedScene, actorId: string) => meshesOf(sync, scene, actorId, (mesh) => mesh.visibility > 0);
/** The meshes a click on an actor can meet, a pick plane or origin that draws nothing included. */
const clickable = (sync: EditorSceneSync, scene: SerializedScene, actorId: string) => meshesOf(sync, scene, actorId, (mesh) => mesh.isPickable);

const layerScene = (actors: SerializedActor[]): SerializedScene => ({ ...createDefaultScene("2d"), actors });
const worldScene = (actors: SerializedActor[]): SerializedScene => ({ ...createDefaultScene(), actors });
const layerActor = (id: string, components: SerializedComponent[], extra: Partial<SerializedActor> = {}): SerializedActor =>
  ({ ...createActor(id, id, { classId: "SceneLayerActor", components }), ...extra });
const component = (id: string, classId: string, properties: Record<string, unknown> = {}, extra: Partial<SerializedComponent> = {}): SerializedComponent =>
  ({ id, classId, properties, ...extra });

/** Hides an actor the way the editor does: a Scene Layer element's Visibility, a world actor's Visible. */
const hideActor = (actor: SerializedActor, layer: boolean): SerializedActor =>
  layer ? { ...actor, visibility: "collapsed" } : { ...actor, visible: false };

/** Visuals whose drawing is in child meshes of the part (`child` names one): glyphs, control parts and labels, thumbs, chunks, outlines. */
const VISUALS: Array<{ name: string; layer: boolean; components: SerializedComponent[]; child: RegExp; assets?: () => MeshAssetContext }> = [
  { name: "2D Text", layer: true, components: [component("c", "2DTextComponent", { text: "Hi there" })], child: /^editorActor:a:glyphs:/ },
  { name: "2D Rich Text", layer: true, components: [component("c", "2DRichTextComponent", { text: "Hi <b>there</b>" })], child: /^editorActor:a:glyphs:/ },
  { name: "2D Slider", layer: true, components: [component("c", "2DSliderComponent", { value: 0.5 })], child: /^editorActor:a:(track|fill|thumb)$/ },
  { name: "2D Checkbox", layer: true, components: [component("c", "2DCheckboxComponent", { checked: true })], child: /^editorActor:a:indicator$/ },
  { name: "2D Numeric Input, with text labels", layer: true, components: [component("c", "2DNumericInputComponent", { value: 42 })], child: /^editorActor:a:label:glyphs:/ },
  { name: "2D Joystick", layer: true, components: [component("c", "2DJoystickComponent")], child: /^editorActor:a-joystick$/ },
  { name: "Tilemap", layer: false, components: [component("c", "TilemapComponent", { assetGuid: "map" })], child: /^editorActor:a:layer-1:/, assets: tilemapAssets },
  { name: "Nav Mesh Blocker", layer: false, components: [component("c", "NavMeshBlockerComponent")], child: /^editorActor:a\|c:outline/ },
];

describe("editor visibility hides everything a visual draws", () => {
  it.each(VISUALS)("$name: hidden and shown again as a whole", ({ layer, components, child, assets }) => {
    const sync = syncFor(assets?.());
    const actor = layer ? layerActor("a", components) : createActor("a", "a", { components });
    const sceneOf = layer ? layerScene : worldScene;
    const shown = sceneOf([actor]);
    sync.apply(shown);
    const before = drawn(sync, shown, "a");
    // The case at stake: the visual draws through child meshes, which Babylon does not hide with their parent.
    expect(before.filter((name) => child.test(name))).not.toEqual([]);

    const hidden = sceneOf([hideActor(actor, layer)]);
    sync.apply(hidden);
    expect(drawn(sync, hidden, "a")).toEqual([]);

    sync.apply(shown);
    expect(drawn(sync, shown, "a")).toEqual(before);
  });

  it("hides a 2D Text that is the actor's only visual by its own Visibility, and its glyphs rebuilt while hidden", () => {
    const sync = syncFor();
    const text = (value: string, visibility?: string) =>
      layerScene([layerActor("a", [component("c", "2DTextComponent", { text: value, ...(visibility ? { visibility } : {}) })])]);
    sync.apply(text("Hi"));
    expect(drawn(sync, text("Hi"), "a").length).toBeGreaterThan(0);
    sync.apply(text("Hi", "collapsed"));
    expect(drawn(sync, text("Hi"), "a")).toEqual([]);
    // A new text rebuilds the glyphs: they come out hidden, and show with the text.
    sync.apply(text("Hello world", "collapsed"));
    expect(drawn(sync, text("Hello world"), "a")).toEqual([]);
    sync.apply(text("Hello world"));
    expect(drawn(sync, text("Hello world"), "a").length).toBeGreaterThan(0);
  });

  it("hides one component of an actor with several, leaving the others and an attached one their own Visibility", () => {
    const sync = syncFor();
    const scene = (surface?: string, label?: string, badge?: string) => layerScene([layerActor("a", [
      component("surface", "2DTextureComponent", surface ? { visibility: surface } : {}),
      // Attached under the surface: its mesh sits below the surface's.
      component("label", "2DTextComponent", { text: "Hi", ...(label ? { visibility: label } : {}) }, { parentId: "surface" }),
      component("badge", "2DCheckboxComponent", { checked: true, ...(badge ? { visibility: badge } : {}) }),
    ])]);
    const owners = (names: string[]) => [...new Set(names.map((name) => /\|([a-z]+)/.exec(name)?.[1]))].sort();
    sync.apply(scene());
    const all = drawn(sync, scene(), "a");
    expect(owners(all)).toEqual(["badge", "label", "surface"]);

    sync.apply(scene(undefined, "collapsed"));
    expect(owners(drawn(sync, scene(), "a"))).toEqual(["badge", "surface"]);
    sync.apply(scene(undefined, undefined, "collapsed"));
    expect(owners(drawn(sync, scene(), "a"))).toEqual(["label", "surface"]);
    // Collapsed reaches what the surface holds, so its attached label goes too; the sibling stays.
    sync.apply(scene("collapsed"));
    expect(owners(drawn(sync, scene(), "a"))).toEqual(["badge"]);
    // Hidden at component level, the label stays hidden when its actor shows again.
    sync.apply(layerScene([hideActor(scene(undefined, "collapsed").actors[0]!, true)]));
    expect(drawn(sync, scene(), "a")).toEqual([]);
    sync.apply(scene(undefined, "collapsed"));
    expect(owners(drawn(sync, scene(), "a"))).toEqual(["badge", "surface"]);
    sync.apply(scene());
    expect(drawn(sync, scene(), "a")).toEqual(all);
  });

  it("leaves a child actor attached under a hidden world actor its own visibility", () => {
    const sync = syncFor(tilemapAssets());
    const parent = createActor("parent", "Parent", { components: [component("c", "2DTextComponent", { text: "Parent" })] });
    const child = { ...createActor("child", "Child", { components: [component("c", "TilemapComponent", { assetGuid: "map" })] }), parentId: "parent" };
    // The child first, so the parent's visibility is written after the child's.
    const scene = (visible: boolean) => worldScene([child, { ...parent, visible }]);
    sync.apply(scene(true));
    expect(sync.meshForActor("child")!.parent).toBe(sync.meshForActor("parent"));
    const childDrawn = drawn(sync, scene(true), "child");
    expect(childDrawn.length).toBeGreaterThan(0);
    sync.apply(scene(false));
    expect(drawn(sync, scene(false), "parent")).toEqual([]);
    expect(drawn(sync, scene(false), "child")).toEqual(childDrawn);
    sync.apply(scene(true));
    expect(drawn(sync, scene(true), "parent").length).toBeGreaterThan(0);
    expect(drawn(sync, scene(true), "child")).toEqual(childDrawn);
  });
});

describe("locking takes everything a visual draws from under the pointer", () => {
  it.each([
    ...VISUALS,
    { name: "Water Removal Volume", layer: false, components: [component("c", "WaterRemovalVolumeComponent")], assets: undefined },
    { name: "Scene Streaming, with the label it makes", layer: false, components: [component("c", "SceneStreamingComponent", { sceneName: "Cave" })], assets: undefined },
  ])("$name: locked, unlocked, and unlocked after it loaded locked", ({ layer, components, assets }) => {
    const actor = layer ? layerActor("a", components) : createActor("a", "a", { components });
    const sceneOf = layer ? layerScene : worldScene;
    const [unlocked, locked] = [sceneOf([actor]), sceneOf([{ ...actor, locked: true }])];
    const sync = syncFor(assets?.());
    sync.apply(unlocked);
    const before = clickable(sync, unlocked, "a");
    expect(before).not.toEqual([]);
    sync.apply(locked);
    expect(clickable(sync, locked, "a")).toEqual([]);
    sync.apply(unlocked);
    expect(clickable(sync, unlocked, "a")).toEqual(before);

    const loadedLocked = syncFor(assets?.());
    loadedLocked.apply(locked);
    expect(clickable(loadedLocked, locked, "a")).toEqual([]);
    loadedLocked.apply(unlocked);
    expect(clickable(loadedLocked, unlocked, "a")).toEqual(before);
  });
});
