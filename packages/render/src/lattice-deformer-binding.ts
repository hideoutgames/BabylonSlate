import type { Effect } from "@babylonjs/core/Materials/effect";
import type { Material } from "@babylonjs/core/Materials/material";
import type { InstancedMesh } from "@babylonjs/core/Meshes/instancedMesh";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { SubMesh } from "@babylonjs/core/Meshes/subMesh";
import type { UniformBuffer } from "@babylonjs/core/Materials/uniformBuffer";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { Node } from "@babylonjs/core/node";
import { ObjectTable } from "./object-table";

/** Leaf shared by the compiler, native adapters, and scene cage owners. */
export interface LatticeBinding {
  readonly active: boolean;
  /**
   * Moves whenever what the cage does to a mesh may have changed, apart from that mesh's own world matrix and geometry:
   * its controls, its parts, its activity and its root's world matrix (read when asked). The shadow refresh compares it.
   */
  revision(): number;
  /** Whether this cage widened `mesh`'s bounds to hold its deformed shape: one of its parts, while it is active. */
  widens(mesh: AbstractMesh): boolean;
  bindEffect(effect: Effect): void;
  bindBuffer(buffer: UniformBuffer): void;
}
/** One entry per marked node keeps the parent walk to a single lookup per level. */
interface LatticeMark { root: boolean; binding?: LatticeBinding }
const marks = new ObjectTable<Node, LatticeMark>();
/** Bound owners, active or not: a zero-strength or identity cage stays bound. While zero no mesh can resolve a binding, so the per-draw parent walk is skipped. */
let liveBindings = 0;
/** Bumps whenever a mark is added or changed, so a cached ownership proof can tell the walk's stopping points moved. */
let marksRevision = 0;
export function latticeMarksRevision(): number { return marksRevision; }
export function markLatticeComponentRoot(root: AbstractMesh): void {
  const mark = marks.get(root);
  if (mark) { if (!mark.root) { mark.root = true; marksRevision++; } }
  else { marks.set(root, { root: true }); marksRevision++; }
}
export function isLatticeComponentRoot(node: Node): boolean { return marks.get(node)?.root === true; }
export function setLatticeBinding(root: AbstractMesh, binding?: LatticeBinding): void {
  const mark = marks.get(root);
  const bound = mark?.binding !== undefined;
  if (binding) {
    if (mark) { if (mark.binding !== binding) { mark.binding = binding; marksRevision++; } }
    else { marks.set(root, { root: false, binding }); marksRevision++; }
    if (!bound) liveBindings++;
  } else if (bound) {
    mark!.binding = undefined;
    liveBindings--;
    marksRevision++;
  }
}
export function meshLatticeBinding(mesh?: AbstractMesh): LatticeBinding | undefined {
  if (liveBindings === 0) return undefined;
  // Babylon LOD meshes borrow their master's world matrix even when parentless.
  const master = mesh?._masterMesh;
  for (let node: Node | null | undefined = master ?? mesh; node; node = node.parent) {
    const mark = marks.get(node);
    if (!mark) continue;
    if (mark.binding) return mark.binding;
    if (mark.root) return undefined;
  }
  return undefined;
}
export function hasMeshLatticeDeformer(mesh?: AbstractMesh): boolean { return meshLatticeBinding(mesh)?.active === true; }
/** The active cage deforming `mesh`, or undefined. */
export function activeMeshLatticeBinding(mesh?: AbstractMesh): LatticeBinding | undefined {
  const binding = meshLatticeBinding(mesh);
  return binding?.active ? binding : undefined;
}
/** Whether an active cage deforms `mesh` and widened its bounds to hold the deformed shape (`LatticeBinding.widens`). */
export function hasBoundedLatticeDeformer(mesh: AbstractMesh): boolean {
  return activeMeshLatticeBinding(mesh)?.widens(mesh) === true;
}
const deforming = new WeakMap<Effect, boolean>();
/** Whether `effect` was compiled with the cage: a Material may still draw its previous program after a cage came or went. */
export function effectDeforms(effect: Effect): boolean {
  let deforms = deforming.get(effect);
  if (deforms === undefined) deforming.set(effect, (deforms = /^#define HAPTIC_LATTICE\b/m.test(effect.defines)));
  return deforms;
}
/** Babylon's sign of a mesh's world matrix, which the passes that cull by winding ask. */
type Determined = { _getWorldMatrixDeterminant(): number };
/** The meshes whose winding is turned round, each with the cage that turns it. */
const turnedBy = new WeakMap<AbstractMesh, LatticeBinding>();
/** Whether a cage turns `mesh` itself, as long as the mesh is still under it: one re-parented away is right at once. */
function turnedItself(mesh: AbstractMesh): boolean {
  const cage = turnedBy.get(mesh);
  return cage !== undefined && meshLatticeBinding(mesh) === cage;
}
/** Whether the draws of `mesh` turn its winding for a cage. A level of detail answers by its master, as Babylon does. */
export function meshWindingTurned(mesh: AbstractMesh): boolean {
  return turnedItself(mesh) || (!!mesh._masterMesh && turnedItself(mesh._masterMesh));
}
type Draws = {
  render(subMesh: SubMesh, enableAlphaMode: boolean, replacement?: AbstractMesh): Mesh;
  _getDrawSideOrientation(material: Material, effectiveMesh?: AbstractMesh): number;
};
const drawsOf = (mesh: unknown) => Object.getPrototypeOf(mesh) as Draws;
/** The sub-mesh `Mesh.render` is drawing, of a mesh that `renderTurned` stands in for. */
let drawing: SubMesh | undefined;
/** While that draw takes its winding: its program knows no cage, so it draws the mesh as it is. */
let drawsUndeformed = false;
/**
 * Stand in for `Mesh.render` and the winding it takes, on a mesh that draws one a cage turned. A colour or geometry pass
 * goes on drawing a Material's previous program while the one with the cage compiles (`variant-swaps.ts`): such a draw
 * keeps the mesh's own winding. A pick draws through `Mesh.render` too and goes by the Effect of its own pass: an
 * authored Material's pick program draws only once it is ready, any other Material picks as it draws. A shadow map and an outline draw the mesh themselves, once the program with the cage is ready, so they
 * ask `_getWorldMatrixDeterminant` alone. So does Babylon when it batches instances, which must not part and join while
 * programs compile.
 */
function renderTurned(this: Mesh, subMesh: SubMesh, enableAlphaMode: boolean, replacement?: AbstractMesh): Mesh {
  const outer = drawing;
  drawing = subMesh;
  try { return drawsOf(this).render.call(this, subMesh, enableAlphaMode, replacement); }
  finally { drawing = outer; }
}
function sideTurned(this: Mesh, material: Material, effectiveMesh?: AbstractMesh): number {
  const effect = drawing?.effect;
  drawsUndeformed = !!effect && !effectDeforms(effect);
  try { return drawsOf(this)._getDrawSideOrientation.call(this, material, effectiveMesh); }
  finally { drawsUndeformed = false; }
}
/**
 * Stands in for `_getWorldMatrixDeterminant` on a mesh that a cage turned once, for good (a property taken off again
 * slows every read of the mesh): Babylon's own answer, with its sign turned once while a cage turns the mesh.
 */
function turnedDeterminant(this: AbstractMesh & Determined): number {
  const own = (Object.getPrototypeOf(this) as Determined)._getWorldMatrixDeterminant.call(this);
  return drawsUndeformed || (this._masterMesh && turnedItself(this._masterMesh)) || !turnedItself(this) ? own : -own;
}
/** Has the draws of `mesh` by programs with the cage turn its winding round, for a `cage` that mirrors it, or no longer. */
export function setMeshWindingTurned(mesh: AbstractMesh, cage: LatticeBinding, turned: boolean): void {
  if (turned === (turnedBy.get(mesh) === cage)) return;
  if (!turned) { turnedBy.delete(mesh); return; }
  turnedBy.set(mesh, cage);
  (mesh as unknown as Determined)._getWorldMatrixDeterminant = turnedDeterminant;
  // An instance is drawn by its source, alone or in its batch.
  const drawn = ((mesh as InstancedMesh).sourceMesh ?? mesh) as unknown as Draws;
  drawn.render = renderTurned;
  drawn._getDrawSideOrientation = sideTurned;
}
/** `hapticLatticeEnabled`: 0 without a cage, 1 under one, 2 under one whose mirror the draw's winding follows already. */
function latticeState(binding: LatticeBinding | undefined, mesh: AbstractMesh | undefined): number {
  return !binding?.active ? 0 : meshWindingTurned(mesh!) ? 2 : 1;
}
export function bindMeshLatticeDeformer(effect: Effect, mesh?: AbstractMesh): void {
  const binding = meshLatticeBinding(mesh);
  effect.setFloat("hapticLatticeEnabled", latticeState(binding, mesh));
  if (binding?.active) binding.bindEffect(effect);
}
export function bindMeshLatticeDeformerBuffer(buffer: UniformBuffer, mesh?: AbstractMesh): void {
  const binding = meshLatticeBinding(mesh);
  buffer.updateFloat("hapticLatticeEnabled", latticeState(binding, mesh));
  if (binding?.active) binding.bindBuffer(buffer);
}
let authoredShadowAdapter: ((material: Material) => boolean) | undefined;
let authoredShadowRelease: ((material: Material) => void) | undefined;
export function registerLatticeShadowAdapter(adapter: (material: Material) => boolean, release?: (material: Material) => void): void { authoredShadowAdapter = adapter; authoredShadowRelease = release; }
export function ensureLatticeShadowAdapter(material: Material): boolean { return authoredShadowAdapter?.(material) ?? false; }
export function releaseLatticeShadowAdapter(material: Material): void { authoredShadowRelease?.(material); }
/** Shadow depth wrappers installed only for lattice cages, each with whether that still holds. */
const cageShadowWrappers = new WeakMap<object, () => boolean>();
/** Marks a shadow depth wrapper whose only vertex change is the lattice, applied to meshes with an active cage. */
export function markCageShadowWrapper(wrapper: object, cageOnly: () => boolean): void { cageShadowWrappers.set(wrapper, cageOnly); }
/** True when `wrapper` draws a mesh without an active cage as its own geometry, as the stock depth program would. */
export function isCageOnlyShadowWrapper(wrapper: object): boolean { return cageShadowWrappers.get(wrapper)?.() === true; }
