import { afterEach, describe, expect, it, vi } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { Scene } from "@babylonjs/core/scene";
import {
  createActor, createDefaultLayerComponentProperties, createDefaultScene, createText2DComponent, layerComponentPreviewKey, type SerializedActor, type SerializedScene,
} from "@haptic/core";
import { createDefaultMaterialDocument, type MaterialDocument } from "@haptic/shader-graph";
import { createEngine } from "./editor-engine";
import { EditorLayerPreviews, type EditorLayerPreviewEntry } from "./editor-layer-previews";
import { adaptNullEngineFrameGraph } from "./framegraph-test-fixtures";
import type { MeshAssetContext } from "./mesh-assets";
import { drawsInOverlayPaintOrder, overlayHardCutouts, overlaySortKey } from "./overlay-paint-order";
import { encodeRgbaPng } from "./png-encode";
import { ResourceCache } from "./resource-cache";
import { unlitAlphaUse, unlitBinding } from "./unlit-material-blocks";

class FakeCanvas {
  width = 256;
  height = 256;
  clientWidth = 256;
  clientHeight = 256;
  addEventListener(): void {}
  removeEventListener(): void {}
  getBoundingClientRect() {
    return { left: 0, top: 0, width: this.clientWidth, height: this.clientHeight };
  }
}

const cleanups: Array<() => void> = [];
afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()?.();
  vi.restoreAllMocks();
});

const image = (id: string, classId: string, properties: Record<string, unknown>): SerializedActor =>
  createActor(id, id, { classId: "SceneLayerActor", components: [{ id: "c", classId, properties }] });
const component = { ...createDefaultLayerComponentProperties(), layerAssetGuid: "hud", drawSize: [200, 100] };
/** What the host tells the previews about that component's source, a Scene Layer holding `content`. */
const entryOf = (...content: SerializedActor[]) => {
  const scene: SerializedScene = { ...createDefaultScene("2d"), overlayEditor: true, actors: content };
  return { key: layerComponentPreviewKey(component)!, scene, drawSize: [200, 100] as const };
};
type PreviewCase = { scene: Scene; entry: EditorLayerPreviewEntry };
const pixels = (value: number) => encodeRgbaPng(4, 4, new Uint8Array(64).fill(value));

/** An editor view of a Scene whose Layer Component shows a Scene Layer holding `content`, and that preview's mesh of an actor. */
async function previewing(content: SerializedActor, assets: (cache: MeshAssetContext["resourceCache"]) => MeshAssetContext, materials = new Map<string, MaterialDocument>()) {
  const engine = adaptNullEngineFrameGraph(new NullEngine());
  const handle = createEngine(new FakeCanvas() as unknown as HTMLCanvasElement, { sharedEngine: engine, editor: true, materialDocuments: materials });
  cleanups.push(() => { handle.dispose(); engine.dispose(); });
  handle.setMeshAssets(assets(handle.resourceCache));
  handle.editor!.setLayerPreviews([entryOf(content)]);
  handle.loadScene({ ...createDefaultScene(), actors: [createActor("screen", "Screen", { components: [{ id: "layer", classId: "LayerComponent", properties: component }] })] });
  const mesh = (): AbstractMesh | null => engine.scenes.filter((entry) => entry !== handle.scene)
    .map((entry) => entry.getMeshByName(`editorActor:${content.id}`)).find((entry) => entry !== null) ?? null;
  await vi.waitFor(() => expect(mesh()).not.toBeNull());
  return { handle, mesh };
}

describe("a Layer Component's preview", () => {
  it("goes with the view that shows it, leaving the shared Engine no Scene or render target", async () => {
    const engine = adaptNullEngineFrameGraph(new NullEngine());
    cleanups.push(() => engine.dispose());
    const held = () => ({ scenes: engine.scenes.length, targets: engine._renderTargetWrapperCache.length });
    const open = async () => {
      const handle = createEngine(new FakeCanvas() as unknown as HTMLCanvasElement, { sharedEngine: engine, editor: true });
      handle.editor!.setLayerPreviews([entryOf(image("photo", "2DTextureComponent", {}))]);
      handle.loadScene({ ...createDefaultScene(), actors: [createActor("screen", "Screen", { components: [{ id: "layer", classId: "LayerComponent", properties: component }] })] });
      await vi.waitFor(() => expect(engine.scenes.some((scene) => scene !== handle.scene && scene.getMeshByName("editorActor:photo"))).toBe(true));
      handle.dispose();
      // A view on a shared Engine gives its Scene back once its native work is released.
      await vi.waitFor(() => { engine.beginFrame(); engine.endFrame(); expect(engine.scenes).not.toContain(handle.scene); });
    };
    await open();
    await vi.waitFor(() => expect(engine.scenes).toHaveLength(0));
    const first = held();
    await open();
    await vi.waitFor(() => expect(held()).toEqual(first));
  });

  it("draws as Play draws the layer: in hierarchy order, also after an edit reorders it, its text's edges smooth", async () => {
    const engine = adaptNullEngineFrameGraph(new NullEngine());
    const previews = new EditorLayerPreviews(engine, () => undefined, () => {});
    cleanups.push(() => { void previews.dispose(); engine.dispose(); });
    const settled = () => vi.waitFor(() => { previews.renderPending(); expect(previews.pending).toBe(false); });
    const scene = previews.texture(component)!.getScene()!;
    const text = (id: string) => image(id, "2DTextComponent", { ...createText2DComponent("c").properties, text: "Gate" });
    const glyphs = (id: string) => scene.getMeshByName(`editorActor:${id}`)!.getChildMeshes(false);
    const over = (front: string, back: string) => overlaySortKey(glyphs(front)[0]!) > overlaySortKey(glyphs(back)[0]!);
    previews.set([entryOf(text("gate"), text("wall"))]);
    await settled();
    expect(over("wall", "gate")).toBe(true);
    const drawn = [...glyphs("gate"), ...glyphs("wall")];
    expect(drawn.every(drawsInOverlayPaintOrder)).toBe(true);
    expect(overlayHardCutouts(scene)).toBe(false);
    expect(drawn.map((mesh) => unlitAlphaUse(mesh, unlitBinding(mesh)))).toEqual(drawn.map(() => -2));
    previews.set([entryOf(text("wall"), text("gate"))]);
    expect(previews.pending).toBe(true);
    await settled();
    expect(over("gate", "wall")).toBe(true);
  });

  it("shows a Texture edited after it was drawn, as the Scene does", async () => {
    const install = (width: number, height: number) => (resourceCache: MeshAssetContext["resourceCache"]): MeshAssetContext =>
      ({ resourceCache, textureBytes: new Map([["photo", pixels(200)]]), texturePixelSizes: new Map([["photo", { width, height }]]) });
    const { handle, mesh } = await previewing(image("picture", "2DTextureComponent", { textureGuid: "photo" }), install(4, 4));
    const size = () => { const { extendSize } = mesh()!.getBoundingInfo().boundingBox; return [extendSize.x * 2, extendSize.y * 2]; };
    expect(size()).toEqual([4, 4]);
    handle.setMeshAssets(install(64, 32)(handle.resourceCache));
    await vi.waitFor(() => expect(size()).toEqual([64, 32]));
  });

  it("shows a Material repaired after it was drawn", async () => {
    const badge = createDefaultMaterialDocument("Badge", "ui");
    const broken = { ...badge, nodes: [...badge.nodes, { id: "gone", type: "math.doesNotExist", position: { x: 0, y: 0 }, properties: {} }] };
    const { handle, mesh } = await previewing(image("badge", "2DMaterialComponent", { materialGuid: "badge" }), (resourceCache) => ({ resourceCache }),
      new Map([["badge", broken]]));
    expect(mesh()!.material?.name).not.toBe("material:badge:unlit");
    handle.batchEditorApply!(() => handle.setMaterialDocuments(new Map([["badge", badge]])));
    await vi.waitFor(() => expect(mesh()!.material?.name).toBe("material:badge:unlit"));
  });

  it("takes an asset change only while it is shown, and catches up once it is shown again", async () => {
    const engine = adaptNullEngineFrameGraph(new NullEngine());
    const resourceCache = new ResourceCache();
    let photo = { width: 4, height: 4 };
    const previews = new EditorLayerPreviews(engine, () => ({ resourceCache, textureBytes: new Map([["photo", pixels(200)]]), texturePixelSizes: new Map([["photo", photo]]) }), () => {});
    cleanups.push(() => { void previews.dispose(); engine.dispose(); });
    const settled = () => vi.waitFor(() => { previews.renderPending(); expect(previews.pending).toBe(false); });
    // The same component at two Draw Sizes, as scrubbing the row leaves them: a preview each.
    const drawnAt = (drawSize: [number, number]): PreviewCase => {
      const properties = { ...component, drawSize };
      return { scene: previews.texture(properties)!.getScene()!,
        entry: { ...entryOf(image("picture", "2DTextureComponent", { textureGuid: "photo" })), key: layerComponentPreviewKey(properties)!, drawSize } };
    };
    const before = drawnAt([200, 100]), after = drawnAt([300, 100]);
    const width = ({ scene }: PreviewCase) => scene.getMeshByName("editorActor:picture")!.getBoundingInfo().boundingBox.extendSize.x * 2;
    previews.set([before.entry]);
    await settled();
    previews.set([after.entry]);
    await settled();
    photo = { width: 64, height: 32 };
    previews.refresh();
    await settled();
    expect([width(before), width(after)]).toEqual([4, 64]);
    previews.set([before.entry]);
    await settled();
    expect(width(before)).toBe(64);
  });

  it("draws again in a restored graphics context, whose targets are empty", async () => {
    const engine = adaptNullEngineFrameGraph(new NullEngine());
    const onDrawn = vi.fn();
    const previews = new EditorLayerPreviews(engine, () => undefined, onDrawn);
    cleanups.push(() => { void previews.dispose(); engine.dispose(); });
    const settled = () => vi.waitFor(() => { previews.renderPending(); expect(previews.pending).toBe(false); });
    previews.texture(component);
    previews.set([entryOf(image("picture", "2DTextureComponent", {}))]);
    await settled();
    onDrawn.mockClear();
    engine.onContextRestoredObservable.notifyObservers(engine);
    expect(previews.pending).toBe(true);
    // The view that shows it is asked for a frame.
    expect(onDrawn).toHaveBeenCalled();
    await settled();
  });

  it("draws again once a Texture its new content waited for has loaded", async () => {
    const engine = adaptNullEngineFrameGraph(new NullEngine());
    const resourceCache = new ResourceCache();
    const acquire = resourceCache.acquireTexture.bind(resourceCache);
    let load!: () => void;
    const loaded = new Promise<void>((resolve) => { load = resolve; });
    vi.spyOn(resourceCache, "acquireTexture").mockImplementation((...args) => {
      const lease = acquire(...args);
      return args[0] === "night" ? Object.create(lease, { ready: { value: loaded.then(() => lease.ready) } }) as typeof lease : lease;
    });
    const previews = new EditorLayerPreviews(engine, () => ({ resourceCache, textureBytes: new Map([["day", pixels(200)], ["night", pixels(20)]]) }), () => {});
    cleanups.push(() => { void previews.dispose(); engine.dispose(); });
    const settled = () => vi.waitFor(() => { previews.renderPending(); expect(previews.pending).toBe(false); });
    const scene = previews.texture(component)!.getScene()!;
    previews.set([entryOf(image("picture", "2DTextureComponent", { textureGuid: "day" }))]);
    await settled();
    const day = scene.getMeshByName("editorActor:picture");
    previews.set([entryOf(image("picture", "2DTextureComponent", { textureGuid: "night" }))]);
    await settled();
    expect(scene.getMeshByName("editorActor:picture")).toBe(day);

    load();
    await vi.waitFor(() => expect(scene.getMeshByName("editorActor:picture")).not.toBe(day));
    expect(previews.pending).toBe(true);
    await settled();
  });
});
