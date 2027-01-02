import { DEFAULT_CAMERA_FAR_CLIP, FrameSet, UNITS_PER_METRE } from "@haptic/core";
import { Constants } from "@babylonjs/core/Engines/constants";
import { CubeTexture } from "@babylonjs/core/Materials/Textures/cubeTexture";
import { RenderTargetTexture } from "@babylonjs/core/Materials/Textures/renderTargetTexture";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import { Material } from "@babylonjs/core/Materials/material";
import type { UniformBuffer } from "@babylonjs/core/Materials/uniformBuffer";
import { Frustum } from "@babylonjs/core/Maths/math.frustum";
import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { InstancedMesh } from "@babylonjs/core/Meshes/instancedMesh";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Node } from "@babylonjs/core/node";
import type { Scene } from "@babylonjs/core/scene";
import {
  reflectionProbeBindings,
  reflectionProbeStaticActors,
  type ReflectionProbeBinding,
  type ReflectionProbeProperties,
  type SerializedScene,
} from "@haptic/core";
import { markMaterialsTogether } from "./material-dirty-batch";
import { onContextRestored } from "./context-restore";
import { DisplayConversion } from "./display-conversion";
import { drawBorrowedTarget } from "./framegraph-borrowed-draw";
import { environmentPolynomial } from "./environment-irradiance";
import { createFilteredEnvironmentTarget, filterEnvironment, type FilteredEnvironmentTarget } from "./environment-prefilter";
import { beginManagedRenderAllocation, releaseManagedRenderLeaseAfterDisposal, type ManagedRenderLease } from "./managed-render-resources";
import { compilesForCube, markMeshEnvironmentChanged, noteMeshEnvironmentDrawn, setMeshEnvironmentResolver } from "./mesh-environment";
import { drawOutsideSceneView } from "./render-target-capture";
import { withDrawPass } from "./draw-passes";
import { borrowSunMaps } from "./shadow-caster-reach";
import { setPixelArtTextureFilter } from "./nearest-textures";
import { isRenderTargetCaptureCandidate } from "./render-target-capture-state";
import { isMirrorSurfaceMesh } from "./mirror-surface-state";
import { isPortalSurfaceMesh } from "./portal-surface-state";
import { drawsInsidePlanes } from "./planar-mirror";
import { isWaterSurfaceMesh } from "./water-mesh-surface";
import { markSceneReadinessDirty } from "./scene-readiness-signal";
import { admittedSceneMeshes } from "./scene-stream-admission";
import { isSkyboxMesh } from "./skybox";
import { shareTargetSceneColor } from "./target-scene-color";
import { withoutSkyHaze } from "./sky-fog";
import { existingSceneInstancePool, groupReflectionProbe } from "./instance-pool";
import { openRenderChangeReader, RenderChange, type RenderChangeReader } from "./render-change-journal";
import { NodeTable } from "./node-table";
import { drawingMesh, isInstanceSource } from "./instance-source";

/** Edits and mesh changes settle this long before probes recapture, so a drag recaptures once. */
export const REFLECTION_PROBE_RECAPTURE_DELAY_MS = 750;
/** The longest a run of mesh changes holds a capture back: a game that keeps spawning never lets them settle. */
export const REFLECTION_PROBE_MESH_WAIT_MS = 3_000;
const NEAR = 0.05 * UNITS_PER_METRE;

/**
 * A capture's targets under one lease: the raw half-float cube its faces are written into, and the scene colour target,
 * with its depth, each face is first drawn in with the view's own programs.
 */
type ProbeCapture = { texture: RenderTargetTexture; face: RenderTargetTexture; lease: ManagedRenderLease };

type CaptureTarget = {
  /**
   * Null between captures in a runtime scene (Play, Preview Build, the exported player): lighting reads only the
   * filtered cube, and the raw one is drawn again only when the static set changes, so it goes once the filtered cube
   * publishes and the next capture makes a new one. An editor scene keeps it, as every settled document edit recaptures.
   */
  capture: ProbeCapture | null;
  filtered: FilteredEnvironmentTarget;
  /** What materials sample: the filtered cube, box-projected onto the probe's volume. */
  view: CubeTexture;
  sceneUbos: UniformBuffer[];
};

type Probe = {
  actorId: string;
  id: string;
  /** Names it in a pool group's key. */
  key: string;
  /** Its actor is hidden: it lights nothing and captures nothing, and keeps its cube for when it shows. */
  hidden: boolean;
  properties: ReflectionProbeProperties;
  /** Unit box (extent 1) to actor local. */
  local: Matrix;
  root: TransformNode;
  /** World-space axis-aligned box of the probe volume; box projection is axis-aligned. */
  min: Vector3;
  max: Vector3;
  volume: number;
  target?: CaptureTarget;
  published: boolean;
  /** Static-mesh set of the last capture drawn; an unchanged set skips a recapture, and a forced one clears it (null). */
  captured: string | null;
  /** When that set was last asked for (`REFLECTION_PROBE_MESH_WAIT_MS`). */
  askedAt: number;
  /** A capture or filter is in flight; another waits for it. */
  busy: boolean;
  failed: boolean;
};

type Assignment = { x: number; y: number; z: number; generation: number; view: CubeTexture | null };

const controllers = new WeakMap<Scene, ReflectionProbes>();
const faceTargets = [
  new Vector3(1, 0, 0), new Vector3(-1, 0, 0), new Vector3(0, -1, 0),
  new Vector3(0, 1, 0), new Vector3(0, 0, 1), new Vector3(0, 0, -1),
];

/** The raw cube with its mips, at 8 bytes a texel. */
function cubeBytes(size: number): number {
  let colour = 0;
  for (let face = size; face >= 1; face >>= 1) colour += face * face * 6 * 8;
  return colour;
}

/** One face's scene colour target and its depth. */
function faceBytes(size: number): number {
  return size * size * (8 + 4);
}

/**
 * Whether the editor mesh `mesh` belongs to one of the `statics` actors a probe captures: its nearest `editorActor:`
 * node names the actor. A pooled primitive's drawn leaf (`<root>:drawn`) answers as its root does.
 */
export function isEditorStaticMesh(mesh: AbstractMesh, statics: ReadonlySet<string>): boolean {
  const pooledLeaf = drawingMesh(mesh) !== mesh && isInstanceSource(drawingMesh(mesh) as Mesh);
  for (let node: Node | null = pooledLeaf ? mesh.parent : mesh; node; node = node.parent) {
    if (node.name.startsWith("editorActor:")) return statics.has(node.name.slice("editorActor:".length));
  }
  return false;
}

/**
 * A scene's reflection probes: each captures the scene's static meshes into a
 * cube, filters it like the sky, and lights the surfaces inside its box.
 */
export class ReflectionProbes {
  private readonly scene: Scene;
  private readonly probes = new Map<string, Probe[]>();
  /** The frame about to be drawn is grouped (`group`). */
  private grouped = false;
  /** Those that are published and shown, which every draw and every moving shape asks (`republish`). */
  private lit: Probe[] = [];
  private isStatic: (mesh: AbstractMesh) => boolean = () => false;
  private readonly assignments = new WeakMap<AbstractMesh, Assignment>();
  /** Hears of moved meshes while a probe lights any (`groupMembers`), and those heard of since the last frame. */
  private moves: RenderChangeReader | null = null;
  private readonly moved = new FrameSet<InstancedMesh>(new NodeTable<number>());
  /** The generation every pool member's group was last chosen under. */
  private groupedAt = -1;
  /** Bumped whenever the published set changes, invalidating every assignment. */
  private generation = 0;
  /** Whether materials route through `resolve`: only while a probe is published. */
  private resolving = false;
  private capturing = false;
  /** The cube face the capture under way is drawing. */
  private face = 0;
  /** The pass that stores a drawn face in the cube; made at the first capture. */
  private conversion: DisplayConversion | null = null;
  private dirtyAt = -1;
  /** When the wait for the mesh changes under way began (`REFLECTION_PROBE_MESH_WAIT_MS`). */
  private dirtySince = -1;
  /** Bumped when the graphics context is restored: a capture of the lost one publishes nothing. */
  private context = 0;
  private disposed = false;
  private authored: SerializedScene | null = null;
  private readonly world = Matrix.Identity();
  private readonly part = Matrix.Identity();
  private readonly corner = new Vector3();
  private readonly extent = new Vector3();
  private readonly position = new Vector3();
  private readonly lookAt = new Vector3();
  private readonly viewMatrix = Matrix.Identity();
  private projection = Matrix.Identity();
  /** `projection` without a far plane, for a sky that reaches past any. */
  private unbounded = Matrix.Identity();
  private readonly viewProjection = Matrix.Identity();
  private readonly planes = Frustum.GetPlanes(Matrix.Identity());
  private readonly beforeRender = () => this.update();
  /**
   * Any mesh, a projectile too: whether it is one a capture records is known only once it is placed and filled. The
   * capture then asks whether the recorded set changed.
   */
  private readonly meshesChanged = () => {
    const since = this.dirtySince;
    this.markDirty();
    if (since >= 0) this.dirtySince = since;
  };

  constructor(scene: Scene) {
    this.scene = scene;
    scene.onBeforeRenderObservable.add(this.beforeRender);
    scene.onNewMeshAddedObservable.add(this.meshesChanged);
    scene.onMeshRemovedObservable.add(this.meshesChanged);
    // The restored context's cubes are empty: the meshes reflect the scene's environment until each probe captured
    // again. Nothing is settling, so the captures start with the next frame.
    onContextRestored(scene, () => {
      this.context++;
      for (const probes of this.probes.values()) for (const probe of probes) probe.published = false;
      this.republish();
      this.markDirty(true);
      this.dirtySince -= REFLECTION_PROBE_MESH_WAIT_MS;
    });
    scene.onDisposeObservable.addOnce(() => this.dispose());
  }

  /** Which meshes a capture records; the host knows actors, the renderer only meshes. */
  setStaticPredicate(predicate: (mesh: AbstractMesh) => boolean): void {
    this.isStatic = predicate;
    this.markDirty();
  }

  upsert(actorId: string, root: TransformNode, bindings: readonly ReflectionProbeBinding[]): void {
    const previous = new Map((this.probes.get(actorId) ?? []).map((probe) => [probe.id, probe]));
    const next: Probe[] = [];
    for (const binding of bindings) {
      if (binding.error || !binding.properties.enabled) continue;
      const kept = previous.get(binding.id);
      const local = Matrix.Scaling(binding.properties.size[0] / 2, binding.properties.size[1] / 2, binding.properties.size[2] / 2);
      for (const transform of binding.transforms) {
        Matrix.ComposeToRef(Vector3.FromArray(transform.scale), Quaternion.FromArray(transform.rotation),
          Vector3.FromArray(transform.position), this.part);
        local.multiplyToRef(this.part, local);
      }
      const resized = kept && kept.properties.resolution !== binding.properties.resolution;
      if (kept && !resized) {
        previous.delete(binding.id);
        kept.properties = binding.properties;
        kept.local = local;
        kept.root = root;
        kept.captured = null;
        next.push(kept);
        continue;
      }
      next.push({
        actorId, id: binding.id, key: `${actorId}/${binding.id}`, hidden: false, properties: binding.properties, local, root,
        min: new Vector3(), max: new Vector3(), volume: 0, published: false, captured: null, askedAt: -Infinity, busy: false, failed: false,
      });
    }
    for (const probe of previous.values()) this.retire(probe);
    if (next.length) this.probes.set(actorId, next); else this.probes.delete(actorId);
    // Its cube draws the Scene from the probe with the scene view's sun maps, which then keep every caster.
    borrowSunMaps(this.scene, this, this.probes.size > 0);
    this.markDirty();
    this.republish();
  }

  remove(actorId: string): void {
    const probes = this.probes.get(actorId);
    if (!probes) return;
    this.probes.delete(actorId);
    borrowSunMaps(this.scene, this, this.probes.size > 0);
    for (const probe of probes) this.retire(probe);
    this.republish();
  }

  /**
   * `mesh` draws something else from here on, as the copy of another Sprite batch does: the cube it took is not its own
   * any more, so the next one is no change. A change has every mesh asked anew whether it is ready, and inside a draw it
   * leaves that frame unshown. Only for a mesh with a Node Material, which works out at each draw what it compiles for.
   */
  forget(mesh: AbstractMesh): void {
    this.assignments.delete(mesh);
  }

  /**
   * Editor scenes: probes and static actors from the authored document. Any
   * document change recaptures once the editing settles.
   */
  syncAuthored(data: SerializedScene): void {
    if (data === this.authored) return;
    this.authored = data;
    const statics = reflectionProbeStaticActors(data.actors);
    this.setStaticPredicate((mesh) => isEditorStaticMesh(mesh, statics));
    const live = new Set<string>();
    for (const actor of data.actors) {
      const bindings = actor.visible ? reflectionProbeBindings(actor.components) : [];
      const root = bindings.length ? this.scene.getMeshByName(`editorActor:${actor.id}`) : null;
      if (!root) continue;
      this.upsert(actor.id, root, bindings);
      live.add(actor.id);
    }
    for (const actorId of [...this.probes.keys()]) if (!live.has(actorId)) this.remove(actorId);
    this.markDirty(true);
  }

  /** Recapture after the scene settles. `force` recaptures even when no static mesh changed. */
  markDirty(force = false): void {
    if (this.disposed) return;
    if (force) for (const probes of this.probes.values()) for (const probe of probes) { probe.captured = null; probe.failed = false; }
    this.dirtyAt = this.dirtySince = performance.now();
  }

  /** Probe states, in registration order. */
  diagnostics(): Array<{ actorId: string; id: string; published: boolean; resolution: number; min: number[]; max: number[] }> {
    return [...this.probes.values()].flat().map((probe) => ({
      actorId: probe.actorId, id: probe.id, published: probe.published, resolution: probe.properties.resolution,
      min: probe.min.asArray(), max: probe.max.asArray(),
    }));
  }

  /** Shows or hides an actor's probes with it: hidden, they light nothing, as in the editor. */
  setVisible(actorId: string, visible: boolean): void {
    let changed = false;
    for (const probe of this.probes.get(actorId) ?? []) {
      if (probe.hidden === !visible) continue;
      probe.hidden = !visible;
      changed = true;
    }
    if (!changed) return;
    this.republish();
    // One hidden since the world loaded has captured nothing yet.
    if (visible) this.markDirty();
  }

  /** The probe cube `mesh` reflects, or null for the scene's own environment. */
  private resolve(mesh: AbstractMesh): CubeTexture | null {
    if (this.capturing || mesh.infiniteDistance || isSkyboxMesh(mesh)) return null;
    // A batch binds one cube for all it draws: its group's, which its members were moved to by their own places.
    const grouped = groupReflectionProbe(mesh);
    if (grouped !== undefined) return grouped === null ? null : this.lighting(grouped)?.target?.view ?? null;
    const center = mesh.getBoundingInfo().boundingSphere.centerWorld;
    const cached = this.assignments.get(mesh);
    if (cached && cached.generation === this.generation && cached.x === center.x && cached.y === center.y && cached.z === center.z) return cached.view;
    const view = this.around(center)?.target?.view ?? null;
    // Found as the mesh is drawn: a mark then leaves the frame unshown, so only where its program is another one.
    const own = this.scene.environmentTexture;
    if (cached && cached.view !== view && compilesForCube(mesh.material, cached.view ?? own, view ?? own)) this.invalidateMesh(mesh);
    // A moving mesh asks every frame: its record is rewritten in place (only this method reads it).
    if (!cached) this.assignments.set(mesh, { x: center.x, y: center.y, z: center.z, generation: this.generation, view });
    else {
      cached.x = center.x;
      cached.y = center.y;
      cached.z = center.z;
      cached.generation = this.generation;
      cached.view = view;
    }
    return view;
  }

  /** The smallest published probe whose box holds `center`. */
  private around(center: Vector3): Probe | undefined {
    let best: Probe | undefined;
    for (let i = 0; i < this.lit.length; i++) {
      const probe = this.lit[i]!;
      if (probe.volume >= (best?.volume ?? Infinity)) continue;
      if (center.x < probe.min.x || center.y < probe.min.y || center.z < probe.min.z ||
        center.x > probe.max.x || center.y > probe.max.y || center.z > probe.max.z) continue;
      best = probe;
    }
    return best;
  }

  /** The published probe a pool group is keyed by (`groupMembers`), while it lights. */
  private lighting(key: string): Probe | undefined {
    for (let i = 0; i < this.lit.length; i++) if (this.lit[i]!.key === key) return this.lit[i];
    return undefined;
  }

  /**
   * Moves the shapes drawn in batches to the groups that reflect the probe around each one's own centre, before the
   * frame's draws. All of them once the published set changed, then only those that joined or moved
   * (`openRenderChangeReader`), so still ones cost nothing a frame. One placed before the view
   * renders, as every actor is in Play, moves in that frame, one that a render observer places in the frame after. A probe
   * that itself moves asks every shape again each frame: 0.05 ms for 1,000 shapes on a desktop CPU.
   */
  private groupMembers(): void {
    const pool = existingSceneInstancePool(this.scene);
    if (!pool) return;
    if (!this.resolving) {
      if (!this.moves) return;
      this.moves.dispose();
      this.moves = null;
      this.moved.clear();
      pool.onJoined = undefined;
      pool.forEachMember(this.groupMember);
      return;
    }
    this.moves ??= openRenderChangeReader(this.scene, RenderChange.Transform);
    pool.onJoined ??= this.noteMoved;
    const behind = !this.moves.drain(this.noteMoved);
    if (behind || this.groupedAt !== this.generation) pool.forEachMember(this.groupMember);
    else this.moved.forEach(this.groupMember);
    this.moved.clear();
    this.groupedAt = this.generation;
  }

  private readonly noteMoved = (node: Node): void => {
    if (node instanceof InstancedMesh) this.moved.add(node);
  };

  private readonly groupMember = (member: InstancedMesh): void => {
    const pool = existingSceneInstancePool(this.scene)!, group = pool.keyOf(member);
    if (!group) return;
    // Placed for this frame now: Babylon computes it after the before-render observers, and then finds it done.
    if (this.resolving) member.computeWorldMatrix();
    const probe = this.resolving ? this.around(member.getBoundingInfo().boundingSphere.centerWorld) : undefined;
    if (group.probe !== probe?.key) pool.update(member, { probe: probe?.key });
  };

  /** A mesh whose new cube needs other defines (format, box projection, none at all): rebuild its material's. */
  private invalidateMesh(mesh: AbstractMesh): void {
    const material = mesh.material;
    if (!material) return;
    const blocked = this.scene.blockMaterialDirtyMechanism;
    this.scene.blockMaterialDirtyMechanism = false;
    try {
      material.markAsDirty(Material.TextureDirtyFlag);
      material.markDirty(true);
    } finally {
      this.scene.blockMaterialDirtyMechanism = blocked;
    }
    markSceneReadinessDirty(this.scene, "reflectionProbes");
  }

  /**
   * The resolver came or went, so materials compiled without it (or with it)
   * may need other defines; `resolve` only dirties meshes it assigned before.
   */
  private invalidateMaterials(): void {
    const blocked = this.scene.blockMaterialDirtyMechanism;
    this.scene.blockMaterialDirtyMechanism = false;
    try {
      markMaterialsTogether(this.scene, () => {
        for (const material of this.scene.materials) material.markDirty(true);
      });
      this.scene.resetCachedMaterial();
    } finally {
      this.scene.blockMaterialDirtyMechanism = blocked;
    }
  }

  private republish(): void {
    this.generation++;
    this.lit = [...this.probes.values()].flatMap((probes) => probes.filter((probe) => probe.published && !probe.hidden));
    const any = this.lit.length > 0;
    setMeshEnvironmentResolver(this.scene, any ? (mesh) => this.resolve(mesh) : null);
    if (any !== this.resolving) {
      this.resolving = any;
      this.invalidateMaterials();
    }
    markSceneReadinessDirty(this.scene, "reflectionProbes");
  }

  /**
   * Places the probes and moves the batched shapes to their groups (`groupMembers`). A view does it before it asks
   * whether its frame is ready: changed inside the draw, what the batches draw with would leave that frame unshown.
   */
  group(): void {
    if (this.disposed || this.capturing) return;
    this.probes.forEach(this.placeAll);
    this.groupMembers();
    this.grouped = true;
  }

  private readonly placeAll = (probes: readonly Probe[]): void => {
    for (let index = 0; index < probes.length; index++) this.place(probes[index]!);
  };

  private update(): void {
    if (this.disposed || this.capturing) return;
    // A render outside a view's frame has grouped nothing yet; what moved since a view's own did waits for the next.
    if (!this.grouped) this.group();
    this.grouped = false;
    if (!this.probes.size) return;
    if (this.dirtyAt < 0) return;
    const now = performance.now();
    const settled = now - this.dirtyAt >= REFLECTION_PROBE_RECAPTURE_DELAY_MS;
    if (!settled && now - this.dirtySince < REFLECTION_PROBE_MESH_WAIT_MS) return;
    // One capture per frame: six draws of the static scene are the CPU cost.
    // The signature is built once, for the first probe that can take a capture: none while every probe is busy.
    let signature: string | undefined;
    let pending = false;
    let refused = false;
    for (const probes of this.probes.values()) for (const probe of probes) {
      if (probe.busy) { pending = true; continue; }
      if (probe.failed || probe.hidden) continue;
      // While the static set itself keeps changing, each probe follows it once per wait.
      if (!settled && probe.captured && now - probe.askedAt < REFLECTION_PROBE_MESH_WAIT_MS) { pending = true; continue; }
      signature ??= this.staticSignature();
      if (signature === "") {
        // Nothing left to reflect: the surfaces around it reflect the scene's environment, as before its first capture.
        probe.captured = signature;
        if (probe.published) {
          probe.published = false;
          this.republish();
        }
      }
      if (probe.captured === signature) {
        // Asked while meshes still change: one of the last ones may only now get its geometry, so ask again once they settle.
        probe.askedAt = now;
        pending ||= !settled;
        continue;
      }
      if (this.capture(probe, signature)) return;
      // The ledger refused a published probe's new capture cube: let the next probe take this frame's capture.
      refused = true;
    }
    // A refused recapture tries again once the delay passes again, when the ledger may have room.
    if (refused) this.markDirty();
    else if (!pending) this.dirtyAt = this.dirtySince = -1;
  }

  /** The probe's world box from its actor's current pose. */
  private place(probe: Probe): void {
    probe.local.multiplyToRef(probe.root.computeWorldMatrix(), this.world);
    probe.min.setAll(Infinity);
    probe.max.setAll(-Infinity);
    for (let i = 0; i < 8; i++) {
      Vector3.TransformCoordinatesFromFloatsToRef(i & 1 ? 1 : -1, i & 2 ? 1 : -1, i & 4 ? 1 : -1, this.world, this.corner);
      probe.min.minimizeInPlace(this.corner);
      probe.max.maximizeInPlace(this.corner);
    }
    const size = probe.max.subtractToRef(probe.min, this.extent);
    probe.volume = size.x * size.y * size.z;
    const view = probe.target?.view;
    if (!view) return;
    const center = this.corner.copyFrom(probe.min).addInPlace(probe.max).scaleInPlace(0.5);
    // Compare the box itself: turning or reshaping it can keep its volume and centre.
    if (view.boundingBoxSize.equals(size) && view.boundingBoxPosition.equals(center)) return;
    view.boundingBoxPosition = center.clone();
    view.boundingBoxSize = size.clone();
    // Frozen materials keep the old box in their uniform buffers until forced to rebind.
    markMeshEnvironmentChanged(this.scene, view);
    if (probe.published) this.generation++;
  }

  private staticSignature(): string {
    const ids: number[] = [];
    for (const mesh of admittedSceneMeshes(this.scene) ?? this.scene.meshes) if (this.eligible(mesh)) ids.push(mesh.uniqueId);
    return ids.join(",");
  }

  private eligible(mesh: AbstractMesh): boolean {
    if (mesh.isDisposed() || !mesh.isEnabled() || !mesh.isVisible || mesh.visibility <= 0 || mesh.getTotalVertices() === 0) return false;
    if (!isRenderTargetCaptureCandidate(mesh)) return false;
    if (isWaterSurfaceMesh(mesh)) return false;
    // A Mirror or Portal shows a picture drawn for the current view; a probe would bake it in from the wrong place.
    if (isMirrorSurfaceMesh(mesh) || isPortalSurfaceMesh(mesh)) return false;
    return this.isStatic(mesh);
  }

  /** The probe's raw capture cube under its own lease; null when the ledger refuses it. */
  private createCapture(probe: Probe): ProbeCapture | null {
    const engine = this.scene.getEngine();
    const size = probe.properties.resolution;
    const lease = beginManagedRenderAllocation(engine, cubeBytes(size) + faceBytes(size));
    if (!lease) return null;
    let texture: RenderTargetTexture | undefined;
    let face: RenderTargetTexture | undefined;
    try {
      const name = `reflectionProbe:${probe.actorId}:${probe.id}`;
      const type = engine.getCaps().textureHalfFloatRender ? Constants.TEXTURETYPE_HALF_FLOAT : Constants.TEXTURETYPE_UNSIGNED_BYTE;
      // Never rendered as a target of its own: the conversion pass writes each face (`capture`).
      texture = new RenderTargetTexture(name, size, this.scene, {
        generateMipMaps: true, isCube: true, doNotChangeAspectRatio: true, generateDepthBuffer: false, type,
        samplingMode: Constants.TEXTURE_TRILINEAR_SAMPLINGMODE,
      });
      face = new RenderTargetTexture(`${name}:face`, size, this.scene, {
        generateMipMaps: false, doNotChangeAspectRatio: true, type, samplingMode: Constants.TEXTURE_NEAREST_SAMPLINGMODE,
      });
      face.refreshRate = RenderTargetTexture.REFRESHRATE_RENDER_ONCE;
      shareTargetSceneColor(face);
      lease.commit([
        { handle: texture.getInternalTexture()!, bytes: cubeBytes(size), category: "environment" },
        { handle: face.getInternalTexture()!, bytes: faceBytes(size), category: "environment" },
      ]);
      return { texture, face, lease };
    } catch (error) {
      texture?.dispose();
      face?.dispose();
      void releaseManagedRenderLeaseAfterDisposal(engine, lease);
      throw error;
    }
  }

  private disposeCapture(capture: ProbeCapture): void {
    capture.texture.dispose();
    capture.face.dispose();
    void releaseManagedRenderLeaseAfterDisposal(this.scene.getEngine(), capture.lease);
  }

  private releaseCapture(target: CaptureTarget): void {
    const capture = target.capture;
    if (!capture) return;
    target.capture = null;
    this.disposeCapture(capture);
  }

  /** The probe's target with a capture cube to draw into; null when the ledger refuses either. */
  private ensureTarget(probe: Probe): CaptureTarget | null {
    const existing = probe.target;
    if (existing?.capture) return existing;
    const capture = this.createCapture(probe);
    if (!capture) return null;
    if (existing) {
      existing.capture = capture;
      this.bindFaces(probe, existing, capture.face);
      return existing;
    }
    const engine = this.scene.getEngine();
    const size = probe.properties.resolution;
    let filtered: FilteredEnvironmentTarget | null = null;
    try {
      filtered = createFilteredEnvironmentTarget(engine, size);
      if (!filtered) { this.disposeCapture(capture); return null; }
      const view = filtered.cube.clone();
      filtered.target.texture!.incrementReferences();
      view._texture = filtered.target.texture;
      view.gammaSpace = false;
      view.lodGenerationScale = filtered.cube.lodGenerationScale;
      view.lodGenerationOffset = filtered.cube.lodGenerationOffset;
      view._prefiltered = true;
      view.coordinatesMode = Texture.CUBIC_MODE;
      view.boundingBoxSize = probe.max.subtract(probe.min);
      view.boundingBoxPosition = probe.min.add(probe.max).scaleInPlace(0.5);
      const sceneUbos = engine.supportsUniformBuffers
        ? Array.from({ length: 6 }, (_, face) => this.scene.createSceneUniformBuffer(`Reflection Probe ${probe.id} face ${face}`, { forceMono: true }))
        : [];
      const target: CaptureTarget = { capture, filtered, view, sceneUbos };
      probe.target = target;
      this.bindFaces(probe, target, capture.face);
      return target;
    } catch (error) {
      this.disposeCapture(capture);
      filtered?.release();
      throw error;
    }
  }

  /**
   * Each draw of a capture's scene colour target looks along the axis of the face being captured (`face`) from the
   * probe's centre (Babylon's ReflectionProbe convention).
   */
  private bindFaces(probe: Probe, target: CaptureTarget, texture: RenderTargetTexture): void {
    const scene = this.scene;
    texture.onBeforeRenderObservable.add(() => {
      const face = this.face;
      if (target.sceneUbos.length) {
        scene.setSceneUniformBuffer(target.sceneUbos[face]!);
        scene.getSceneUniformBuffer().unbindEffect();
      }
      const center = this.aimFace(probe, face);
      scene.setTransformMatrix(this.viewMatrix, this.projection);
      if (target.sceneUbos.length) scene.finalizeSceneUbo();
      scene._forcedViewPosition = center;
    });
    texture.onAfterUnbindObservable.add(() => { scene._forcedViewPosition = null; });
  }

  /** Sets the view and projection a capture's face `face` draws with; returns the probe's centre, its eye. */
  private aimFace(probe: Probe, face: number): Vector3 {
    const center = this.position.copyFrom(probe.min).addInPlace(probe.max).scaleInPlace(0.5);
    center.addToRef(faceTargets[face]!, this.lookAt);
    Matrix.LookAtLHToRef(center, this.lookAt, Vector3.Up(), this.viewMatrix);
    const far = Math.max(this.scene.activeCamera?.maxZ ?? DEFAULT_CAMERA_FAR_CLIP, DEFAULT_CAMERA_FAR_CLIP);
    const engine = this.scene.getEngine();
    const reverse = engine.useReverseDepthBuffer;
    this.projection = Matrix.PerspectiveFovLH(Math.PI / 2, 1, reverse ? far : NEAR, reverse ? NEAR : far);
    this.unbounded = Matrix.PerspectiveFovLH(Math.PI / 2, 1, reverse ? 0 : NEAR, reverse ? NEAR : 0);
    return center;
  }

  /**
   * Leaves in `list` the capture's `meshes` its face `face` sees. Babylon culls no explicit list, so without this
   * every face would draw every static mesh, the five it cannot see included.
   */
  private listFace(probe: Probe, face: number, meshes: readonly AbstractMesh[], list: AbstractMesh[]): void {
    this.aimFace(probe, face);
    this.viewMatrix.multiplyToRef(this.projection, this.viewProjection);
    Frustum.GetPlanesToRef(this.viewProjection, this.planes);
    let count = 0;
    for (const mesh of meshes) if (drawsInsidePlanes(mesh, this.planes)) list[count++] = mesh;
    list.length = count;
  }

  /**
   * Takes this frame's capture for `probe`: draws it and starts its filtering. Returns false, taking nothing, when the
   * ledger refuses a new capture cube to a probe that has its filtered one: it keeps what it shows and stays dirty, to
   * retry. A refused first capture has nothing to show and fails.
   */
  private capture(probe: Probe, signature: string): boolean {
    const target = this.ensureTarget(probe);
    if (!target) {
      if (probe.target) return false;
      probe.failed = true;
      return true;
    }
    const { texture, face } = target.capture!;
    const meshes: AbstractMesh[] = [];
    for (const mesh of admittedSceneMeshes(this.scene) ?? this.scene.meshes) if (this.eligible(mesh)) meshes.push(mesh);
    // Every mesh while the target answers whether it is ready, then each face's own in turn (`listFace`), written by
    // index: Babylon answers a list's own methods by dirtying every mesh's lights.
    const seen = meshes.slice();
    face.renderList = seen;
    // Each face draws with the view's own programs, then one pass stores it: a capture that drew with image processing
    // in its Materials compiled every one of them a second time. A Scene Linear view's faces are kept as drawn, so a
    // lamp and the sky stay as bright in reflections as they are, where the cube can hold more than white; the filter
    // decodes any other.
    const linear = this.scene.imageProcessingConfiguration.applyByPostProcess;
    const asDrawn = linear && texture.textureType === Constants.TEXTURETYPE_HALF_FLOAT;
    texture.gammaSpace = !asDrawn;
    // The background is display colour; a linear face is cleared with its linear one, as the view is.
    const clear = this.scene.clearColor;
    face.clearColor = linear ? clear.toLinearSpace(this.scene.getEngine().useExactSrgbConversions) : clear;
    const conversion = this.conversion ??= new DisplayConversion(this.scene.getEngine());
    let drawn: boolean;
    this.capturing = true;
    try {
      // A probe's capture samples nearest textures as without Pixel Art.
      setPixelArtTextureFilter(this.scene.getEngine(), false);
      drawn = withDrawPass(this.scene.getEngine(), "probes", () => withoutSkyHaze(this.scene, () => drawOutsideSceneView(this.scene, () => {
        let ready = false;
        drawBorrowedTarget(this.scene, face, () => {
          const engine = this.scene.getEngine();
          // Babylon's check announces a draw of the target to ask its meshes, so it needs a face to look along: the
          // loop below leaves none.
          this.face = 0;
          ready = conversion.ready(linear && !asDrawn) && face.isReadyForRendering();
          if (!ready) return;
          const cube = texture.renderTarget!;
          // Babylon draws a mesh that ignores the far clip (a cubemap sky) between two resets of the view to the
          // scene camera's, the first with that camera's far clip at zero. A face looks its own way: it answers them,
          // or the sky and all that draws after it would show what that camera sees.
          const scene = this.scene as { updateTransformMatrix?: Scene["updateTransformMatrix"] } & Pick<Scene, "setTransformMatrix" | "activeCamera">;
          scene.updateTransformMatrix = () =>
            scene.setTransformMatrix(this.viewMatrix, scene.activeCamera?.maxZ === 0 ? this.unbounded : this.projection);
          try {
            for (this.face = 0; this.face < 6; this.face += 1) {
              // The pass before leaves its own state: a clear writes depth only where depth writes are on.
              engine.setAlphaMode(Constants.ALPHA_DISABLE);
              engine.setDepthBuffer(true);
              engine.setDepthWrite(true);
              engine.setColorWrite(true);
              this.listFace(probe, this.face, meshes, seen);
              face.render(false);
              engine.bindFramebuffer(cube, this.face, undefined, undefined, true);
              conversion.draw(face);
              engine.unBindFramebuffer(cube, true);
            }
          } finally {
            delete scene.updateTransformMatrix;
          }
          engine.generateMipMapsForCubemap(texture.getInternalTexture()!);
        }, { restoreAlpha: true, wrapDrawFailure: false, message: "Reflection probe capture failed." });
        return ready;
      })));
    } catch (error) {
      probe.failed = true;
      console.warn(`[render] Reflection probe ${probe.id} capture failed: ${String(error)}`);
      return true;
    } finally {
      this.capturing = false;
    }
    // Not ready yet (materials or textures still loading): try again next frame.
    if (!drawn) return true;
    probe.busy = true;
    // Noted before the filter runs: an edit made meanwhile clears it, and the probe captures again.
    probe.captured = signature;
    probe.askedAt = performance.now();
    const engine = this.scene.getEngine();
    const { context } = this;
    const current = () => !this.disposed && probe.target === target && context === this.context;
    void filterEnvironment(engine, texture, target.filtered)
      .then(() => current() ? environmentPolynomial(target.filtered.cube, current, { rgbd: false, gamma: false, exactSrgb: false }) : null)
      .then((polynomial) => {
        if (!current()) return;
        target.filtered.target.texture!._sphericalPolynomial = polynomial;
        const first = !probe.published;
        probe.published = true;
        if (first) this.republish();
        else {
          noteMeshEnvironmentDrawn(this.scene);
          markSceneReadinessDirty(this.scene, "reflectionProbes");
        }
      }, (error: unknown) => {
        // One an edit made meanwhile superseded captures again.
        if (!current() || probe.captured !== signature) return;
        probe.failed = true;
        console.warn(`[render] Reflection probe ${probe.id} filtering failed: ${String(error)}`);
      })
      .finally(() => {
        probe.busy = false;
        // The filter has read the raw cube: a runtime scene draws it again only when its static set changes.
        if (current() && this.authored === null) this.releaseCapture(target);
      });
    return true;
  }

  private retire(probe: Probe): void {
    const target = probe.target;
    probe.target = undefined;
    probe.published = false;
    if (!target) return;
    target.view.dispose();
    this.releaseCapture(target);
    for (const ubo of target.sceneUbos) ubo.dispose();
    target.filtered.release();
  }

  private dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.scene.onBeforeRenderObservable.removeCallback(this.beforeRender);
    this.scene.onNewMeshAddedObservable.removeCallback(this.meshesChanged);
    this.scene.onMeshRemovedObservable.removeCallback(this.meshesChanged);
    for (const probes of this.probes.values()) for (const probe of probes) this.retire(probe);
    this.probes.clear();
    this.moves?.dispose();
    this.conversion?.dispose();
    this.conversion = null;
    setMeshEnvironmentResolver(this.scene, null);
    controllers.delete(this.scene);
  }
}

export function sceneReflectionProbes(scene: Scene): ReflectionProbes {
  let controller = controllers.get(scene);
  if (!controller) { controller = new ReflectionProbes(scene); controllers.set(scene, controller); }
  return controller;
}

export function findSceneReflectionProbes(scene: Scene): ReflectionProbes | undefined {
  return controllers.get(scene);
}
