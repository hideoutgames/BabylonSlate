import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { afterEach, expect, it } from "vitest";
import { createActor, createDefaultScene, createText2DComponent } from "@haptic/core";
import { EditorLayerPreviews, layerPreviewKey } from "./editor-layer-previews";
import { adaptNullEngineFrameGraph } from "./framegraph-test-fixtures";
import { drawsInOverlayPaintOrder, overlayHardCutouts, overlaySortKey } from "./overlay-paint-order";
import { editorMeshName } from "./scene-loader";
import { unlitAlphaUse, unlitBinding } from "./unlit-material-blocks";

const engines: NullEngine[] = [];
afterEach(() => { while (engines.length) engines.pop()!.dispose(); });

it("draws a Layer Component's preview as Play draws the layer: in hierarchy order, its text's edges smooth", async () => {
  const engine = adaptNullEngineFrameGraph(new NullEngine());
  engines.push(engine);
  const text = (id: string) => {
    const component = createText2DComponent(`${id}-text`);
    return createActor(id, id, { classId: "SceneLayerActor", components: [{ ...component, properties: { ...component.properties, text: "Gate" } }] });
  };
  const scene = createDefaultScene();
  scene.viewportMode = "2d";
  scene.actors = [text("under"), text("over")];
  const properties = { layerAssetGuid: "panel", drawSize: [200, 100] };
  const key = layerPreviewKey(properties)!;
  const previews = new EditorLayerPreviews(engine, () => undefined, () => {});
  previews.set([{ key, scene, drawSize: [200, 100] }]);
  const preview = previews.texture(properties)!.getScene()!;
  const glyphs = (id: string) => preview.getMeshByName(editorMeshName(id))?.getChildMeshes(false) ?? [];
  await expect.poll(() => glyphs("over").length).toBeGreaterThan(0);
  const drawn: AbstractMesh[] = [...glyphs("under"), ...glyphs("over")];
  expect(drawn.every(drawsInOverlayPaintOrder)).toBe(true);
  expect(overlaySortKey(glyphs("over")[0]!)).toBeGreaterThan(overlaySortKey(glyphs("under")[0]!));
  expect(overlayHardCutouts(preview)).toBe(false);
  expect(drawn.map((mesh) => unlitAlphaUse(mesh, unlitBinding(mesh)))).toEqual(drawn.map(() => -2));
  previews.dispose();
});
