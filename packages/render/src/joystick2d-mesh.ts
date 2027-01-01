import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { createEnginePlane } from "./engine-primitives";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { CreateDisc } from "@babylonjs/core/Meshes/Builders/discBuilder";
import type { Scene } from "@babylonjs/core/scene";
import { parseJoystick2DProperties, type Joystick2DProperties } from "@haptic/core";
import type { MeshAssetContext } from "./mesh-assets";
import { applyUserInterfaceFallback, type OverlayUnlitFallback } from "./overlay-texture-quad";
import { acceptsUserInterfaceMaterial } from "./user-interface-material";
import { VisualBundle } from "./visual-bundle";
import { sceneOverlayPaintOrder } from "./overlay-paint-order";
import { applyOverlayVisualStyle } from "./overlay-visual-style";

export interface Joystick2DMesh {
  mesh: Mesh;
  thumb: Mesh;
  properties: Joystick2DProperties;
  fallbacks: { background: OverlayUnlitFallback; joystick: OverlayUnlitFallback };
  /** Whether a 2D Button that holds it is off, which turns it off too. */
  turnedOff: boolean;
}

const joysticks = new WeakMap<AbstractMesh, Joystick2DMesh>();
export function joystick2DMesh(mesh: AbstractMesh): Joystick2DMesh | undefined {
  return joysticks.get(mesh);
}

export function refreshJoystick2DMaterials(root: Mesh, assets?: MeshAssetContext): void {
  for (const mesh of [root, ...root.getChildMeshes()]) {
    const visual = joystick2DMesh(mesh);
    if (!visual) continue;
    const resolve = (target: AbstractMesh, guid: string | null, fallback: OverlayUnlitFallback) => {
      const material = guid ? assets?.resolveMaterial?.(guid, { scene: mesh.getScene(), unlit: true }) : null;
      if (acceptsUserInterfaceMaterial(material)) target.material = material;
      else fallback.apply(target);
    };
    resolve(mesh, visual.properties.backgroundMaterialGuid, visual.fallbacks.background);
    resolve(visual.thumb, visual.properties.joystickMaterialGuid, visual.fallbacks.joystick);
  }
}

/** Native overlay geometry; authored materials are borrowed from the scene library. */
export function createJoystick2DMesh(
  scene: Scene, name: string, source: Partial<Joystick2DProperties> | Record<string, unknown> = {}, assets?: MeshAssetContext,
): Mesh {
  const properties = parseJoystick2DProperties(source);
  const bundle = new VisualBundle();
  const surface = (suffix: string, radius: number, guid: string | null, alpha: number) => {
    const mesh = guid
      ? createEnginePlane(suffix, { size: radius * 2 }, scene)
      : CreateDisc(suffix, { radius, tessellation: 48 }, scene);
    bundle.ownRenderUser(mesh);
    const fallback = applyUserInterfaceFallback(mesh, [0.75, 0.75, 0.75], alpha);
    return { mesh, fallback };
  };
  try {
    const background = surface(name, properties.radius, properties.backgroundMaterialGuid, 0.35);
    const joystick = surface(`${name}-joystick`, properties.joystickRadius, properties.joystickMaterialGuid, 0.85);
    const mesh = background.mesh;
    const thumb = joystick.mesh;
    thumb.parent = mesh;
    // Distance sorting can put a dragged thumb before the background. Give
    // both surfaces explicit priorities (Babylon defaults to Number.MAX_VALUE).
    mesh.alphaIndex = 0;
    thumb.alphaIndex = 1;
    // Only a scene without the paint order the priorities feed needs a depth: in a layer the stick would cover what comes after it.
    thumb.position.z = sceneOverlayPaintOrder(scene) ? 0 : -0.01;
    thumb.isPickable = false;
    thumb.metadata = { joystick2DThumb: true };
    mesh.metadata = { overlayJoystickMeshName: name, overlayHitTest: "block" };
    mesh.isPickable = true;
    joysticks.set(mesh, { mesh, thumb, properties, fallbacks: { background: background.fallback, joystick: joystick.fallback }, turnedOff: false });
    refreshJoystick2DMaterials(mesh, assets);
    applyOverlayVisualStyle(mesh, source);
    mesh.onDisposeObservable.addOnce(() => { joysticks.delete(mesh); bundle.dispose(); });
    return mesh;
  } catch (error) {
    bundle.dispose();
    throw error;
  }
}
