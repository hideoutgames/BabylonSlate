import type { Scene } from "@babylonjs/core/scene";
import type { AbstractEngine } from "@babylonjs/core/Engines/abstractEngine";
import { EditorLayerPreviews, type EditorLayerPreviewMaterials } from "./editor-layer-previews";
import type { MeshAssetContext } from "./mesh-assets";
import { EditorSceneSync, type EditorSceneSyncOptions } from "./editor-scene-sync";
import { createEditorViewportTools, type EditorViewportToolsContext } from "./editor-viewport-tools";
import { pickActorMeshName } from "./picking";
import type { RenderScheduler } from "./render-scheduler";
import { applySceneToBabylonScene } from "./scene-loader";
import { createRuntimeTransformTools } from "./runtime-transform-tools";
import { ViewportShadingOverlay } from "./viewport-shading-mode";

/**
 * The editor-only subsystems a scene view constructs: document sync, a document's meshes outside Play, viewport shading, the viewport's camera, gizmos
 * and gestures, and Play's runtime transform tools with their GPU pick. `createSceneEngine` reaches them only through this object, so the
 * exported game (`createGameEngine`, which passes none) never bundles them.
 */
export interface EditorEngineFeatures {
  applySceneDocument: typeof applySceneToBabylonScene;
  createSceneSync(scene: Scene, scheduler: Pick<RenderScheduler, "invalidate">, options: EditorSceneSyncOptions): EditorSceneSync;
  createViewportShading(scene: Scene): ViewportShadingOverlay;
  createViewportTools(context: EditorViewportToolsContext): ReturnType<typeof createEditorViewportTools>;
  createRuntimeTransformTools: typeof createRuntimeTransformTools;
  pickActorMeshName: typeof pickActorMeshName;
  createLayerPreviews(engine: AbstractEngine, assets: () => MeshAssetContext | undefined, onDrawn: () => void, materials?: EditorLayerPreviewMaterials): EditorLayerPreviews;
}

export const editorEngineFeatures: EditorEngineFeatures = {
  applySceneDocument: applySceneToBabylonScene,
  createSceneSync: (scene, scheduler, options) => new EditorSceneSync(scene, scheduler, options),
  createViewportShading: (scene) => new ViewportShadingOverlay(scene),
  createViewportTools: createEditorViewportTools,
  createRuntimeTransformTools,
  pickActorMeshName,
  createLayerPreviews: (engine, assets, onDrawn, materials) => new EditorLayerPreviews(engine, assets, onDrawn, materials),
};
