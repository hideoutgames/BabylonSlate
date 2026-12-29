import { BoundingInfo } from "@babylonjs/core/Culling/boundingInfo";
import { NodeMaterial } from "@babylonjs/core/Materials/Node/nodeMaterial";
import { PBRBaseMaterial } from "@babylonjs/core/Materials/PBR/pbrBaseMaterial";
import type { Effect } from "@babylonjs/core/Materials/effect";
import { Material } from "@babylonjs/core/Materials/material";
import { MultiMaterial } from "@babylonjs/core/Materials/multiMaterial";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { UniformBuffer } from "@babylonjs/core/Materials/uniformBuffer";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { InstancedMesh } from "@babylonjs/core/Meshes/instancedMesh";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { Observer } from "@babylonjs/core/Misc/observable";
import type { Node } from "@babylonjs/core/node";
import type { Scene } from "@babylonjs/core/scene";
import { Lattice } from "@babylonjs/core/Meshes/lattice";
import { LatticePluginMaterial } from "@babylonjs/core/Meshes/lattice.material";
import { ensureNativeLatticeShadowDepthWrapper, releaseNativeLatticeShadowDepthWrapper } from "./native-lattice-shadow";
import { beginManagedRenderAllocation, releaseManagedRenderLeaseAfterDisposal, type ManagedRenderLease } from "./managed-render-resources";
import { isEditorHelperMesh } from "./helper-mesh";
import { materialBaseBounds, setMaterialBoundsExpansion } from "./material-bounds";
import { ensureLatticeShadowAdapter, isLatticeComponentRoot, latticeMarksRevision, markLatticeComponentRoot, meshLatticeBinding, releaseLatticeShadowAdapter, setLatticeBinding, setMeshWindingTurned } from "./lattice-deformer-binding";
import { ensureLatticeDeformerPlugin } from "./lattice-deformer-native";
import { markSceneReadinessDirty } from "./scene-readiness-signal";
export { markLatticeComponentRoot } from "./lattice-deformer-binding";

export interface LatticeDeformerConfig {
  enabled: boolean;
  resolution: readonly [number, number, number];
  strength: number;
  offsets: readonly number[];
  fitToMesh: boolean;
  boundsMin: readonly [number, number, number];
  boundsMax: readonly [number, number, number];
}
const owners = new WeakMap<Node, LatticeOwner>();
const activeByScene = new WeakMap<Scene, Set<LatticeOwner>>();

/** Flush mutable native material slots before the coordinator's strict-ready
 * admission. Scene.render also calls it through each active owner's observer. */
export function flushSceneLatticeDeformers(scene: Scene): void {
  for (const owner of activeByScene.get(scene) ?? []) owner.beforeFrame();
}

function effective(config: LatticeDeformerConfig): boolean {
  return config.enabled && config.strength !== 0 && config.offsets.some((value) => value !== 0);
}
function validate(config: LatticeDeformerConfig): void {
  if (config.resolution.length !== 3 || config.boundsMin.length !== 3 || config.boundsMax.length !== 3 || config.resolution.some((v) => !Number.isInteger(v) || v < 2 || v > 4) ||
      !Number.isFinite(config.strength) || config.strength < 0 || config.strength > 1 || config.offsets.length > config.resolution.reduce((a, b) => a * b, 1) * 3 ||
      config.offsets.some((v) => !Number.isFinite(v) || Math.abs(v) > 1e10) ||
      [...config.boundsMin, ...config.boundsMax].some((v) => !Number.isFinite(v) || Math.abs(v) > 1e10) ||
      (!config.fitToMesh && config.boundsMin.some((v, axis) => v >= config.boundsMax[axis]!)))
    throw new Error("Invalid lattice cage: use 2–4 points per axis, finite offsets, and nonempty bounds.");
}

/** Geometry remains shared and immutable; updates upload only 8–64 controls. */
export function setMeshLatticeDeformer(root: AbstractMesh, config: LatticeDeformerConfig | null): void {
  if (!config) { disposeMeshLatticeDeformer(root); return; }
  validate(config);
  markLatticeComponentRoot(root);
  let owner = owners.get(root);
  const created = !owner;
  if (!owner) { owner = new LatticeOwner(root); owners.set(root, owner); setLatticeBinding(root, owner); }
  try { owner.configure(config); }
  catch (error) { if (created) disposeMeshLatticeDeformer(root); throw error; }
}
export function refreshMeshLatticeDeformer(root: AbstractMesh): void { owners.get(root)?.refresh(true); }
export function disposeMeshLatticeDeformer(root: AbstractMesh): void {
  const owner = owners.get(root);
  if (!owner) return;
  owners.delete(root); setLatticeBinding(root); owner.dispose();
}

/** Meshes a cage on `root` deforms: its subtree and detached LODs, stopping at other component roots. */
function latticePartMeshes(root: AbstractMesh): AbstractMesh[] {
  const found: AbstractMesh[] = [];
  const visit = (node: Node) => {
    if (node !== root && isLatticeComponentRoot(node)) return;
    if (node instanceof AbstractMesh && !isEditorHelperMesh(node) && node.getTotalVertices() > 0) found.push(node);
    for (const child of node.getChildren(undefined, true)) visit(child);
    if (node instanceof Mesh) for (const level of node.getLODLevels()) if (level.mesh && level.mesh.parent !== node) visit(level.mesh);
  };
  visit(root);
  return found;
}

const FIT_POINT = Vector3.Zero();
const FIT_INVERSE = Matrix.Identity();
const FIT_RELATIVE = Matrix.Identity();
function fitPartBounds(root: AbstractMesh, parts: Iterable<[AbstractMesh, { minimum: Vector3; maximum: Vector3 }]>): { min: Vector3; max: Vector3 } {
  const min = new Vector3(Infinity, Infinity, Infinity), max = new Vector3(-Infinity, -Infinity, -Infinity);
  root.computeWorldMatrix(true).invertToRef(FIT_INVERSE);
  for (const [mesh, part] of parts) {
    mesh.computeWorldMatrix(true);
    // Parentless LODs borrow their master's rendered transform and bounds.
    // computeWorldMatrix returns the LOD's own transform; getWorldMatrix
    // resolves Babylon's master override used by the actual draw.
    mesh.getWorldMatrix().multiplyToRef(FIT_INVERSE, FIT_RELATIVE);
    for (let i = 0; i < 8; i++) {
      FIT_POINT.set(i & 1 ? part.maximum.x : part.minimum.x, i & 2 ? part.maximum.y : part.minimum.y, i & 4 ? part.maximum.z : part.minimum.z);
      Vector3.TransformCoordinatesToRef(FIT_POINT, FIT_RELATIVE, FIT_POINT);
      min.minimizeInPlace(FIT_POINT); max.maximizeInPlace(FIT_POINT);
    }
  }
  return { min, max };
}

/** Fit to Mesh cage bounds in `root`'s local space, from undeformed geometry; null without geometry. */
export function latticeFitBounds(root: AbstractMesh): { min: Vector3; max: Vector3 } | null {
  const parts = latticePartMeshes(root);
  if (!parts.length) return null;
  return fitPartBounds(root, parts.map((mesh) => [mesh, materialBaseBounds(mesh._masterMesh ?? mesh)]));
}

const EDGE_X = Vector3.Zero(), EDGE_Y = Vector3.Zero(), EDGE_Z = Vector3.Zero(), NORMAL = Vector3.Zero();
/** Whether the cage turns all it holds into its mirror image: its map has a negative determinant at every corner of every cell. */
function mirrorsWhole({ data, resolutionX, resolutionY, resolutionZ }: Lattice): boolean {
  for (let x = 1; x < resolutionX; x++) for (let y = 1; y < resolutionY; y++) for (let z = 1; z < resolutionZ; z++)
    for (let corner = 0; corner < 8; corner++) {
      const a = x - (corner & 1), b = y - (corner >> 1 & 1), c = z - (corner >> 2);
      data[x]![b]![c]!.subtractToRef(data[x - 1]![b]![c]!, EDGE_X);
      data[a]![y]![c]!.subtractToRef(data[a]![y - 1]![c]!, EDGE_Y);
      data[a]![b]![z]!.subtractToRef(data[a]![b]![z - 1]!, EDGE_Z);
      if (!(Vector3.Dot(EDGE_X, Vector3.CrossToRef(EDGE_Y, EDGE_Z, NORMAL)) < 0)) return false;
    }
  return true;
}
/** How far past the cage, as a share of its size, a mesh may reach and still count as wholly in it: rounding of a cage fit to it. */
const INSIDE_TOLERANCE = 0.001;

type Part = {
  minimum: Vector3; maximum: Vector3; matrixFlag: number; bounds: BoundingInfo;
  /** Whether it counts as in the cage (`holds`): since it last lay wholly in the box, until its centre leaves it. */
  held: boolean;
  material: Material | null; slots: readonly (Material | null)[];
  materialObserver: ReturnType<AbstractMesh["onMaterialChangedObservable"]["add"]>;
};
/**
 * One instance source's batch as `validateInstanceOwners` last accepted it. Babylon signals neither a
 * re-parent nor an instance-array swap, so an unchanged batch is proven by identity: the same members
 * in the same order, every binding walk starting at the same node, every walked parent link intact,
 * and no ownership mark added or changed since.
 */
interface AcceptedBatch {
  /** The source, then each of its instances in array order. */
  readonly members: readonly AbstractMesh[];
  /** Where each member's binding walk starts: a LOD borrows its master's chain. */
  readonly origins: readonly Node[];
  /** Every node those walks pass through, each once, with the parent it had. */
  readonly nodes: readonly Node[];
  readonly parents: readonly (Node | null)[];
  readonly marks: number;
}
class CageResource {
  readonly root: AbstractMesh;
  readonly lattice: Lattice;
  readonly carrier: Material;
  readonly plugin: LatticePluginMaterial;
  readonly bridge: UniformBuffer;
  readonly lease: ManagedRenderLease;
  constructor(root: AbstractMesh, lattice: Lattice) {
    this.root = root;
    this.lattice = lattice;
    const engine = root.getEngine();
    const bytes = lattice.resolutionX * lattice.resolutionY * lattice.resolutionZ * 16;
    const lease = beginManagedRenderAllocation(engine, bytes);
    if (!lease) throw new Error("Lattice cage exceeds the managed rendering budget.");
    this.lease = lease;
    this.carrier = new Material("__latticeResource", root.getScene(), true);
    try {
      this.plugin = new LatticePluginMaterial(lattice, this.carrier);
      this.bridge = new UniformBuffer(engine, undefined, false, "latticeEffectBridge", true);
      // The stock plugin owns exactly one private texture; its public owner is
      // our unique accounting handle, without reflecting private Babylon state.
      lease.commit([{ handle: this.plugin, bytes, category: "geometry" }]);
    } catch (error) { this.carrier.dispose(); lease.release(); throw error; }
  }
  dispose(): void {
    this.bridge.dispose(); this.carrier.dispose();
    void releaseManagedRenderLeaseAfterDisposal(this.root.getEngine(), this.lease);
  }
}

class LatticeOwner {
  private readonly root: AbstractMesh;
  resource?: CageResource;
  get active(): boolean { return !!this.resource; }
  private cageKey = "";
  /** Whether the cage as it stands, Strength applied, mirrors all it holds (`mirrorsWhole`). */
  private mirrors = false;
  /** The cage's box when its parts were last judged against it (`Part.held`). */
  private readonly judgedSize = Vector3.Zero();
  private readonly judgedPosition = Vector3.Zero();
  private config?: LatticeDeformerConfig;
  private readonly parts = new Map<AbstractMesh, Part>();
  private readonly instanceSources = new Set<Mesh>();
  private readonly nativeShadowMaterials = new Set<Material>();
  private readonly authoredShadowMaterials = new Set<Material>();
  private nextNativeMaterials?: Set<Material>;
  private nextAuthoredMaterials?: Set<Material>;
  private readonly toWorld = Matrix.Identity();
  private readonly fromWorld = Matrix.Identity();
  private bindMatrixFlag = -1;
  private readonly bindOrigin = new Vector3(Infinity, Infinity, Infinity);
  private readonly relative = Matrix.Identity();
  private readonly inverse = Matrix.Identity();
  private readonly point = Vector3.Zero();
  private readonly minimum = Vector3.Zero();
  private readonly maximum = Vector3.Zero();
  private fit?: { min: Vector3; max: Vector3 };
  private rootFlag = -1;
  /** Scene frame and render ids at the last part-bounds pass, so repeat flushes in one frame skip it. */
  private boundsFrame = -1;
  private boundsRender = -1;
  private readonly acceptedBatches = new Map<Mesh, AcceptedBatch>();
  private materialsDirty = false;
  /** `revision()`: bumped by every `refresh` and `dispose`, and by a root world matrix of another value. */
  private shapeRevision = 0;
  /** The root's world matrix as `revision()` last read it: its object, update flag and value. */
  private revisionRoot: Matrix | null = null;
  private revisionRootFlag = -1;
  private readonly revisionRootValue = Matrix.Identity();
  private readonly disposeObserver;
  private frameObserver: Observer<Scene> | null = null;
  constructor(root: AbstractMesh) {
    this.root = root;
    this.disposeObserver = root.onDisposeObservable.add(() => disposeMeshLatticeDeformer(root));
  }
  /** Runs up to three times per frame (coordinator readiness, coordinator render, Scene.render). */
  readonly beforeFrame = (): void => {
      // MultiMaterial slot assignment has no Observable in Babylon. Compare
      // references only; unchanged frames create no cage data or GPU uploads.
      // This scan runs on every call: a swap between two flushes of one frame must still be seen.
      if (this.resource) for (const [mesh, part] of this.parts) {
        const material = mesh.material;
        if (material !== part.material) this.materialsDirty = true;
        if (material instanceof MultiMaterial) {
          if (material.subMaterials.length !== part.slots.length) this.materialsDirty = true;
          else for (let index = 0; index < part.slots.length; index++) if (material.subMaterials[index] !== part.slots[index]) { this.materialsDirty = true; break; }
        }
      }
      if (this.materialsDirty) this.refresh();
      if (!this.resource) return;
      this.validateInstanceOwners();
      // Babylon re-reads a node's world matrix once per render id, so a second pass with the same frame
      // and render ids would only see the cached matrices again. Skip it unless the root's matrix changed;
      // a Scene.render in between advances both ids, so animation is still picked up before drawing.
      const scene = this.root.getScene();
      if (scene.getFrameId() !== this.boundsFrame || scene.getRenderId() !== this.boundsRender || this.root.computeWorldMatrix().updateFlag !== this.rootFlag)
        this.updateBounds(false);
  };
  /**
   * Moves whenever what this cage does to a part may have changed, apart from the part's own world matrix and geometry:
   * every `refresh` (controls, parts, materials, activity) and the root's world matrix taking another value, read here.
   * The deformation follows the root's world matrix less the floating origin, so an origin shift alone moves nothing.
   */
  revision(): number {
    const world = this.root.computeWorldMatrix();
    if (world !== this.revisionRoot || world.updateFlag !== this.revisionRootFlag) {
      this.revisionRoot = world;
      this.revisionRootFlag = world.updateFlag;
      if (!world.equals(this.revisionRootValue)) {
        this.revisionRootValue.copyFrom(world);
        this.shapeRevision++;
      }
    }
    return this.shapeRevision;
  }
  /** Whether `mesh` is one of this active cage's parts, whose bounds it widened to the cage's hull (`updateBounds`). */
  widens(mesh: AbstractMesh): boolean {
    return !!this.resource && this.parts.has(mesh) && !mesh.isDisposed();
  }
  configure(config: LatticeDeformerConfig): void {
    const previous = this.config;
    this.config = { ...config, resolution: [...config.resolution], offsets: [...config.offsets], boundsMin: [...config.boundsMin], boundsMax: [...config.boundsMax] };
    try { this.refresh(); }
    catch (error) { this.config = previous; throw error; }
  }
  refresh(geometryChanged = false): void {
    const config = this.config;
    if (!config) return;
    this.shapeRevision++;
    if (geometryChanged) this.fit = undefined;
    const found = new Set(latticePartMeshes(this.root));
    for (const node of found) {
      if (!this.parts.has(node)) {
        const box = materialBaseBounds(node._masterMesh ?? node);
        this.parts.set(node, { minimum: box.minimum.clone(), maximum: box.maximum.clone(), matrixFlag: -1, held: false, bounds: new BoundingInfo(box.minimum, box.maximum), material: node.material, slots: [], materialObserver: node.onMaterialChangedObservable.add(() => { this.materialsDirty = true; }) });
        this.fit = undefined;
        this.materialsDirty = true;
      } else if (geometryChanged) {
        const base = materialBaseBounds(node._masterMesh ?? node), part = this.parts.get(node)!;
        if (!part.minimum.equals(base.minimum) || !part.maximum.equals(base.maximum)) part.held = false;
        part.minimum.copyFrom(base.minimum); part.maximum.copyFrom(base.maximum); part.matrixFlag = -1;
      }
    }
    for (const [mesh, part] of this.parts) if (!found.has(mesh)) { mesh.onMaterialChangedObservable.remove(part.materialObserver); setMaterialBoundsExpansion(mesh, null); setMeshWindingTurned(mesh, this, false); this.parts.delete(mesh); this.fit = undefined; }
    this.instanceSources.clear();
    for (const mesh of this.parts.keys()) {
      const source = mesh instanceof InstancedMesh ? mesh.sourceMesh : mesh instanceof Mesh ? mesh : undefined;
      if (source) this.instanceSources.add(source);
    }
    for (const source of this.acceptedBatches.keys()) if (!this.instanceSources.has(source)) this.acceptedBatches.delete(source);
    const wasActive = !!this.resource;
    if (!effective(config) || !this.parts.size) {
      this.resource?.dispose(); this.resource = undefined;
      this.cageKey = "";
      for (const material of this.nativeShadowMaterials) releaseNativeLatticeShadowDepthWrapper(material);
      this.nativeShadowMaterials.clear();
      for (const material of this.authoredShadowMaterials) releaseLatticeShadowAdapter(material);
      this.authoredShadowMaterials.clear();
      for (const mesh of this.parts.keys()) { setMaterialBoundsExpansion(mesh, null); setMeshWindingTurned(mesh, this, false); }
    } else {
      this.validateInstanceOwners();
      const caps = this.root.getEngine().getCaps();
      if (caps.maxVertexTextureImageUnits < 1 || !caps.textureFloat || (this.root.getEngine() as { webGLVersion?: number }).webGLVersion === 1)
        throw new Error("Lattice deformation requires vertex float-texture sampling.");
      this.nextNativeMaterials = new Set();
      this.nextAuthoredMaterials = new Set();
      for (const mesh of this.parts.keys()) this.prepareMaterials(mesh.material ?? mesh.getScene().defaultMaterial);
      for (const material of this.nativeShadowMaterials) if (!this.nextNativeMaterials.has(material)) { releaseNativeLatticeShadowDepthWrapper(material); this.nativeShadowMaterials.delete(material); }
      for (const material of this.authoredShadowMaterials) if (!this.nextAuthoredMaterials.has(material)) { releaseLatticeShadowAdapter(material); this.authoredShadowMaterials.delete(material); }
      this.nextNativeMaterials = undefined;
      this.nextAuthoredMaterials = undefined;
      const bounds = config.fitToMesh ? this.fit ?? (this.fit = this.fitBounds()) : { min: Vector3.FromArray(config.boundsMin), max: Vector3.FromArray(config.boundsMax) };
      if ([...bounds.min.asArray(), ...bounds.max.asArray()].some((value) => !Number.isFinite(value) || Math.abs(value) > 1e10))
        throw new Error("Lattice fit bounds must remain within finite component coordinates ±1e10.");
      const size = bounds.max.subtract(bounds.min);
      size.maximizeInPlaceFromFloats(0.0001, 0.0001, 0.0001);
      const position = bounds.min.add(bounds.max).scaleInPlace(0.5);
      const cageKey = JSON.stringify([config.resolution, config.strength, config.offsets, size.asArray(), position.asArray()]);
      let lattice = this.resource?.lattice;
      if (!lattice || lattice.resolutionX !== config.resolution[0] || lattice.resolutionY !== config.resolution[1] || lattice.resolutionZ !== config.resolution[2]) {
        lattice = new Lattice({ resolutionX: config.resolution[0], resolutionY: config.resolution[1], resolutionZ: config.resolution[2], position, size });
        this.applyOffsets(lattice, config);
        const next = new CageResource(this.root, lattice);
        this.resource?.dispose(); this.resource = next;
      } else if (cageKey !== this.cageKey) {
        lattice.position.copyFrom(position); lattice.size.copyFrom(size); lattice.update();
        this.applyOffsets(lattice, config); this.resource!.plugin.refreshData();
      }
      if (cageKey !== this.cageKey) this.mirrors = mirrorsWhole(lattice);
      this.updateBounds(cageKey !== this.cageKey);
      this.cageKey = cageKey;
    }
    if (wasActive !== !!this.resource || !!this.resource && this.materialsDirty) this.invalidateMaterials();
    for (const [mesh, part] of this.parts) {
      part.material = mesh.material;
      part.slots = mesh.material instanceof MultiMaterial ? [...mesh.material.subMaterials] : [];
    }
    this.materialsDirty = false;
    const scene = this.root.getScene();
    if (this.resource && !this.frameObserver) {
      this.frameObserver = scene.onBeforeRenderObservable.add(this.beforeFrame);
      let active = activeByScene.get(scene); if (!active) { active = new Set(); activeByScene.set(scene, active); }
      active.add(this);
    } else if (!this.resource && this.frameObserver) { scene.onBeforeRenderObservable.remove(this.frameObserver); this.frameObserver = null; activeByScene.get(scene)?.delete(this); }
  }
  private validateInstanceOwners(): void {
    for (const source of this.instanceSources) {
      if (source.instances.length === 0) { this.acceptedBatches.delete(source); continue; }
      const accepted = this.acceptedBatches.get(source);
      if (accepted && this.batchUnchanged(source, accepted)) continue;
      this.acceptedBatches.delete(source);
      if (meshLatticeBinding(source) !== this)
        throw new Error("A lattice cage cannot span a regular-instance batch owned by different components. Use component-owned model instances or separate Mesh clones sharing geometry.");
      for (const instance of source.instances) if (meshLatticeBinding(instance) !== this)
        throw new Error("A lattice cage cannot span a regular-instance batch owned by different components. Use component-owned model instances or separate Mesh clones sharing geometry.");
      this.acceptedBatches.set(source, this.acceptBatch(source));
    }
  }
  private acceptBatch(source: Mesh): AcceptedBatch {
    const members: AbstractMesh[] = [source, ...source.instances];
    const origins = members.map((member) => member._masterMesh ?? member);
    const nodes: Node[] = [], parents: (Node | null)[] = [], walked = new Set<Node>();
    for (const origin of origins) for (let node: Node | null = origin; node && !walked.has(node); node = node.parent) {
      walked.add(node); nodes.push(node); parents.push(node.parent);
    }
    return { members, origins, nodes, parents, marks: latticeMarksRevision() };
  }
  /** True when re-resolving every member's owner could not give a different answer. */
  private batchUnchanged(source: Mesh, batch: AcceptedBatch): boolean {
    if (batch.marks !== latticeMarksRevision()) return false;
    const { instances } = source;
    if (instances.length + 1 !== batch.members.length) return false;
    for (let index = 0; index < batch.members.length; index++) {
      const member = index === 0 ? source : instances[index - 1]!;
      if (member !== batch.members[index] || (member._masterMesh ?? member) !== batch.origins[index]) return false;
    }
    for (let index = 0; index < batch.nodes.length; index++) if (batch.nodes[index]!.parent !== batch.parents[index]) return false;
    return true;
  }
  private invalidateMaterials(): void {
    const materials = new Set<Material>();
    for (const mesh of this.parts.keys()) for (const subMesh of mesh.subMeshes ?? []) {
      const material = subMesh.getMaterial(); if (material) materials.add(material);
    }
    // markDirty also resets frozen draw-wrapper readiness, unlike markAsDirty.
    for (const material of materials) material.markDirty(true);
    markSceneReadinessDirty(this.root.getScene(), "lattice");
  }
  private applyOffsets(lattice: Lattice, config: LatticeDeformerConfig): void {
    for (let z = 0; z < lattice.resolutionZ; z++) for (let y = 0; y < lattice.resolutionY; y++) for (let x = 0; x < lattice.resolutionX; x++) {
      const i = 3 * (x + lattice.resolutionX * (y + lattice.resolutionY * z));
      lattice.data[x]![y]![z]!.addInPlaceFromFloats((config.offsets[i] ?? 0) * config.strength, (config.offsets[i + 1] ?? 0) * config.strength, (config.offsets[i + 2] ?? 0) * config.strength);
    }
  }
  private prepareMaterials(material: Material): void {
    if (material instanceof MultiMaterial) { for (const part of material.subMaterials) if (part) this.prepareMaterials(part); return; }
    if (this.authoredShadowMaterials.has(material)) { this.nextAuthoredMaterials?.add(material); return; }
    if (ensureLatticeShadowAdapter(material)) {
      this.authoredShadowMaterials.add(material); this.nextAuthoredMaterials?.add(material); return;
    }
    if (!(material instanceof PBRBaseMaterial || material instanceof StandardMaterial) || material instanceof NodeMaterial)
      throw new Error(`Lattice deformation has no shader adapter for material "${material.name}".`);
    if (!ensureLatticeDeformerPlugin(material))
      throw new Error(`Lattice deformation has no qualified native adapter for material "${material.name}".`);
    this.nextNativeMaterials?.add(material);
    if (!this.nativeShadowMaterials.has(material)) {
      ensureNativeLatticeShadowDepthWrapper(material);
      this.nativeShadowMaterials.add(material);
    }
  }
  private fitBounds(): { min: Vector3; max: Vector3 } {
    return fitPartBounds(this.root, this.parts);
  }
  private updateBounds(force: boolean): void {
    const lattice = this.resource?.lattice;
    if (!lattice) return;
    const rootMatrix = this.root.computeWorldMatrix();
    force ||= this.rootFlag !== rootMatrix.updateFlag; this.rootFlag = rootMatrix.updateFlag;
    if (!this.judgedSize.equals(lattice.size) || !this.judgedPosition.equals(lattice.position)) {
      this.judgedSize.copyFrom(lattice.size); this.judgedPosition.copyFrom(lattice.position);
      for (const part of this.parts.values()) part.held = false;
    }
    const scene = this.root.getScene();
    this.boundsFrame = scene.getFrameId(); this.boundsRender = scene.getRenderId();
    for (const [mesh, part] of this.parts) {
      if (mesh.isDisposed()) continue;
      mesh.computeWorldMatrix();
      const world = mesh.getWorldMatrix();
      if (!force && part.matrixFlag === world.updateFlag) continue;
      part.matrixFlag = world.updateFlag;
      world.invertToRef(this.inverse); rootMatrix.multiplyToRef(this.inverse, this.relative);
      this.minimum.copyFrom(part.minimum); this.maximum.copyFrom(part.maximum);
      // Trilinear interpolation stays inside the convex hull of its controls.
      // Union with original bounds retains vertices outside the cage.
      for (const plane of lattice.data) for (const row of plane) for (const control of row) {
        control.addToRef(lattice.position, this.point);
        Vector3.TransformCoordinatesToRef(this.point, this.relative, this.point);
        this.minimum.minimizeInPlace(this.point); this.maximum.maximizeInPlace(this.point);
      }
      part.bounds.reConstruct(this.minimum, this.maximum, world);
      setMaterialBoundsExpansion(mesh, part.bounds);
      part.held = this.holds(part, world);
      setMeshWindingTurned(mesh, this, this.mirrors && part.held);
    }
  }
  /**
   * Whether `part`, drawn by `world`, counts as in the cage, which mirrors nothing outside it: all of it has to lie in
   * the box, and from then on only its centre, or one that turns in a box fit to it would change back and forth.
   */
  private holds(part: Part, world: Matrix): boolean {
    const { position, size } = this.resource!.lattice;
    this.root.computeWorldMatrix().invertToRef(this.inverse); world.multiplyToRef(this.inverse, this.relative);
    const reach = 0.5 + INSIDE_TOLERANCE;
    for (let corner = 0; corner < (part.held ? 1 : 8); corner++) {
      if (part.held) part.minimum.addToRef(part.maximum, this.point).scaleInPlace(0.5);
      else this.point.set(corner & 1 ? part.maximum.x : part.minimum.x, corner & 2 ? part.maximum.y : part.minimum.y, corner & 4 ? part.maximum.z : part.minimum.z);
      Vector3.TransformCoordinatesToRef(this.point, this.relative, this.point);
      this.point.subtractInPlace(position);
      if (Math.abs(this.point.x) > size.x * reach || Math.abs(this.point.y) > size.y * reach || Math.abs(this.point.z) > size.z * reach) return false;
    }
    return true;
  }
  private matrices(): void {
    const world = this.root.computeWorldMatrix();
    const origin = this.root.getScene().floatingOriginOffset;
    const x = origin?.x ?? 0, y = origin?.y ?? 0, z = origin?.z ?? 0;
    if (this.bindMatrixFlag === world.updateFlag && this.bindOrigin.equalsToFloats(x, y, z)) return;
    this.bindMatrixFlag = world.updateFlag; this.bindOrigin.set(x, y, z);
    this.toWorld.copyFrom(world).addTranslationFromFloats(-x, -y, -z);
    this.toWorld.invertToRef(this.fromWorld);
  }
  bindBuffer(buffer: UniformBuffer): void {
    this.matrices(); this.resource!.plugin.bindForSubMesh(buffer);
    buffer.updateMatrix("hapticWorldToLattice", this.fromWorld);
    buffer.updateMatrix("hapticLatticeToWorld", this.toWorld);
  }
  bindEffect(effect: Effect): void {
    this.resource!.bridge.bindToEffect(effect, "Lattice");
    this.bindBuffer(this.resource!.bridge);
  }
  dispose(): void {
    const wasActive = !!this.resource;
    this.shapeRevision++;
    this.root.onDisposeObservable.remove(this.disposeObserver);
    this.root.getScene().onBeforeRenderObservable.remove(this.frameObserver);
    activeByScene.get(this.root.getScene())?.delete(this);
    this.resource?.dispose(); this.resource = undefined;
    for (const material of this.nativeShadowMaterials) releaseNativeLatticeShadowDepthWrapper(material);
    this.nativeShadowMaterials.clear();
    for (const material of this.authoredShadowMaterials) releaseLatticeShadowAdapter(material);
    this.authoredShadowMaterials.clear();
    if (wasActive) this.invalidateMaterials();
    for (const [mesh, part] of this.parts) { mesh.onMaterialChangedObservable.remove(part.materialObserver); setMaterialBoundsExpansion(mesh, null); setMeshWindingTurned(mesh, this, false); }
    this.parts.clear();
    this.instanceSources.clear();
    this.acceptedBatches.clear();
  }
}
