import { UNITS_PER_METRE } from "@haptic/core";
import { sceneShadowController } from "./shadow-controller";
import { isForwardLightExcluded } from "./light-policy";
import { AUTHORED_LIGHT_PREFIX, authoredLight2DRecord } from "./scene-illumination";
import { is2DLightLimited } from "./lights-2d";
import type { AbstractEngine } from "@babylonjs/core/Engines/abstractEngine";
import type { Light } from "@babylonjs/core/Lights/light";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import type { SerializedActor } from "@haptic/core";
import { engineBillboardUrl } from "./default-billboard/urls";
import { createEngineTextureFromUrl } from "./resource-cache";
import { RENDERING_GROUP } from "./sorting";
import { isUnlitMaterial, setUnlitMaterial, type UnlitMaterialKey } from "./unlit-material";
import { unlitBinding, updateUnlitBinding } from "./unlit-material-blocks";

/** A light or camera icon from both sides, blended by its coverage; editor helpers draw without fog. */
const BILLBOARD_MATERIAL: UnlitMaterialKey = { textured: true, backFaceCulling: false, fog: false, role: "helper" };

const EDITOR_BILLBOARD_ICONS = [
  "default",
  "point_light",
  "spot_light",
  "directional_light",
  "camera",
  "audio",
  "particle",
  "navmesh",
] as const;
export type EditorBillboardIcon = (typeof EDITOR_BILLBOARD_ICONS)[number];

const BILLBOARD_KIND_PREFIX = "billboard:";
const BILLBOARD_SIZE = 0.5 * UNITS_PER_METRE;
/** Later than the editor grid so helper icons are not sorted behind the plane. */
const EDITOR_BILLBOARD_ALPHA_INDEX = 1000;
const DEFAULT_FILL = new Color3(1, 1, 1);
const LIMITED_FILL = new Color3(1, 1, 0);
const DISABLED_FILL = new Color3(1, 0, 0);
const LIGHT_ICONS = new Set<EditorBillboardIcon>([
  "point_light",
  "spot_light",
  "directional_light",
]);

const texturesByEngine = new WeakMap<
  AbstractEngine,
  Map<EditorBillboardIcon, Texture>
>();

export function editorBillboardKind(icon: EditorBillboardIcon): string {
  return `${BILLBOARD_KIND_PREFIX}${icon}`;
}

function isEditorBillboardIcon(icon: string | null | undefined): icon is EditorBillboardIcon {
  return EDITOR_BILLBOARD_ICONS.includes(icon as EditorBillboardIcon);
}

function resolveEditorBillboardIcon(
  icon: string | null | undefined,
): EditorBillboardIcon {
  return isEditorBillboardIcon(icon) ? icon : "default";
}

export function parseEditorBillboardIcon(
  kind: string | null | undefined,
): EditorBillboardIcon | null {
  if (!kind?.startsWith(BILLBOARD_KIND_PREFIX)) return null;
  const icon = kind.slice(BILLBOARD_KIND_PREFIX.length);
  return isEditorBillboardIcon(icon) ? icon : null;
}

export function lightBillboardIcon(
  lightKind: unknown,
): EditorBillboardIcon {
  if (lightKind === "spot") return "spot_light";
  if (lightKind === "directional") return "directional_light";
  return "point_light";
}

/** A 2D Light's icon: a Global light lights everything evenly, as a sun does. */
export function light2DBillboardIcon(lightKind: unknown): EditorBillboardIcon {
  return lightKind === "global" ? "directional_light" : "point_light";
}

export function isEditorBillboardMesh(mesh: Mesh): boolean {
  return typeof (mesh.metadata as { editorBillboard?: unknown } | null)
    ?.editorBillboard === "string";
}

export function applyEditorBillboardPass(mesh: {
  renderingGroupId: number;
  alphaIndex: number;
}): void {
  mesh.renderingGroupId = RENDERING_GROUP.foreground;
  mesh.alphaIndex = EDITOR_BILLBOARD_ALPHA_INDEX;
}

/**
 * Invert the origin's local scale so a PNG child stays square. Babylon 9 has
 * no `ignoreParentScaling`; volume / actor scale still hits the sibling mesh.
 */
export function syncEditorBillboardParentScale(mesh: Mesh): void {
  const parent = mesh.parent;
  if (!(parent instanceof TransformNode)) {
    if (mesh.scaling.x !== 1 || mesh.scaling.y !== 1 || mesh.scaling.z !== 1) {
      mesh.scaling.set(1, 1, 1);
    }
    return;
  }
  const sx = parent.scaling.x === 0 ? 1 : 1 / parent.scaling.x;
  const sy = parent.scaling.y === 0 ? 1 : 1 / parent.scaling.y;
  const sz = parent.scaling.z === 0 ? 1 : 1 / parent.scaling.z;
  if (mesh.scaling.x === sx && mesh.scaling.y === sy && mesh.scaling.z === sz) {
    return;
  }
  mesh.scaling.set(sx, sy, sz);
}

/** Camera-facing unlit icon quad for location-only editor helpers. */
export function createEditorBillboard(
  scene: Scene,
  name: string,
  icon: EditorBillboardIcon,
): Mesh {
  const mesh = MeshBuilder.CreatePlane(
    name,
    { size: BILLBOARD_SIZE, sideOrientation: Mesh.DOUBLESIDE },
    scene,
  );
  mesh.billboardMode = Mesh.BILLBOARDMODE_ALL;
  mesh.isPickable = true;
  mesh.metadata = { ...(mesh.metadata ?? {}), editorBillboard: icon };
  applyEditorBillboardPass(mesh);
  mesh.onBeforeRenderObservable.add(() => {
    syncEditorBillboardParentScale(mesh);
  });

  // The per-Engine icon texture outlives the mesh.
  const texture = iconTexture(scene, icon);
  // The icon's coverage is its alpha.
  texture.hasAlpha = true;
  // The icon multiplies the status tint (`applyEditorBillboardFromActor` rewrites it).
  setUnlitMaterial(mesh, BILLBOARD_MATERIAL, {
    texture, color: DEFAULT_FILL.asArray() as [number, number, number], alpha: 1, cutoff: 0, blend: true, textureAlpha: true,
    twoSided: false,
  });
  return mesh;
}

const billboardUpdaters = new WeakMap<Mesh, () => void>();

export function applyEditorBillboardFromActor(
  mesh: Mesh,
  actor: SerializedActor,
): void {
  const icon = (mesh.metadata as { editorBillboard?: string } | null)
    ?.editorBillboard;
  if (!icon) return;
  const resolved = resolveEditorBillboardIcon(icon);
  if (!isUnlitMaterial(mesh.material)) return;
  // The billboard's own binding: its tint reaches its next draw.
  const binding = unlitBinding(mesh);
  const tint = (fill: Color3) => {
    if (binding.color[0] !== fill.r || binding.color[1] !== fill.g || binding.color[2] !== fill.b) updateUnlitBinding(binding, { color: [fill.r, fill.g, fill.b] });
  };
  if (!LIGHT_ICONS.has(resolved)) {
    tint(DEFAULT_FILL);
    return;
  }
  // The actor snapshot is fixed per registration; only its properties are re-read.
  const component = actor.components.find((entry) =>
    entry.classId === "LightComponent" || entry.classId === "HemisphericFillLightComponent" || entry.classId === "AreaRectLightComponent" ||
    entry.classId === "Light2DComponent");
  const lightName = component?.classId === "AreaRectLightComponent" ? `authoredAreaLight:${actor.id}:${component.id}` : `${AUTHORED_LIGHT_PREFIX}${actor.id}`;
  const scene = mesh.getScene();
  let light: Light | null = null;
  // scene.lights.length at the last failed lookup, or -1 to look up. A miss holds
  // until a light is added or removed; Babylon defers its add notification, so a
  // changed count is the synchronous backstop.
  let missedAt = -1;
  const update = () => {
    if (component?.classId === "Light2DComponent") {
      // A 2D light is data in the 2D light block, not a Babylon light: its record says whether the block draws it.
      const record = authoredLight2DRecord(scene, actor.id, component.id);
      const off = !record || !record.properties.enabled || record.properties.intensity <= 0 || !!record.error;
      const limited = !off && is2DLightLimited(scene, record!);
      tint(off ? DISABLED_FILL : limited ? LIMITED_FILL : DEFAULT_FILL);
      const status = off
        ? "Disabled: This Light Is Disabled or Does Not Illuminate."
        : limited
          ? "Limited: Exceeds the 2D Light Limit; The Lights Nearest the Camera Draw."
          : "Active: This Light Is Operating as Configured.";
      if (mesh.metadata.editorBillboardStatus !== status) mesh.metadata.editorBillboardStatus = status;
      return;
    }
    if (
      light
        ? light.isDisposed() || light.name !== lightName
        : missedAt !== scene.lights.length
    ) {
      light = scene.getLightByName(lightName);
      missedAt = light ? -1 : scene.lights.length;
    }
    const illuminationLimited = light && isForwardLightExcluded(light);
    const disabled = light ? (!light.isEnabled() && !illuminationLimited) || light.intensity <= 0
      : component?.properties.enabled === false ||
        (typeof component?.properties.intensity === "number" && component.properties.intensity <= 0);
    const shadowsMissing = light && component?.classId === "LightComponent" &&
      component.properties.castShadows === true &&
      !sceneShadowController(scene).generator(light);
    const fill = disabled ? DISABLED_FILL : illuminationLimited || shadowsMissing ? LIMITED_FILL : DEFAULT_FILL;
    tint(fill);
    const status = disabled
      ? "Disabled: This Light Is Disabled or Does Not Illuminate."
      : illuminationLimited
        ? "Limited: Exceeds This Device's Light Limit or The Local Light Budget."
      : shadowsMissing
        ? "Limited: Requested Shadows Are Unavailable."
        : "Active: This Light Is Operating as Configured.";
    if (mesh.metadata.editorBillboardStatus !== status) mesh.metadata.editorBillboardStatus = status;
  };
  const hasUpdater = billboardUpdaters.has(mesh);
  billboardUpdaters.get(mesh)?.();
  const observer = scene.onBeforeRenderObservable.add(update);
  const lightRemoved = scene.onLightRemovedObservable.add((removed) => {
    if (removed === light) light = null;
    missedAt = -1;
  });
  const lightAdded = scene.onNewLightAddedObservable.add(() => {
    missedAt = -1;
  });
  billboardUpdaters.set(mesh, () => {
    scene.onBeforeRenderObservable.remove(observer);
    scene.onLightRemovedObservable.remove(lightRemoved);
    scene.onNewLightAddedObservable.remove(lightAdded);
  });
  if (!hasUpdater) mesh.onDisposeObservable.addOnce(() => {
    billboardUpdaters.get(mesh)?.();
    billboardUpdaters.delete(mesh);
  });
  update();
}

/**
 * For a temporary Scene on the shared Engine (an Actor Prefab thumbnail): the returned call, once that Scene is
 * disposed, disposes the icon textures loaded since this call that no billboard of a live Scene draws, so the
 * Engine keeps only the icons it had before. Icons loaded earlier keep outliving their meshes.
 */
export function trackEditorBillboardTextures(engine: AbstractEngine): () => void {
  const loaded = new Set(texturesByEngine.get(engine)?.keys());
  return () => {
    const byIcon = texturesByEngine.get(engine);
    if (!byIcon) return;
    const drawn = new Set<EditorBillboardIcon>();
    for (const scene of engine.scenes) {
      for (const mesh of scene.meshes) {
        const icon = (mesh.metadata as { editorBillboard?: unknown } | null)?.editorBillboard;
        if (typeof icon === "string" && isEditorBillboardIcon(icon)) drawn.add(icon);
      }
    }
    for (const [icon, texture] of byIcon) {
      if (loaded.has(icon) || drawn.has(icon)) continue;
      texture.dispose();
      byIcon.delete(icon);
    }
  };
}

function iconTexture(scene: Scene, icon: EditorBillboardIcon): Texture {
  const engine = scene.getEngine();
  let byIcon = texturesByEngine.get(engine);
  if (!byIcon) {
    byIcon = new Map();
    texturesByEngine.set(engine, byIcon);
  }
  const existing = byIcon.get(icon);
  if (existing) return existing;
  const file =
    icon === "particle" ? "particles" : icon;
  const texture = createEngineTextureFromUrl(
    engine,
    engineBillboardUrl(file),
  );
  byIcon.set(icon, texture);
  return texture;
}
