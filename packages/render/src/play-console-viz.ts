import type { Material } from "@babylonjs/core/Materials/material";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { InstancedMesh } from "@babylonjs/core/Meshes/instancedMesh";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { CreateCapsule } from "@babylonjs/core/Meshes/Builders/capsuleBuilder";
import { CreateCylinder } from "@babylonjs/core/Meshes/Builders/cylinderBuilder";
import { CreateLineSystem, CreateLines } from "@babylonjs/core/Meshes/Builders/linesBuilder";
import { CreateSphere } from "@babylonjs/core/Meshes/Builders/sphereBuilder";
import type { Scene } from "@babylonjs/core/scene";
// The bounding box renderer that draws `showBoundingBox` for `setShowBounds`.
import "@babylonjs/core/Rendering/boundingBoxRenderer";
import type { CommandMessage, DebugColliderPrimitive, DebugNavBlocker } from "@haptic/bridge";
import { convexHullEdges } from "@haptic/assets";
import { createNavDebugBlockerMesh } from "./editor-volume";
import { NavMeshDebugOverlay, type NavDebugBlockerPose } from "./nav-debug-overlay";
import { isInstancePoolSource } from "./instance-pool";
import { isPlayConsoleVizSkipMesh } from "./snapshot-apply";
import { createPlayNavigationOverlay } from "./play-navigation-overlay";
import { markPlayDebugOverlay } from "./play-debug-overlay";
import { setUnlitMaterial, type UnlitMaterialKey } from "./unlit-material";

const COLLISION_MATERIAL: UnlitMaterialKey = { textured: false, backFaceCulling: false, fog: false, role: "helper", wireframe: true };

const DEBUG_OVERLAY_PREFIX = "playConsoleViz:";
const wireframeRestore = new WeakMap<Scene, Map<Material, boolean>>();

// Refresh runs per applied snapshot; callers walk scene.meshes in place. Most placed meshes are instances that draw with
// their source's Material (`instance-pool.ts`); the sources themselves stand nowhere.
function isPlayMesh(mesh: AbstractMesh): boolean {
  return (
    (mesh instanceof Mesh || mesh instanceof InstancedMesh) &&
    !isInstancePoolSource(mesh) &&
    !mesh.name.startsWith(DEBUG_OVERLAY_PREFIX) &&
    !isPlayConsoleVizSkipMesh(mesh)
  );
}

export function applyPlayWireframe(scene: Scene, enabled: boolean): void {
  if (!enabled) {
    const originals = wireframeRestore.get(scene);
    for (const [material, wireframe] of originals ?? []) {
      material.wireframe = wireframe;
    }
    wireframeRestore.delete(scene);
    return;
  }
  let originals = wireframeRestore.get(scene);
  if (!originals) {
    originals = new Map();
    wireframeRestore.set(scene, originals);
  }
  for (const mesh of scene.meshes) {
    if (!isPlayMesh(mesh)) continue;
    // None draws with the Scene's default one.
    const material = mesh.material ?? scene.defaultMaterial;
    if (typeof material.wireframe !== "boolean") continue;
    if (!originals.has(material)) originals.set(material, material.wireframe);
    material.wireframe = true;
  }
}

export function applyPlayShowBounds(scene: Scene, enabled: boolean): void {
  for (const mesh of scene.meshes) {
    if (isPlayMesh(mesh)) mesh.showBoundingBox = enabled;
  }
}

function hasColliderShape(collider: DebugColliderPrimitive): boolean {
  switch (collider.shape) {
    case "box":
      return Boolean(collider.halfExtents);
    case "sphere":
    case "circle":
      return collider.radius != null;
    case "polyline":
      return Boolean(collider.points && collider.points.length > 1);
    case "capsule":
    case "capsule2d":
      return collider.radius != null && collider.halfHeight != null;
    case "cylinder":
      return collider.radius != null && collider.height != null;
    case "mesh":
      return Boolean(collider.points && collider.indices && collider.indices.length >= 3);
    case "convex":
      return Boolean(collider.points && collider.points.length >= 4);
    default:
      return false;
  }
}

/** Equal like their string forms were: NaN matches NaN and -0 matches 0. */
function sameValue(a: number | undefined, b: number | undefined): boolean {
  return a === b || Object.is(a, b);
}

function samePoints(
  a: readonly { x: number; y: number; z: number }[] | undefined,
  b: readonly { x: number; y: number; z: number }[] | undefined,
): boolean {
  if (!a || !b || a.length !== b.length) return a === b;
  for (let i = 0; i < a.length; i++) {
    const p = a[i]!;
    const q = b[i]!;
    if (!sameValue(p.x, q.x) || !sameValue(p.y, q.y) || !sameValue(p.z, q.z)) return false;
  }
  return true;
}

/**
 * Compares only the fields that shape the overlay mesh, without building a
 * key string of every vertex on each debugColliders tick. Pose is excluded.
 */
function sameColliderShape(a: DebugColliderPrimitive, b: DebugColliderPrimitive): boolean {
  if (a.shape !== b.shape) return false;
  switch (b.shape) {
    case "box":
      return sameValue(a.halfExtents?.x, b.halfExtents?.x) &&
        sameValue(a.halfExtents?.y, b.halfExtents?.y) &&
        sameValue(a.halfExtents?.z, b.halfExtents?.z);
    case "sphere":
    case "circle":
      return sameValue(a.radius, b.radius);
    case "capsule":
    case "capsule2d":
      return sameValue(a.radius, b.radius) && sameValue(a.halfHeight, b.halfHeight);
    case "cylinder":
      return sameValue(a.radius, b.radius) && sameValue(a.height, b.height);
    case "polyline":
    case "convex":
      return samePoints(a.points, b.points);
    case "mesh": {
      if (!samePoints(a.points, b.points)) return false;
      const ai = a.indices ?? [];
      const bi = b.indices ?? [];
      if (ai.length !== bi.length) return false;
      for (let i = 0; i < ai.length; i++) if (!sameValue(ai[i], bi[i])) return false;
      return true;
    }
    default:
      return false;
  }
}

function applyColliderPose(
  mesh: Mesh,
  collider: DebugColliderPrimitive,
): void {
  mesh.position.set(
    collider.position.x,
    collider.position.y,
    collider.position.z,
  );
  mesh.rotationQuaternion ??= new Quaternion();
  mesh.rotationQuaternion.set(
    collider.rotation.x,
    collider.rotation.y,
    collider.rotation.z,
    collider.rotation.w,
  );
}

export function createPlayCollisionOverlay(scene: Scene): {
  sync(colliders: readonly DebugColliderPrimitive[]): void;
  dispose(): void;
} {
  // Runtime primitives are fresh objects per tick, so the slot keeps its source.
  const slots = new Map<string, { mesh: Mesh; shape: DebugColliderPrimitive }>();
  const seen = new Set<string>();
  // Half-transparent green edges from both sides; debug overlays draw without fog.
  const drawCollider = (mesh: Mesh) => setUnlitMaterial(mesh, COLLISION_MATERIAL, {
    texture: null, color: [0.2, 0.95, 0.35], alpha: 0.5, cutoff: 0, blend: false, textureAlpha: false,
  });
  const lineColor = new Color3(0.2, 0.95, 0.35);

  const clear = () => {
    for (const slot of slots.values()) slot.mesh.dispose();
    slots.clear();
  };

  const createMesh = (
    collider: DebugColliderPrimitive,
  ): Mesh | null => {
    const name = `${DEBUG_OVERLAY_PREFIX}${collider.id}`;
    if (collider.shape === "box" && collider.halfExtents) {
      const mesh = CreateBox(
        name,
        {
          width: collider.halfExtents.x * 2,
          height: collider.halfExtents.y * 2,
          depth: collider.halfExtents.z * 2,
        },
        scene,
      );
      drawCollider(mesh);
      markPlayDebugOverlay(mesh);
      return mesh;
    }
    if (collider.shape === "sphere" && collider.radius != null) {
      const mesh = CreateSphere(
        name,
        { diameter: collider.radius * 2 },
        scene,
      );
      drawCollider(mesh);
      markPlayDebugOverlay(mesh);
      return mesh;
    }
    if (collider.shape === "circle" && collider.radius != null) {
      const points: Vector3[] = [];
      const steps = 24;
      for (let i = 0; i <= steps; i++) {
        const angle = (i / steps) * Math.PI * 2;
        points.push(
          new Vector3(
            Math.cos(angle) * collider.radius,
            Math.sin(angle) * collider.radius,
            0,
          ),
        );
      }
      const line = CreateLines(name, { points }, scene);
      line.color = lineColor;
      markPlayDebugOverlay(line);
      return line;
    }
    if (collider.shape === "polyline" && collider.points && collider.points.length > 1) {
      const points = collider.points.map(
        (point: { x: number; y: number; z: number }) =>
          new Vector3(point.x, point.y, point.z),
      );
      const line = CreateLines(name, { points }, scene);
      line.color = lineColor;
      markPlayDebugOverlay(line);
      return line;
    }
    if (collider.shape === "capsule2d" && collider.radius != null && collider.halfHeight != null) {
      const points: Vector3[] = [];
      for (const end of [1, -1]) {
        for (let step = 0; step <= 16; step++) {
          const angle = (step / 16) * Math.PI + (end === 1 ? 0 : Math.PI);
          points.push(new Vector3(
            Math.cos(angle) * collider.radius,
            Math.sin(angle) * collider.radius + end * collider.halfHeight,
            0,
          ));
        }
      }
      points.push(points[0]!.clone());
      const line = CreateLines(name, { points }, scene);
      line.color = lineColor;
      markPlayDebugOverlay(line);
      return line;
    }
    if (collider.shape === "cylinder" && collider.radius != null && collider.height != null) {
      const mesh = CreateCylinder(name, {
        diameter: collider.radius * 2,
        height: collider.height,
        tessellation: 24,
      }, scene);
      drawCollider(mesh);
      markPlayDebugOverlay(mesh);
      return mesh;
    }
    if (collider.shape === "mesh" && collider.points && collider.indices) {
      const mesh = new Mesh(name, scene);
      const data = new VertexData();
      data.positions = collider.points.flatMap((point) => [point.x, point.y, point.z]);
      data.indices = collider.indices;
      data.applyToMesh(mesh);
      drawCollider(mesh);
      markPlayDebugOverlay(mesh);
      return mesh;
    }
    if (
      collider.shape === "capsule" &&
      collider.radius != null &&
      collider.halfHeight != null
    ) {
      const mesh = CreateCapsule(
        name,
        {
          radius: collider.radius,
          height: 2 * collider.halfHeight + 2 * collider.radius,
        },
        scene,
      );
      drawCollider(mesh);
      markPlayDebugOverlay(mesh);
      return mesh;
    }
    if (collider.shape === "convex" && collider.points && collider.points.length >= 4) {
      const lines = convexHullEdges(collider.points).map(([from, to]) => [
        new Vector3(from.x, from.y, from.z),
        new Vector3(to.x, to.y, to.z),
      ]);
      if (lines.length === 0) return null;
      const line = CreateLineSystem(name, { lines }, scene);
      line.color = lineColor;
      markPlayDebugOverlay(line);
      return line;
    }
    return null;
  };

  return {
    sync(colliders) {
      seen.clear();
      for (const collider of colliders) {
        if (!hasColliderShape(collider)) continue;
        seen.add(collider.id);
        let slot = slots.get(collider.id);
        if (!slot || !sameColliderShape(slot.shape, collider)) {
          slot?.mesh.dispose();
          // A failed rebuild must not leave the disposed mesh to be reused
          // when the previous shape returns.
          slots.delete(collider.id);
          const mesh = createMesh(collider);
          if (!mesh) continue;
          slot = { mesh, shape: collider };
          slots.set(collider.id, slot);
        }
        if (collider.shape !== "polyline") {
          applyColliderPose(slot.mesh, collider);
        }
      }
      for (const [id, slot] of slots) {
        if (seen.has(id)) continue;
        slot.mesh.dispose();
        slots.delete(id);
      }
    },
    dispose() {
      clear();
    },
  };
}

/** The Dynamic NavMesh Blockers `shownav` draws, each a mesh that goes along with its blocker. */
function createMovingNavBlockers(scene: Scene): { sync(blockers: readonly DebugNavBlocker[]): void } {
  const drawn = new Map<string, { mesh: Mesh; kind: DebugNavBlocker["kind"] }>();
  return {
    sync(blockers) {
      const live = new Map(blockers.map((blocker) => [blocker.actorGuid, blocker]));
      for (const [guid, { mesh, kind }] of drawn) {
        if (live.get(guid)?.kind === kind && !mesh.isDisposed()) continue;
        mesh.dispose();
        drawn.delete(guid);
      }
      for (const { actorGuid, kind, position, rotation, scale } of blockers) {
        const mesh = drawn.get(actorGuid)?.mesh ?? createNavDebugBlockerMesh(scene, `navmeshDebug:blocker:${actorGuid}`, kind);
        drawn.set(actorGuid, { mesh, kind });
        mesh.receiveShadows = false;
        mesh.position.set(position.x, position.y, position.z);
        mesh.rotationQuaternion = new Quaternion(rotation.x, rotation.y, rotation.z, rotation.w);
        mesh.scaling.set(scale.x, scale.y, scale.z);
      }
    },
  };
}

export type PlayConsoleVizController = {
  applyCommand(command: CommandMessage): boolean;
  /** The static NavMesh Blockers of the Scene Play loaded, which the next `shownav` draws; the game sends the Dynamic ones. */
  setNavBlockers(blockers: readonly NavDebugBlockerPose[]): void;
  refresh(): void;
  dispose(): void;
};

export function createPlayConsoleViz(
  scene: Scene,
  options: {
    navBlockers?: readonly NavDebugBlockerPose[] | null;
    /** A live Scene Layer's overlay scene, where that layer's own world's colliders draw in its camera space. */
    layerScene?: (layerId: string) => Scene | null | undefined;
  } = {},
): PlayConsoleVizController {
  let wireframe = false;
  let bounds = false;
  const collision = createPlayCollisionOverlay(scene);
  const layerCollisions = new Map<string, { scene: Scene; overlay: ReturnType<typeof createPlayCollisionOverlay> }>();
  const removeLayerCollision = (layerId: string) => {
    layerCollisions.get(layerId)?.overlay.dispose();
    layerCollisions.delete(layerId);
  };
  const clearLayerCollisions = () => {
    for (const layerId of [...layerCollisions.keys()]) removeLayerCollision(layerId);
  };
  const syncLayerCollision = (layerId: string, colliders: readonly DebugColliderPrimitive[]) => {
    const target = options.layerScene?.(layerId) ?? null;
    let entry = layerCollisions.get(layerId);
    if (entry && entry.scene !== target) {
      removeLayerCollision(layerId);
      entry = undefined;
    }
    // A layer whose scene is not live yet draws on a later tick.
    if (!target || target.isDisposed) return;
    if (!entry) {
      if (colliders.length === 0) return;
      entry = { scene: target, overlay: createPlayCollisionOverlay(target) };
      layerCollisions.set(layerId, entry);
    }
    entry.overlay.sync(colliders);
  };
  const nav = new NavMeshDebugOverlay(scene);
  const navigation = createPlayNavigationOverlay(scene);
  let navBlockers = options.navBlockers ?? [];
  let navShown = false;
  const movingNavBlockers = createMovingNavBlockers(scene);

  const refresh = () => {
    if (wireframe) applyPlayWireframe(scene, true);
    if (bounds) applyPlayShowBounds(scene, true);
  };

  return {
    applyCommand(command) {
      if (navigation.applyCommand(command)) return true;
      if (command.type === "setWireframe") {
        wireframe = command.enabled;
        applyPlayWireframe(scene, wireframe);
        return true;
      }
      if (command.type === "setShowBounds") {
        bounds = command.enabled;
        applyPlayShowBounds(scene, bounds);
        return true;
      }
      if (command.type === "debugColliders") {
        if (command.layerId) syncLayerCollision(command.layerId, command.colliders);
        else collision.sync(command.colliders);
        return true;
      }
      if (command.type === "setShowCollision" && !command.enabled) {
        collision.sync([]);
        clearLayerCollisions();
        return true;
      }
      // A removed layer's debug meshes go with it (handled before its scene retires).
      if (command.type === "sceneLayerRemove") {
        removeLayerCollision(command.layerId);
        return false;
      }
      if (command.type === "sceneLayerClear") {
        clearLayerCollisions();
        return false;
      }
      if (command.type === "setShowNav") {
        navShown = command.enabled;
        if (command.enabled) {
          void nav.sync(command.navmesh, navBlockers);
        } else {
          nav.clear();
          movingNavBlockers.sync([]);
        }
        return true;
      }
      if (command.type === "debugNavBlockers") {
        // One sent before the view hid the navmesh for a new Scene comes too late.
        if (navShown) movingNavBlockers.sync(command.blockers);
        return true;
      }
      return false;
    },
    setNavBlockers(blockers) {
      navBlockers = blockers;
    },
    refresh,
    dispose() {
      applyPlayWireframe(scene, false);
      applyPlayShowBounds(scene, false);
      collision.dispose();
      clearLayerCollisions();
      nav.dispose();
      movingNavBlockers.sync([]);
      navigation.dispose();
    },
  };
}
