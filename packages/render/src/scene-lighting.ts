import { FrameSet } from "@haptic/core";
import "./texture-quality";
import { lightsInCreationOrder, syncForwardLightPolicy } from "./light-policy";
import { sceneRenderingSettings } from "./render-settings";
import { markSceneReadinessDirty, notifySceneReceiversChanged } from "./scene-readiness-signal";
import type { Light } from "@babylonjs/core/Lights/light";
import type { Material } from "@babylonjs/core/Materials/material";
import type { Observer } from "@babylonjs/core/Misc/observable";
import type { Scene } from "@babylonjs/core/scene";
import { HAPTIC_LIGHT_MAXIMUM, hapticLightLimits, selectHapticLights, writeHapticLights } from "./haptic-lights";
import { installLightFreeMeshes, isLightFreeMesh } from "./light-free-meshes";
import { NodeTable } from "./node-table";
import { isSelectionVariant, selectionVariantCount } from "./selection-variants";

type SceneLighting = { sync: () => void; invalidate: () => void; limits: () => string[]; settledLightless: () => boolean };

const lightingByScene = new WeakMap<Scene, SceneLighting>();

/**
 * Select the effective lights (the light block's admission) without changing
 * authored Enabled values, and write the block.
 */
export function syncSceneLighting(scene: Scene): void {
  sceneLighting(scene).sync();
}

function sceneLighting(scene: Scene): SceneLighting {
  let lighting = lightingByScene.get(scene);
  if (!lighting) {
    lighting = installSceneLighting(scene);
    lightingByScene.set(scene, lighting);
  }
  return lighting;
}

/**
 * Whether `syncSceneLighting` would change nothing now because `scene` holds no light and its empty block is already
 * written: no Material joined, no flag changed and nothing invalidated it since. False before the first sync.
 */
export function sceneLightingSettledWithoutLights(scene: Scene): boolean {
  return lightingByScene.get(scene)?.settledLightless() ?? false;
}

export function sceneLightingLimits(scene: Scene): string[] {
  return [
    ...scene.lights.flatMap((light) => typeof light.metadata?.areaLight?.error === "string" ? [`${light.name}: ${light.metadata.areaLight.error}`] : []),
    ...(lightingByScene.get(scene)?.limits() ?? []),
    ...hapticLightLimits(scene),
  ];
}

function installSceneLighting(scene: Scene): SceneLighting {
  // Budget changes toggle lights every few frames; meshes whose Materials read none skip Babylon's light-dirty marks.
  installLightFreeMeshes(scene);
  let dirty = true;
  let lightCount = -1;
  let materialCount = -1;
  let sceneLightsEnabled = scene.lightsEnabled;
  let sceneShadowsEnabled = scene.shadowsEnabled;
  // The enabled lights, in any order: the block reads them as data, so their order changes no receiver.
  let enabledLights = new FrameSet<Light>(new NodeTable<number>());
  let nextEnabled = new FrameSet<Light>(new NodeTable<number>());
  let admission: ReturnType<typeof syncForwardLightPolicy> = {
    requested: 0,
    admitted: 0,
    limited: [],
  };
  const watchedLights = new Map<Light, Observer<boolean>>();
  const invalidate = () => {
    dirty = true;
  };
  // A selection pass's own variants read no light (`selection-variants.ts`).
  const materials = () => scene.materials.length - selectionVariantCount(scene);
  const materialsChanged = (material: Material) => { if (!isSelectionVariant(material)) invalidate(); };
  const watchLight = () => {
    dirty = true;
  };
  // The last sync wrote the block of a Scene without lights.
  let wroteLightless = false;
  // A Scene without lights (a Scene Layer) admits and writes nothing new once its empty block is written: a sync,
  // several per frame, changes nothing until a light or Material joins or a flag below changes.
  const settledLightless = (): boolean =>
    wroteLightless && !dirty && !scene.lights.length && materialCount === materials() &&
    sceneLightsEnabled === scene.lightsEnabled && sceneShadowsEnabled === scene.shadowsEnabled;

  const sync = (): void => {
    if (scene.isDisposed) return;
    if (settledLightless()) return;
    // Selection precedes the collection fast path: camera/light movement and
    // priority changes need no scene membership or Enabled event.
    admission = syncForwardLightPolicy(scene, Math.max(0, sceneRenderingSettings(scene).localLightBudget), selectHapticLights);
    // HapticLightingBlock reads the admitted lights from one block, rewritten each frame; its Materials hold no light defines.
    writeHapticLights(scene);
    wroteLightless = !scene.lights.length;
    nextEnabled.clear();
    let enabledChanged = false;
    for (const light of scene.lights) {
      if (!light.isEnabled()) continue;
      nextEnabled.add(light);
      if (!enabledLights.has(light)) enabledChanged = true;
    }
    const changed =
      sceneLightsEnabled !== scene.lightsEnabled ||
      sceneShadowsEnabled !== scene.shadowsEnabled ||
      enabledChanged ||
      nextEnabled.size !== enabledLights.size;
    // Babylon defers its new-entity observables. These O(1) checks also catch
    // objects constructed immediately before prewarm or the first render.
    if (!dirty && lightCount === scene.lights.length && materialCount === materials() && !changed) return;
    dirty = false;
    // Light membership changed; the cached strict readiness result no longer describes the effects the meshes whose
    // Materials read Babylon's lights will build. A light-free mesh's variants hold no light define (lit graph Materials
    // read the block as data), so its readiness stands.
    markSceneReadinessDirty(scene, "sceneLighting", scene.meshes.filter((mesh) => !isLightFreeMesh(mesh)));
    lightCount = scene.lights.length;
    materialCount = materials();
    sceneLightsEnabled = scene.lightsEnabled;
    sceneShadowsEnabled = scene.shadowsEnabled;
    const liveLights = new Set(scene.lights);
    for (const [light, observer] of watchedLights) {
      if (liveLights.has(light)) continue;
      light.onEffectiveEnabledStateChangedObservable.remove(observer);
      watchedLights.delete(light);
    }
    for (const light of liveLights) {
      if (watchedLights.has(light)) continue;
      watchedLights.set(
        light,
        light.onEffectiveEnabledStateChangedObservable.add(watchLight),
      );
    }
    const previousEnabled = enabledLights;
    enabledLights = nextEnabled;
    nextEnabled = previousEnabled;
    if (changed) notifySceneReceiversChanged(scene);
  };

  const beforeRender = scene.onBeforeRenderObservable.add(sync);
  const lightAdded = scene.onNewLightAddedObservable.add(invalidate);
  const lightRemoved = scene.onLightRemovedObservable.add(invalidate);
  const materialAdded = scene.onNewMaterialAddedObservable.add(materialsChanged);
  const materialRemoved = scene.onMaterialRemovedObservable.add(materialsChanged);
  const restored = scene
    .getEngine()
    .onContextRestoredObservable.add(invalidate);
  scene.onDisposeObservable.addOnce(() => {
    scene.onBeforeRenderObservable.remove(beforeRender);
    scene.onNewLightAddedObservable.remove(lightAdded);
    scene.onLightRemovedObservable.remove(lightRemoved);
    scene.onNewMaterialAddedObservable.remove(materialAdded);
    scene.onMaterialRemovedObservable.remove(materialRemoved);
    scene.getEngine().onContextRestoredObservable.remove(restored);
    for (const [light, observer] of watchedLights) {
      light.onEffectiveEnabledStateChangedObservable.remove(observer);
    }
    watchedLights.clear();
    lightingByScene.delete(scene);
  });
  return {
    sync,
    invalidate,
    settledLightless,
    limits: () => {
      if (!admission.limited.length) return [];
      const limited = `Limited: ${lightsInCreationOrder(admission.limited)
        .slice(0, 16)
        .map((light) => light.name)
        .join(", ")}${admission.limited.length > 16 ? ", …" : ""}`;
      const local = sceneRenderingSettings(scene).localLightBudget;
      const maximum = HAPTIC_LIGHT_MAXIMUM;
      return [
        `Light block: ${admission.admitted}/${admission.requested} requested lights admitted; ${local} scalability local lights; this device draws at most ${maximum.point} point, ${maximum.spot} spot, ${maximum.rect} rect area and ${maximum.directional} directional lights and one fill. ${limited}`,
      ];
    },
  };
}
