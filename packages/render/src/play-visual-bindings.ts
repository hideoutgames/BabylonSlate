import type { Matrix } from "@babylonjs/core/Maths/math.vector";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { Node as BabylonNode } from "@babylonjs/core/node";
import type { Scene } from "@babylonjs/core/scene";
import type { CommandMessage } from "@haptic/bridge";
import type { AnimVisibilityGate } from "./anim-visibility";
import { AreaRectLightGroup } from "./area-rect-light";
import { Light2DGroup, Occluder2DGroup } from "./light-2d-group";
import type { CreateEngineOptions } from "./create-engine-types";
import { removeFogVolumes, setFogVolumesVisible, upsertFogVolumes } from "./fog-volumes";
import { removeDecals, setDecalsVisible, setDecalTimeScale, spawnDynamicDecal, upsertDecals } from "./decal-pass";
import { markLatticeComponentRoot } from "./lattice-deformer";
import { findSceneReflectionProbes, sceneReflectionProbes } from "./reflection-probes";
import { setSceneStaticMeshes } from "./scene-static-meshes";
import type { RenderScheduler } from "./render-scheduler";
import type { SceneDeformerHost } from "./scene-deformer-host";
import type { SceneOutlineHost } from "./scene-outline-host";
import type { SceneRenderCoordinator } from "./scene-render-coordinator";
import { isSceneStreamSlotPending } from "./scene-stream-admission";
import { isPlaySlotHidden, meshForPlayComponent, type SnapshotSceneBinding } from "./snapshot-apply";
import { ejectPooledLeaf, onPooledLeafEjected } from "./pooled-visuals";
import { visualMeshes } from "./visual-meshes";
import { ejectPlaySprite } from "./anim-apply";

/** What Play's per-slot visual bindings read from the Engine handle being built. */
export interface PlayVisualBindingsContext {
  options: CreateEngineOptions;
  scene: Scene;
  binding: SnapshotSceneBinding;
  deformerHost: SceneDeformerHost;
  outlineHost: SceneOutlineHost;
  scheduler: RenderScheduler;
  worldRenderer: SceneRenderCoordinator;
  /** Tests When Visible actors against the bounds of what their slots show. */
  animVisibility: AnimVisibilityGate;
  /** The applied snapshot no longer matches the slots; the next frame applies it again. */
  markSnapshotStale: () => void;
}

/**
 * Play's per-slot visual bindings: deformers, outlines, fog volumes,
 * reflection probes and area lights follow each runtime slot's authored
 * records and its current root mesh. Installs `binding.onVisualChanged`.
 * Editor views keep their own sync from the scene document.
 */
export function createPlayVisualBindings({
  options,
  scene,
  binding,
  deformerHost,
  outlineHost,
  scheduler,
  worldRenderer,
  animVisibility,
  markSnapshotStale,
}: PlayVisualBindingsContext) {

  /** A Play slot's root when it renders in the world Scene: not an overlay slot or another Scene's mesh. */
  const worldSlotRoot = (slotId: number): Mesh | null => {
    const root = binding.meshes.get(slotId);
    return root && root.getScene() === scene && !binding.isOverlaySlot?.(slotId) ? root : null;
  };
  const outlineActorBySlot = new Map<number, string>();
  const deformerActorBySlot = new Map<number, string>();
  let ejectingForDeformers = false;
  const refreshRuntimeDeformers = (slotId: number, refreshGeometry = true) => {
    if (options.editor) return;
    const root = worldSlotRoot(slotId);
    const authored = binding.deformers.get(slotId);
    const previous = deformerActorBySlot.get(slotId);
    if (previous && (!authored || previous !== authored.actorId || !root)) {
      deformerHost.removeActor(previous);
      deformerActorBySlot.delete(slotId);
    }
    if (!root) return;
    markLatticeComponentRoot(root);
    for (const part of binding.meshParts.get(slotId) ?? []) {
      const target = meshForPlayComponent(binding, slotId, part.componentId);
      if (target) markLatticeComponentRoot(target);
    }
    if (!authored) return;
    // A deformer reads the mesh's own vertices, which a pool group's or sprite batch's mesh does not have:
    // its targets leave the pool/batch first (this refresh follows the new meshes, so the eject's own refresh is skipped).
    ejectingForDeformers = true;
    try {
      ejectPooledLeaf(root);
      ejectPlaySprite(binding, slotId, root);
      for (const part of binding.meshParts.get(slotId) ?? []) {
        const target = meshForPlayComponent(binding, slotId, part.componentId);
        if (target) {
          ejectPooledLeaf(target);
          ejectPlaySprite(binding, slotId, target);
        }
      }
    } finally { ejectingForDeformers = false; }
    deformerHost.setActor(authored.actorId, authored.bindings,
      (id) => meshForPlayComponent(binding, slotId, id), refreshGeometry);
    deformerActorBySlot.set(slotId, authored.actorId);
  };
  const runtimeFogActorBySlot = new Map<number, string>();
  const refreshRuntimeFogVolumes = (slotId: number) => {
    if (options.editor) return;
    const root = worldSlotRoot(slotId);
    const authored = binding.fogVolumes.get(slotId);
    const previous = runtimeFogActorBySlot.get(slotId);
    if (previous && (!root || !authored || authored.actorId !== previous)) {
      removeFogVolumes(scene, previous);
      runtimeFogActorBySlot.delete(slotId);
    }
    if (!authored || !root) return;
    upsertFogVolumes(scene, authored.actorId, root, authored.bindings, !isSceneStreamSlotPending(scene, slotId));
    // A hidden actor's row says so only when it changes.
    setFogVolumesVisible(scene, authored.actorId, !isPlaySlotHidden(binding, slotId));
    runtimeFogActorBySlot.set(slotId, authored.actorId);
  };
  const runtimeDecalActorBySlot = new Map<number, string>();
  const refreshRuntimeDecals = (slotId: number) => {
    if (options.editor) return;
    const root = worldSlotRoot(slotId);
    const authored = binding.decals.get(slotId);
    const previous = runtimeDecalActorBySlot.get(slotId);
    if (previous && (!root || !authored || authored.actorId !== previous)) {
      removeDecals(scene, previous);
      runtimeDecalActorBySlot.delete(slotId);
    }
    if (!authored || !root) return;
    upsertDecals(scene, authored.actorId, root, authored.bindings, !isSceneStreamSlotPending(scene, slotId));
    setDecalsVisible(scene, authored.actorId, !isPlaySlotHidden(binding, slotId));
    runtimeDecalActorBySlot.set(slotId, authored.actorId);
  };
  // Play reflection probes: authored per slot on the binding, static actors from the authored play scene.
  const runtimeProbeActorBySlot = new Map<number, string>();
  let playStaticActors = new Set<string>();
  let probeRoots: { renderId: number; revision: number; slots: Map<BabylonNode, number> } | null = null;
  /** The root of the actor `mesh` belongs to, when that actor is one of the Scene's static ones. */
  const staticRootOf = (mesh: BabylonNode): { slot: number; actorGuid: string; root: BabylonNode } | null => {
    // Captures ask once per mesh; map the slot roots at most once per frame, and only in a frame after the slots changed
    // (`SlotRootMap.revision`): a steady frame keeps the map, which mapping them again would rebuild unchanged.
    const renderId = scene.getRenderId();
    if (!probeRoots || (probeRoots.renderId !== renderId && probeRoots.revision !== binding.meshes.revision)) {
      const slots = probeRoots?.slots ?? new Map<BabylonNode, number>();
      slots.clear();
      for (const [slot, root] of binding.meshes) slots.set(root, slot);
      probeRoots = { renderId, revision: binding.meshes.revision, slots };
    } else probeRoots.renderId = renderId;
    for (let node: BabylonNode | null = mesh; node; node = node.parent) {
      const slot = probeRoots.slots.get(node);
      if (slot === undefined) continue;
      const actorGuid = binding.meshSorting.get(slot)?.actorGuid;
      if (!actorGuid || !playStaticActors.has(actorGuid)) return null;
      found.slot = slot; found.actorGuid = actorGuid; found.root = node;
      return found;
    }
    return null;
  };
  const found = { slot: 0, actorGuid: "", root: null as unknown as BabylonNode };
  const playProbeStatic = (mesh: BabylonNode): boolean => staticRootOf(mesh) !== null;
  /** Each static actor's world matrix once it was placed, and those a script or a tween has moved from there since. */
  const placed = new Map<string, { world: Matrix; flag: number }>();
  const movedStatics = new Set<string>();
  /**
   * What a Mirror that draws only the actors that move leaves to the probe's image, with or without a probe in the Scene:
   * the static actors, but for one that did move, which it draws from then on. A probe still counts that one as static:
   * it captures it where it is, when asked again.
   */
  const playStaysPut = (mesh: BabylonNode): boolean => {
    const actor = staticRootOf(mesh);
    if (!actor || movedStatics.has(actor.actorGuid)) return false;
    const world = actor.root.getWorldMatrix(), rest = placed.get(actor.actorGuid);
    if (!rest) {
      if (binding.liveSlots.has(actor.slot)) placed.set(actor.actorGuid, { world: world.clone(), flag: world.updateFlag });
      return true;
    }
    if (rest.flag === world.updateFlag) return true;
    rest.flag = world.updateFlag;
    if (rest.world.equals(world)) return true;
    movedStatics.add(actor.actorGuid);
    return false;
  };
  if (!options.editor) setSceneStaticMeshes(scene, playStaysPut);
  const refreshRuntimeReflectionProbes = (slotId: number) => {
    if (options.editor) return;
    const root = worldSlotRoot(slotId);
    const authored = binding.reflectionProbes.get(slotId);
    const previous = runtimeProbeActorBySlot.get(slotId);
    if (previous && (!root || !authored || authored.actorId !== previous)) {
      findSceneReflectionProbes(scene)?.remove(previous);
      runtimeProbeActorBySlot.delete(slotId);
    }
    if (!authored || !authored.bindings.length || !root) return;
    const probes = sceneReflectionProbes(scene);
    probes.setStaticPredicate(playProbeStatic);
    probes.upsert(authored.actorId, root, authored.bindings);
    probes.setVisible(authored.actorId, !isPlaySlotHidden(binding, slotId));
    runtimeProbeActorBySlot.set(slotId, authored.actorId);
  };
  const refreshRuntimeOutline = (slotId: number) => {
    if (options.editor) return;
    const root = worldSlotRoot(slotId);
    const authored = binding.outlines.get(slotId);
    const actorId = authored?.actorId ?? binding.meshSorting.get(slotId)?.actorGuid;
    const previous = outlineActorBySlot.get(slotId);
    if (previous && !root) {
      outlineHost.removeActor(previous); outlineActorBySlot.delete(slotId);
    }
    if (!actorId || !root) return;
    if (authored?.bindings.length) {
      ejectPlaySprite(binding, slotId, root);
      for (const part of binding.meshParts.get(slotId) ?? []) {
        const target = meshForPlayComponent(binding, slotId, part.componentId);
        if (target) ejectPlaySprite(binding, slotId, target);
      }
    }
    // Runtime transforms are normally world-space. If a caller attaches actor
    // roots, descendants still belong to their own actor's outline identity.
    const otherRoots = { has: (mesh: AbstractMesh) => mesh !== root && binding.meshes.hasRoot(mesh) };
    const meshes = visualMeshes(root, otherRoots);
    outlineHost.setActor(actorId, meshes, authored?.bindings ?? [], previous);
    outlineActorBySlot.set(slotId, actorId);
  };
  binding.onVisualChanged = (slotId) => {
    animVisibility.visualChanged(slotId);
    refreshRuntimeDeformers(slotId);
    refreshRuntimeOutline(slotId);
    refreshRuntimeFogVolumes(slotId);
    refreshRuntimeDecals(slotId);
    refreshRuntimeReflectionProbes(slotId);
  };
  // A visual whose pooled leaf left the pool (a Material no group draws) draws a new mesh: what keyed the leaf follows.
  onPooledLeafEjected(scene, (root) => {
    if (ejectingForDeformers) return;
    for (let node: BabylonNode | null = root; node; node = node.parent) {
      if (!binding.meshes.hasRoot(node as AbstractMesh)) continue;
      for (const [slotId, slotRoot] of binding.meshes) if (slotRoot === node) binding.onVisualChanged?.(slotId);
      return;
    }
  });

  /**
   * Applies the slot visual commands; returns false when `command` is a stale
   * deformer revision and the rest of the command pipeline must skip it.
   */
  const applyCommand = (command: CommandMessage): boolean => {

  if (command.type === "setActorOutlines") {
    const previous = binding.outlines.get(command.slotId);
    binding.outlines.set(command.slotId, { actorId: command.actorId, bindings: command.outlines });
    try { refreshRuntimeOutline(command.slotId); }
    catch (error) {
      if (previous) binding.outlines.set(command.slotId, previous);
      else binding.outlines.delete(command.slotId);
      throw error;
    }
    scheduler.invalidate("asset");
  }
  if (command.type === "setActorDeformers") {
    const previous = binding.deformers.get(command.slotId);
    if (previous?.actorId === command.actorId && previous.revision >= command.revision) return false;
    binding.deformers.set(command.slotId, { actorId: command.actorId, revision: command.revision, bindings: command.deformers });
    try { refreshRuntimeDeformers(command.slotId, false); }
    catch (error) {
      if (previous) binding.deformers.set(command.slotId, previous);
      else binding.deformers.delete(command.slotId);
      throw error;
    }
    scheduler.invalidate("asset");
  }
  if (command.type === "setReflectionProbes") {
    if (command.probes.length) binding.reflectionProbes.set(command.slotId, { actorId: command.actorId, bindings: command.probes });
    else binding.reflectionProbes.delete(command.slotId);
    refreshRuntimeReflectionProbes(command.slotId);
  }
  if (command.type === "recaptureReflectionProbes") findSceneReflectionProbes(scene)?.markDirty(true);
  if (command.type === "setFogVolumes") {
    markSnapshotStale();
    binding.fogVolumes.set(command.slotId, { actorId: command.actorId, bindings: command.volumes });
    refreshRuntimeFogVolumes(command.slotId);
    scheduler.invalidate("asset");
  }
  if (command.type === "setDecals") {
    markSnapshotStale();
    binding.decals.set(command.slotId, { actorId: command.actorId, bindings: command.decals });
    refreshRuntimeDecals(command.slotId);
    scheduler.invalidate("asset");
  }
  if (command.type === "spawnDecal") {
    if (!options.editor) {
      spawnDynamicDecal(scene, command.decal);
      scheduler.invalidate("asset");
    }
  }
  // Dynamic decal lifetimes follow the simulation time scale, as particles do.
  if (command.type === "setSimulationTimeScale") setDecalTimeScale(scene, command.scale);
  if (command.type === "setLights2D") {
    let group = binding.lights2D.get(command.slotId);
    if (command.lights.length) {
      if (!group) { group = new Light2DGroup(scene); binding.lights2D.set(command.slotId, group); }
      const mesh = binding.meshes.get(command.slotId);
      if (mesh) group.setWorld(mesh.getWorldMatrix());
      group.update(command.lights);
      group.setHidden(isPlaySlotHidden(binding, command.slotId));
    } else if (group) { group.dispose(); binding.lights2D.delete(command.slotId); }
    // 2D lights are uniform data: the next frame draws them, with no snapshot or readiness change.
    scheduler.invalidate("asset");
  }
  if (command.type === "setOccluders2D") {
    let group = binding.occluders2D.get(command.slotId);
    if (command.shapes.length || command.bodyShapes?.length) {
      if (!group) { group = new Occluder2DGroup(scene); binding.occluders2D.set(command.slotId, group); }
      const mesh = binding.meshes.get(command.slotId);
      if (mesh) group.setWorld(mesh.getWorldMatrix());
      group.update(command.shapes, command.bodyShapes);
    } else if (group) { group.dispose(); binding.occluders2D.delete(command.slotId); }
    scheduler.invalidate("asset");
  }
  if (command.type === "setAreaLights") {
    let group = binding.areaLights.get(command.slotId);
    let changed = false;
    if (command.lights.length) {
      if (!group) { group = new AreaRectLightGroup(scene, `playAreaLight:${command.slotId}`); binding.areaLights.set(command.slotId, group); }
      changed = group.update(command.lights, binding.areaEmissions);
      const mesh = binding.meshes.get(command.slotId);
      if (mesh) group.setWorld(mesh.getWorldMatrix());
      group.setHidden(isPlaySlotHidden(binding, command.slotId));
    } else if (group) { group.dispose(); binding.areaLights.delete(command.slotId); changed = true; }
    if (changed) {
      markSnapshotStale();
      worldRenderer.invalidate();
      scheduler.invalidate("asset");
    }
  }
    return true;
  };

  return {
    applyCommand,
    /** The authored Play scene's static actors, which reflection probe captures keep. */
    setStaticActors: (actors: Set<string>) => {
      playStaticActors = actors;
      placed.clear();
      movedStatics.clear();
    },
  };
}
