import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { CreateLines } from "@babylonjs/core/Meshes/Builders/linesBuilder";
import { CreatePlane } from "@babylonjs/core/Meshes/Builders/planeBuilder";
import type { Scene } from "@babylonjs/core/scene";
import { layerComponentQuad, parseLayerComponentProperties } from "@haptic/core";
import { markEditorGuideFrame, markEditorHelperMesh } from "./helper-mesh";
import type { MeshAssetContext } from "./mesh-assets";
import { setUnlitMaterial, type UnlitMaterialKey } from "./unlit-material";

const PREVIEW_QUAD: UnlitMaterialKey = { textured: true, backFaceCulling: false, fog: false, role: "helper", imageProcessing: "atlas" };
const OUTLINE_COLOR = new Color3(1, 0.55, 0.1);

/**
 * A Layer Component in the Scene or Prefab editor: its canvas on a quad the size the component draws in Play (Draw
 * Size over Pixels per Unit, placed by its Pivot), showing the source's preview. In Screen space it turns to face the
 * camera and carries an orange outline, since Play draws it on screen at its pixel size instead.
 */
export function createEditorLayerComponentMesh(scene: Scene, name: string, properties: Record<string, unknown>, assets?: MeshAssetContext): Mesh {
  const parsed = parseLayerComponentProperties(properties);
  const quad = layerComponentQuad(parsed);
  const root = new Mesh(name, scene);
  const plane = CreatePlane(`${name}|layerCanvas`, { width: quad.width, height: quad.height, sideOrientation: parsed.twoSided || parsed.space === "screen" ? Mesh.DOUBLESIDE : Mesh.FRONTSIDE }, scene);
  plane.parent = root;
  plane.position.set(quad.offsetX, quad.offsetY, 0);
  const texture = assets?.layerPreviewTexture?.(properties) ?? null;
  setUnlitMaterial(plane, PREVIEW_QUAD, {
    texture, color: [1, 1, 1], alpha: texture ? 1 : 0.15, cutoff: 0, blend: true, textureAlpha: true, twoSided: true,
  });
  if (parsed.space === "screen") {
    root.billboardMode = Mesh.BILLBOARDMODE_ALL;
    const left = quad.offsetX - quad.width / 2, right = quad.offsetX + quad.width / 2;
    const bottom = quad.offsetY - quad.height / 2, top = quad.offsetY + quad.height / 2;
    const outline = CreateLines(`${name}|layerOutline`, {
      points: [new Vector3(left, bottom, 0), new Vector3(right, bottom, 0), new Vector3(right, top, 0), new Vector3(left, top, 0), new Vector3(left, bottom, 0)],
    }, scene);
    outline.color = OUTLINE_COLOR;
    outline.isPickable = false;
    outline.parent = root;
    markEditorHelperMesh(outline);
    markEditorGuideFrame(outline);
  }
  return root;
}
