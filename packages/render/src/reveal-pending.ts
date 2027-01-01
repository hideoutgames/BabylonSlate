import type { Material } from "@babylonjs/core/Materials/material";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { Node } from "@babylonjs/core/node";
import type { Observer } from "@babylonjs/core/Misc/observable";
import type { Scene } from "@babylonjs/core/scene";
import { drawingMesh } from "./instance-source";
import { ObjectTable } from "./object-table";

/**
 * Meshes a world view does not draw yet: each had nothing to draw (a spawned mesh, or one whose Material changed)
 * when a tolerant probe found its first variant still compiling (`isMeshFrameReady`). Every pass leaves it out (the
 * camera cull's output, shadow caster lists, outline masks, picking), so it never shows as a depth, shadow or pick
 * ghost and the frame never waits for it. Gameplay, physics and its own visibility flags are untouched. A leaf
 * module: probes, passes and the shadow controller read it without importing each other.
 *
 * A hidden mesh is revealed once every variant it draws with is ready, together with the other hidden meshes of its
 * actor, so an actor appears whole on one frame. Each pass's probe notes its own variant (`noteRevealProbe`: colour,
 * transparent depth pre-pass, geometry buffers, and in the colour probe the caster depth variant for every shadow map
 * that has drawn); a world view's readiness round (`revealRound`) reveals at its end, before the frame draws, only what
 * no pass found unready. A mesh that has drawn with its Material is never hidden again (`hasDrawn`): a later variant
 * change hot-swaps it like any drawn mesh.
 */
const pending = new WeakSet<AbstractMesh>();
/**
 * Per Scene, its pending meshes that are not disposed, so a pass can tell in O(1) that it has none to leave out
 * (`hasRevealPending`). A mesh joins when hidden and leaves when revealed or disposed (it then left the Scene's list).
 */
const pendingInScene = new WeakMap<Scene, Set<AbstractMesh>>();
const disposeObservers = new WeakMap<AbstractMesh, Observer<Node>>();

function trackPending(mesh: AbstractMesh): void {
  const scene = mesh.getScene();
  let members = pendingInScene.get(scene);
  if (!members) pendingInScene.set(scene, (members = new Set()));
  members.add(mesh);
  if (!disposeObservers.has(mesh)) disposeObservers.set(mesh, mesh.onDisposeObservable.addOnce(() => untrackPending(mesh)));
}

function untrackPending(mesh: AbstractMesh): void {
  pendingInScene.get(mesh.getScene())?.delete(mesh);
  const observer = disposeObservers.get(mesh);
  if (!observer) return;
  disposeObservers.delete(mesh);
  mesh.onDisposeObservable.remove(observer);
}
/** Hidden meshes whose own variants are all ready: each waits for the rest of its actor. */
const ready = new WeakSet<AbstractMesh>();
/** Each hidden mesh's actor root, and each root's hidden meshes. */
const groupOf = new WeakMap<AbstractMesh, Node>();
const groups = new WeakMap<Node, Set<AbstractMesh>>();
/** The Material each mesh last drew with (a probe found it ready, or it was revealed). */
const drawnWith = new ObjectTable<AbstractMesh, Material | null>();
const revealListeners = new WeakMap<Scene, Set<(mesh: AbstractMesh) => void>>();

/** The readiness round in progress: hidden meshes some pass found ready, and those one found unready. */
let roundDepth = 0;
const seen = new Set<AbstractMesh>();
const blocked = new Set<AbstractMesh>();

/** Play's actor roots (`actor-{slot}`) and the editor's (`EDITOR_ACTOR_MESH_PREFIX` in scene-loader.ts). */
const PLAY_ACTOR = /^actor-\d+$/;
const EDITOR_ACTOR_PREFIX = "editorActor:";

/** The nearest actor root above or at `mesh`; a mesh outside any actor is its own group. */
function actorRoot(mesh: AbstractMesh): Node {
  for (let node: Node | null = mesh; node; node = node.parent)
    if (PLAY_ACTOR.test(node.name) || node.name.startsWith(EDITOR_ACTOR_PREFIX)) return node;
  return mesh;
}

export function isRevealPending(mesh: AbstractMesh): boolean {
  return pending.has(mesh);
}

/** Whether any mesh of `scene` that is not disposed is hidden until ready: false means `isRevealPending` holds for none of its listed meshes. */
export function hasRevealPending(scene: Scene): boolean {
  return (pendingInScene.get(scene)?.size ?? 0) > 0;
}

/**
 * Whether `mesh` has drawn with its current Material: such a mesh is never hidden. An instance has when its source,
 * whose batch draws it, has.
 */
export function hasDrawn(mesh: AbstractMesh): boolean {
  const drawn = (probed: AbstractMesh) => drawnWith.has(probed) && drawnWith.get(probed) === (probed.material ?? null);
  const source = drawingMesh(mesh);
  return drawn(mesh) || (source !== mesh && drawn(source));
}

/**
 * Whether `mesh` itself has drawn with its current Material (`hasDrawn` without an instance's source): a new instance
 * is revealed with its actor's other meshes even where its batch has drawn.
 */
export function hasDrawnItself(mesh: AbstractMesh): boolean {
  return drawnWith.has(mesh) && drawnWith.get(mesh) === (mesh.material ?? null);
}

/** A probe found `mesh` ready to draw with its current Material. */
export function noteDrawn(mesh: AbstractMesh): void {
  drawnWith.set(mesh, mesh.material ?? null);
}

/** Per Scene, a number that moves whenever one of its meshes is hidden or revealed. */
const revisions = new WeakMap<Scene, number>();

function noteRevealChange(mesh: AbstractMesh): void {
  const scene = mesh.getScene();
  revisions.set(scene, (revisions.get(scene) ?? 0) + 1);
}

/** A number that moves whenever one of `scene`'s meshes is hidden until ready or revealed (`isRevealPending` changes). */
export function revealPendingRevision(scene: Scene): number {
  return revisions.get(scene) ?? 0;
}

export function hideUntilReady(mesh: AbstractMesh): void {
  if (pending.has(mesh) && groupOf.has(mesh)) return;
  if (!pending.has(mesh)) noteRevealChange(mesh);
  pending.add(mesh);
  trackPending(mesh);
  const root = actorRoot(mesh);
  groupOf.set(mesh, root);
  let members = groups.get(root);
  if (!members) groups.set(root, (members = new Set()));
  members.add(mesh);
}

/**
 * A pass probed a hidden mesh's variant for it. Inside a round the mesh is revealed at the round's end if no pass found
 * its variant unready. Outside a round this probe decides alone.
 */
export function noteRevealProbe(mesh: AbstractMesh, isReady: boolean): void {
  if (!pending.has(mesh)) return;
  if (roundDepth > 0) {
    if (!isReady) blocked.add(mesh);
    else seen.add(mesh);
    return;
  }
  if (!isReady) {
    ready.delete(mesh);
    return;
  }
  ready.add(mesh);
  const root = groupOf.get(mesh);
  if (root) revealIfReady(root);
}

/** A hidden mesh whose variant failed to compile stays hidden, and no longer holds back the rest of its actor. */
export function noteRevealFailed(mesh: AbstractMesh): void {
  const root = groupOf.get(mesh);
  if (!root) return;
  groupOf.delete(mesh);
  ready.delete(mesh);
  const members = groups.get(root);
  members?.delete(mesh);
  // Inside a round its end reveals the rest.
  if (members && roundDepth === 0) revealIfReady(root);
}

/**
 * A world view's readiness round: `probe` asks each pass; when it passes, each hidden mesh some pass found ready and
 * none found unready is ready, and every actor whose hidden meshes are all ready is revealed before the frame draws.
 */
export function revealRound(probe: () => boolean): boolean {
  roundDepth += 1;
  let passed = false;
  try {
    passed = probe();
    return passed;
  } finally {
    roundDepth -= 1;
    if (roundDepth === 0) {
      for (const mesh of blocked) ready.delete(mesh);
      if (passed) {
        const roots = new Set<Node>();
        for (const mesh of seen) {
          if (blocked.has(mesh) || !pending.has(mesh)) continue;
          ready.add(mesh);
          const root = groupOf.get(mesh);
          if (root) roots.add(root);
        }
        for (const root of roots) revealIfReady(root);
      }
      seen.clear();
      blocked.clear();
    }
  }
}

/**
 * Reveals the hidden meshes of the actor at `root` once each one a probe can draw (enabled and visible) is ready: from
 * this frame on every pass draws them, and the Scene's listeners hear of each (its shadow maps redraw with it). A
 * disabled or invisible one that is not ready stays hidden until it is.
 */
function revealIfReady(root: Node): void {
  const members = groups.get(root);
  if (!members) return;
  for (const member of members) {
    if (member.isDisposed()) members.delete(member);
    else if (!ready.has(member) && member.isEnabled() && member.isVisible) return;
  }
  for (const member of [...members]) {
    if (!ready.has(member)) continue;
    members.delete(member);
    if (pending.delete(member)) noteRevealChange(member);
    untrackPending(member);
    ready.delete(member);
    groupOf.delete(member);
    noteDrawn(member);
    for (const listener of revealListeners.get(member.getScene()) ?? []) listener(member);
  }
  if (!members.size) groups.delete(root);
}

export function onMeshRevealed(scene: Scene, listener: (mesh: AbstractMesh) => void): () => void {
  let listeners = revealListeners.get(scene);
  if (!listeners) revealListeners.set(scene, (listeners = new Set()));
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
