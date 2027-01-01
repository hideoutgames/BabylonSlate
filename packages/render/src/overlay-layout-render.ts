import type { AbstractEngine } from "@babylonjs/core/Engines/abstractEngine";
import { Matrix, Quaternion } from "@babylonjs/core/Maths/math.vector";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { Observer } from "@babylonjs/core/Misc/observable";
import type { Node } from "@babylonjs/core/node";
import type { Scene } from "@babylonjs/core/scene";
import { overlayClipContains, overlayLayoutKey, overlayRectContains, sameOverlayClip, type OverlayLayoutEntry, type OverlayLayoutRect } from "@haptic/core";
import type { CommandMessage } from "@haptic/bridge";
import { overlaySortKey, quantizeOverlayDepth } from "./overlay-paint-order";
import { noteRenderChange } from "./render-change-journal";
import { ObjectMarks, ObjectTable } from "./object-table";

type LayoutCommand = Extract<CommandMessage, { type: "sceneLayerLayout" }>;
type LayoutEntry = LayoutCommand["entries"][number];
/** A scrolling box's offset and range, as its layout says. */
export type OverlayScroll = NonNullable<OverlayLayoutEntry["scroll"]>;
/** Room (pixels) a scroll at its end may keep from rounding. */
const SCROLL_END_TOLERANCE = 0.01;
/**
 * How well a box takes a scroll of `dx`, `dy` along its axes, of which the larger decides: 3 when it can move that way,
 * 2 when it stands at that end, 1 when it scrolls along its other axis only, 0 when all it holds fits.
 */
export function overlayScrollFit(scroll: OverlayScroll, dx: number, dy: number): number {
  const [delta, at, max] = Math.abs(dx) > Math.abs(dy) ? [dx, scroll.x, scroll.maxX] : [dy, scroll.y, scroll.maxY];
  if (delta !== 0 && max > 0) return (delta > 0 ? max - at : at) > SCROLL_END_TOLERANCE ? 3 : 2;
  return scroll.maxX > 0 || scroll.maxY > 0 ? 1 : 0;
}
const clips = new ObjectTable<Node, OverlayLayoutRect | null>();
const editorClipOwner = {};
const virtualDisabled = new ObjectTable<AbstractMesh, boolean>();
function restoreVirtualMesh(mesh: AbstractMesh): void {
  const enabled = virtualDisabled.get(mesh);
  if (enabled !== undefined) { mesh.setEnabled(enabled); virtualDisabled.delete(mesh); }
}
function setVirtualRealized(mesh: AbstractMesh, realized: boolean): void {
  if (realized) restoreVirtualMesh(mesh);
  else {
    if (!virtualDisabled.has(mesh)) virtualDisabled.set(mesh, mesh.isEnabled(false));
    mesh.setEnabled(false);
  }
}
const sceneClips = new WeakMap<Scene, {
  owners: Set<object>;
  refresh: () => void;
  dispose: () => void;
}>();
function inheritedClip(mesh: AbstractMesh): OverlayLayoutRect | null {
  for (let current: Node | null = mesh; current; current = current.parent) {
    if (clips.has(current)) return clips.get(current) ?? null;
  }
  return null;
}
/**
 * `inheritedClip` for the refresh pass: shares work between meshes with common
 * ancestors and records every parent link the answer depends on, so a later
 * frame can tell whether any of them was reparented.
 */
function watchedInheritedClip(
  mesh: AbstractMesh,
  resolved: Map<Node, OverlayLayoutRect | null>,
  watched: Map<Node, Node | null>,
): OverlayLayoutRect | null {
  const path: Node[] = [];
  let clip: OverlayLayoutRect | null = null;
  for (let current: Node | null = mesh; current; current = current.parent) {
    if (resolved.has(current)) { clip = resolved.get(current) ?? null; break; }
    if (clips.has(current)) { clip = clips.get(current) ?? null; resolved.set(current, clip); break; }
    path.push(current);
  }
  for (const node of path) { resolved.set(node, clip); watched.set(node, node.parent); }
  return clip;
}
/** No clip bounds `mesh`, nor what stands under it, whatever holds it: an open list, as Unreal's, is a window over its layer. */
export function drawUnclipped(mesh: AbstractMesh): void { clips.set(mesh, null); }

/** The clip that bounds what `mesh` draws (its own layout entry's, else its nearest ancestor's); null for none. */
export function overlayClipOf(mesh: AbstractMesh): OverlayLayoutRect | null {
  return inheritedClip(mesh);
}
/** The same clip is checked by normal ray picks and enlarged touch targets. `turned`: the view draws the mesh turned upright (`overlayClipPixels`). */
export function overlayClipAllowsPoint(mesh: AbstractMesh, x: number, y: number, turned = false): boolean {
  const clip = inheritedClip(mesh);
  return !clip || overlayClipContains(clip, x, y, turned);
}
// Clipped meshes bind every frame; project their corners through shared scratch. Matrices, for the precision of their numbers.
const scratchViewport = new Matrix();
const scratchProjection = new Matrix();
/** Meshes drawing through a clip's scissor hooks (`installClip`): one before-bind and one after-render observer. */
const clipHooked = new ObjectMarks<AbstractMesh>();
/** The clip each hooked mesh's last refresh found, to tell the render change journal of a change. */
const drawnClips = new ObjectTable<AbstractMesh, OverlayLayoutRect>();

/** Ends a clip's scissor. */
export function disableOverlayClipScissor(engine: AbstractEngine): void {
  engine.disableScissor();
}

/** A rectangle of pixels in the bound target, from its bottom left. */
export interface PixelRect { x: number; y: number; width: number; height: number }

const scratchScissor: PixelRect = { x: 0, y: 0, width: 0, height: 0 };

/** The pixels each clip leaves (`overlayClipPixels`), worked out once a pass and written into the rectangle kept for it. */
export class PassClipPixels {
  private readonly kept = new WeakMap<OverlayLayoutRect, PixelRect & { pass: number }>();
  private pass = 0;

  /** A pass starts: every clip is measured anew. */
  begin(): void { this.pass += 1; }

  /** What `clip` leaves of a target of `width` × `height` pixels: all of it without a camera, where nothing scissors. */
  of(scene: Scene, clip: OverlayLayoutRect, width: number, height: number): PixelRect {
    let pixels = this.kept.get(clip);
    if (!pixels) this.kept.set(clip, pixels = { x: 0, y: 0, width: 0, height: 0, pass: -1 });
    if (pixels.pass === this.pass) return pixels;
    pixels.pass = this.pass;
    if (!overlayClipPixels(scene, clip, pixels)) { pixels.x = pixels.y = 0; pixels.width = width; pixels.height = height; }
    return pixels;
  }
}

/** Scissors the next draws of `scene` to `clip`'s projected rectangle; false when nothing was enabled (no camera). */
export function enableOverlayClipScissor(scene: Scene, clip: OverlayLayoutRect): boolean {
  if (!overlayClipPixels(scene, clip, scratchScissor)) return false;
  const { x, y, width, height } = scratchScissor;
  scene.getEngine().enableScissor(x, y, width, height);
  return true;
}

/**
 * Writes the pixels `clip`'s scissor leaves of the bound target into `into`; false when it sets none (no camera). Every
 * clip asks in every pass, so the corners are projected here as `Vector3.ProjectToRef` does it, step by step to the same
 * bits: a JavaScript engine may make an object of each fraction that is handed to a function or kept in a field.
 */
export function overlayClipPixels(scene: Scene, clip: OverlayLayoutRect, into: PixelRect): boolean {
  const camera = scene.activeCamera;
  if (!camera) return false;
  const engine = scene.getEngine(), width = engine.getRenderWidth(), height = engine.getRenderHeight();
  const world = scene.getTransformMatrix().m, port = scratchViewport.asArray(), m = scratchProjection.asArray(), { viewport } = camera;
  // NDC to the viewport's pixels: half its size (the Y axis points down) and its middle.
  port[0] = viewport.width * width / 2; port[1] = -(viewport.height * height) / 2;
  port[2] = viewport.x * width + viewport.width * width / 2; port[3] = viewport.height * height / 2 + viewport.y * height;
  // The rows a flat corner reads: X, Y and the translation.
  for (let row = 0; row < 16; row += 4) {
    m[row] = world[row]! * port[0]! + world[row + 3]! * port[2]!;
    m[row + 1] = world[row + 1]! * port[1]! + world[row + 3]! * port[3]!;
    m[row + 3] = world[row + 3]!;
  }
  // All four corners: a turned Scene Layer camera puts any of them at the screen extremes. A view that is turned, as a
  // turned Post-Processing Panel's is, may draw a turned container upright, and then cuts exactly along it.
  const turned = Math.abs(world[1]!) > 1e-9 || Math.abs(world[4]!) > 1e-9 ? clip.turned : undefined;
  const box = turned ?? clip, cos = Math.cos(turned?.angle ?? 0), sin = Math.sin(turned?.angle ?? 0);
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (let corner = 0; corner < 4; corner++) {
    const x = (corner & 1 ? 1 : -1) * box.width / 2, y = (corner & 2 ? 1 : -1) * box.height / 2;
    const cornerX = box.x + x * cos - y * sin, cornerY = box.y + x * sin + y * cos;
    const perspective = 1 / (cornerX * m[3]! + cornerY * m[7]! + m[15]!);
    const pixelX = (cornerX * m[0]! + cornerY * m[4]! + m[12]!) * perspective, pixelY = (cornerX * m[1]! + cornerY * m[5]! + m[13]!) * perspective;
    minX = Math.min(minX, pixelX); maxX = Math.max(maxX, pixelX);
    minY = Math.min(minY, pixelY); maxY = Math.max(maxY, pixelY);
  }
  // The turn there and back leaves an edge a hair beside its pixel.
  if (turned) { minX += 1e-3; minY += 1e-3; maxX -= 1e-3; maxY -= 1e-3; }
  const x = Math.max(0, Math.min(width, Math.floor(minX)));
  const top = Math.max(0, Math.min(height, Math.floor(minY)));
  const right = Math.max(x, Math.min(width, Math.ceil(maxX)));
  const bottom = Math.max(top, Math.min(height, Math.ceil(maxY)));
  const empty = clip.width <= 0 || clip.height <= 0;
  // Babylon's scissor uses a bottom-left origin.
  into.x = (empty ? 1 : x) | 0; into.y = (height - bottom) | 0; into.width = (empty ? 0 : right - x) | 0; into.height = (empty ? 0 : bottom - top) | 0;
  return true;
}

/**
 * How `mesh`'s draws are clipped: undefined when it has no clip hooks, else the clip they scissor to now (null: none,
 * as for a mesh whose clip owner went away until the next refresh). Meshes clipped by the same container share the
 * clip object, so one scissor serves a draw batch of them.
 */
export function overlayDrawClip(mesh: AbstractMesh): OverlayLayoutRect | null | undefined {
  return clipHooked.has(mesh) ? inheritedClip(mesh) : undefined;
}

function installClip(mesh: Mesh): () => void {
  let scissored = false;
  const beforeBind = mesh.onBeforeBindObservable.add(() => {
    const clip = inheritedClip(mesh);
    if (clip && enableOverlayClipScissor(mesh.getScene(), clip)) scissored = true;
  });
  const resetScissor = () => { if (scissored) { disableOverlayClipScissor(mesh.getScene().getEngine()); scissored = false; } };
  const afterRender = mesh.onAfterRenderObservable.add(resetScissor);
  clipHooked.add(mesh);
  return () => {
    clipHooked.delete(mesh);
    mesh.onBeforeBindObservable.remove(beforeBind);
    mesh.onAfterRenderObservable.remove(afterRender);
    resetScissor();
  };
}
function setSceneClipOwner(scene: Scene, owner: object, enabled: boolean): void {
  const existing = sceneClips.get(scene);
  if (!enabled) {
    if (!existing) return;
    existing.owners.delete(owner);
    if (existing.owners.size === 0) existing.dispose();
    else existing.refresh();
    return;
  }
  if (existing) {
    existing.owners.add(owner);
    existing.refresh();
    return;
  }
  const meshes = new Map<Mesh, () => void>();
  let beforeRender: Observer<Scene> | null = null;
  let onDispose: Observer<Scene> | null = null;
  let addedMesh: Observer<AbstractMesh> | null = null;
  let removedMesh: Observer<AbstractMesh> | null = null;
  // A full refresh walks every mesh. Clip assignments change only in
  // applyEditorLayoutClips and OverlayLayoutRenderer, which refresh explicitly.
  // What else decides which meshes need a hook is the mesh list and the parent
  // links the last refresh read. Babylon announces additions late and never
  // announces reparenting, so each frame compares the mesh count, the
  // added/removed flag and those links, and refreshes only when one differs.
  let dirty = true;
  let seenMeshCount = -1;
  let watchedNodes: Node[] = [];
  let watchedParents: (Node | null)[] = [];
  const refresh = () => {
    dirty = false;
    seenMeshCount = scene.meshes.length;
    const resolved = new Map<Node, OverlayLayoutRect | null>();
    const watched = new Map<Node, Node | null>();
    // What a mesh draws through (`overlayDrawClip`) has no Babylon write point: the render change journal hears of each
    // mesh that gains or loses its hooks, or whose clip's rectangle changed.
    for (const [mesh, detach] of meshes) {
      const clip = mesh.isDisposed() ? null : watchedInheritedClip(mesh, resolved, watched);
      if (clip) {
        if (!sameOverlayClip(drawnClips.get(mesh), clip)) { drawnClips.set(mesh, clip); noteRenderChange(mesh); }
        continue;
      }
      detach();
      meshes.delete(mesh);
      drawnClips.delete(mesh);
      noteRenderChange(mesh);
    }
    for (const mesh of scene.meshes) {
      if (!(mesh instanceof Mesh) || meshes.has(mesh)) continue;
      const clip = watchedInheritedClip(mesh, resolved, watched);
      if (!clip) continue;
      meshes.set(mesh, installClip(mesh));
      drawnClips.set(mesh, clip);
      noteRenderChange(mesh);
    }
    watchedNodes = [...watched.keys()];
    watchedParents = [...watched.values()];
  };
  const stale = () => {
    if (dirty || seenMeshCount !== scene.meshes.length) return true;
    for (let index = 0; index < watchedNodes.length; index += 1) {
      if (watchedNodes[index]!.parent !== watchedParents[index]) return true;
    }
    return false;
  };
  const hooks = {
    owners: new Set([owner]),
    refresh,
    dispose: () => {
      scene.onBeforeRenderObservable.remove(beforeRender);
      scene.onDisposeObservable.remove(onDispose);
      scene.onNewMeshAddedObservable.remove(addedMesh);
      scene.onMeshRemovedObservable.remove(removedMesh);
      for (const [mesh, detach] of meshes) {
        detach();
        drawnClips.delete(mesh);
        noteRenderChange(mesh);
      }
      meshes.clear();
      watchedNodes = [];
      watchedParents = [];
      sceneClips.delete(scene);
    },
  };
  sceneClips.set(scene, hooks);
  addedMesh = scene.onNewMeshAddedObservable.add(() => { dirty = true; });
  removedMesh = scene.onMeshRemovedObservable.add(() => { dirty = true; });
  beforeRender = scene.onBeforeRenderObservable.add(() => { if (stale()) refresh(); });
  onDispose = scene.onDisposeObservable.addOnce(hooks.dispose);
  refresh();
}
export function applyEditorLayoutClips(scene: Scene, entries: ReadonlyMap<string, OverlayLayoutEntry>): void {
  // The first mesh of a name wins, like Scene.getMeshByName, without a scan per entry.
  const meshesByName = new Map<string, AbstractMesh>();
  for (const mesh of scene.meshes) {
    clips.delete(mesh); restoreVirtualMesh(mesh);
    if (entries.size > 0 && !meshesByName.has(mesh.name)) meshesByName.set(mesh.name, mesh);
  }
  for (const entry of entries.values()) {
    const name = `editorActor:${entry.actorId}${entry.componentId ? `|${entry.componentId}` : ""}`;
    const mesh = meshesByName.get(name);
    if (mesh) { clips.set(mesh, entry.clip); setVirtualRealized(mesh, entry.realized !== false); }
  }
  setSceneClipOwner(scene, editorClipOwner, [...entries.values()].some((entry) => entry.clip !== null));
}

/** A layer's layout on the Scene that draws it. */
interface LayoutBinding {
  scene: Scene;
  beforeRender: Observer<Scene> | null;
  onDispose: Observer<Scene> | null;
  addedMesh: Observer<AbstractMesh> | null;
  removedMesh: Observer<AbstractMesh> | null;
  /** The Scene's meshes changed since they were last looked up: every entry finds its mesh again. */
  dirty: boolean;
  meshCount: number;
  /** The first mesh of each name, as last looked up. */
  meshesByName: Map<string, AbstractMesh>;
  /** Whether the layer clips anything (`setSceneClipOwner`). */
  clips: boolean;
}

const meshOf = (binding: LayoutBinding, entry: LayoutEntry): AbstractMesh | undefined =>
  binding.meshesByName.get(`actor-${entry.slotId}${entry.componentId ? `|${entry.componentId}` : ""}`);

/** Layout order: entries are kept in the order they first came, which is another once a tree gains an element. */
const compareScrollOrder = ({ scrollOrder: a }: LayoutEntry, { scrollOrder: b }: LayoutEntry): number => a && b ? a[0] - b[0] || a[1] - b[1] : 0;

/** Whether a layer draws `mesh` over `other`: nearer (a higher Z-Order), or later at one depth. */
const drawsOver = (mesh: AbstractMesh, other: AbstractMesh): boolean => {
  const depth = (at: AbstractMesh) => quantizeOverlayDepth(at.getAbsolutePosition().z);
  return depth(mesh) < depth(other) || depth(mesh) === depth(other) && overlaySortKey(mesh) > overlaySortKey(other);
};

/**
 * Retains layout independently from asynchronous visual replacement: each layer's entries by `overlayLayoutKey`, which
 * a command replaces one by one, so an element that moves costs its own entries and not the layer's.
 */
export class OverlayLayoutRenderer {
  private readonly layers = new Map<string, Map<string, LayoutEntry>>();
  /** Per layer, the mesh each entry was last applied to. */
  private readonly layerMeshes = new Map<string, Map<string, AbstractMesh>>();
  /**
   * The entry each mesh was last applied for. A render slot can pass to a new actor before the entry of the one that
   * had it goes: letting go of that one then leaves the mesh to its new holder.
   */
  private readonly holders = new WeakMap<AbstractMesh, string>();
  private readonly bindings = new Map<string, LayoutBinding>();
  private readonly sceneForLayer: (id: string) => Scene | undefined;
  constructor(sceneForLayer: (id: string) => Scene | undefined) { this.sceneForLayer = sceneForLayer; }
  apply({ layerId, entries, removed = [] }: LayoutCommand): void {
    let kept = this.layers.get(layerId);
    if (!kept) this.layers.set(layerId, kept = new Map());
    /** Whether a mesh gained, lost or changed a clip. */
    let clipsChanged = false;
    for (const key of removed) {
      if (kept.get(key)?.clip) clipsChanged = true;
      kept.delete(key);
    }
    for (const entry of entries) {
      const key = overlayLayoutKey(entry.actorId, entry.componentId), before = kept.get(key);
      if (!before || before.slotId !== entry.slotId || !sameOverlayClip(before.clip, entry.clip)) clipsChanged = true;
      // The latest on a slot comes last, and so holds its mesh wherever two entries still name it (`sync`).
      if (before && before.slotId !== entry.slotId) kept.delete(key);
      kept.set(key, entry);
    }
    const scene = this.sceneForLayer(layerId);
    let binding = this.bindings.get(layerId);
    if (binding && (binding.scene !== scene || kept.size === 0)) {
      this.releaseBinding(layerId);
      binding = undefined;
    }
    if (!scene || kept.size === 0) return;
    if (!binding) {
      clipsChanged = true;
      binding = { scene, beforeRender: null, onDispose: null, addedMesh: null, removedMesh: null, dirty: true, meshCount: -1, meshesByName: new Map(), clips: false };
      this.bindings.set(layerId, binding);
      const current = binding;
      binding.addedMesh = scene.onNewMeshAddedObservable.add(() => { current.dirty = true; });
      binding.removedMesh = scene.onMeshRemovedObservable.add(() => { current.dirty = true; });
      binding.beforeRender = scene.onBeforeRenderObservable.add(() => {
        // Babylon defers mesh-added notifications; the count also catches a
        // visual created immediately before this scene's first draw.
        if (current.dirty || current.meshCount !== scene.meshes.length) this.sync(layerId, current);
      });
      binding.onDispose = scene.onDisposeObservable.addOnce(() => this.remove(layerId));
    }
    if (binding.dirty || binding.meshCount !== scene.meshes.length) this.sync(layerId, binding);
    else {
      const meshes = this.layerMeshes.get(layerId)!;
      for (const key of removed) this.release(meshes, key);
      // Meshes that changed hands are let go before any is taken: two actors may have swapped slots.
      for (const entry of entries) {
        const key = overlayLayoutKey(entry.actorId, entry.componentId);
        if (meshes.has(key) && meshes.get(key) !== meshOf(binding, entry)) this.release(meshes, key);
      }
      for (const entry of entries) this.place(binding, meshes, overlayLayoutKey(entry.actorId, entry.componentId), entry);
      if (clipsChanged) sceneClips.get(scene)?.refresh();
    }
    if (!clipsChanged) return;
    let clipping = false;
    for (const entry of kept.values()) if (entry.clip !== null) { clipping = true; break; }
    if (clipping === binding.clips) return;
    binding.clips = clipping;
    setSceneClipOwner(scene, binding, clipping);
  }
  /** Finds every entry's mesh again and applies it: the Scene's meshes changed. */
  private sync(layerId: string, binding: LayoutBinding): void {
    const { scene, meshesByName } = binding, entries = this.layers.get(layerId);
    if (!entries) return;
    binding.dirty = false;
    binding.meshCount = scene.meshes.length;
    meshesByName.clear();
    for (const mesh of scene.meshes) if (!meshesByName.has(mesh.name)) meshesByName.set(mesh.name, mesh);
    const before = this.layerMeshes.get(layerId);
    if (before) for (const key of [...before.keys()]) this.release(before, key);
    const meshes = before ?? new Map<string, AbstractMesh>();
    this.layerMeshes.set(layerId, meshes);
    for (const [key, entry] of entries) this.place(binding, meshes, key, entry);
    sceneClips.get(scene)?.refresh();
  }
  /** Takes an entry's clip and virtual state off the mesh it was applied to, unless another has taken that over. */
  private release(meshes: Map<string, AbstractMesh>, key: string): void {
    const mesh = meshes.get(key);
    if (!mesh) return;
    meshes.delete(key);
    if (this.holders.get(mesh) !== key) return;
    this.holders.delete(mesh);
    clips.delete(mesh);
    restoreVirtualMesh(mesh);
  }
  private place(binding: LayoutBinding, meshes: Map<string, AbstractMesh>, key: string, entry: LayoutEntry): void {
    const mesh = meshOf(binding, entry);
    if (!mesh) return;
    clips.set(mesh, entry.clip);
    setVirtualRealized(mesh, entry.realized !== false);
    meshes.set(key, mesh);
    this.holders.set(mesh, key);
    if (!entry.componentId || !entry.transform) return;
    if (mesh.position.equalsToFloats(...entry.transform.position) &&
      mesh.rotationQuaternion?.equalsToFloats(...entry.transform.rotation) &&
      mesh.scaling.equalsToFloats(...entry.transform.scale)) return;
    mesh.unfreezeWorldMatrix();
    mesh.position.copyFromFloats(...entry.transform.position);
    mesh.rotationQuaternion ??= Quaternion.Identity();
    mesh.rotationQuaternion.copyFromFloats(...entry.transform.rotation);
    mesh.scaling.copyFromFloats(...entry.transform.scale);
  }
  /**
   * The scrolling box at a layer point that takes a scroll best (`fit`, the higher the better), the innermost of equals,
   * then the first in layout order. `blocker`: the mesh that keeps a pointer there from what is behind it, which only a
   * box that holds it or draws over it gets past.
   */
  scrollAt(layerId: string, x: number, y: number, fit: (scroll: OverlayScroll) => number = () => 0, blocker?: AbstractMesh): OverlayLayoutEntry | undefined {
    const entries = this.layers.get(layerId), meshes = this.layerMeshes.get(layerId);
    if (!entries) return undefined;
    let holders: readonly string[] | undefined;
    for (let node: AbstractMesh["parent"] = blocker ?? null; node && !holders; node = node.parent) holders = entries.get(this.holders.get(node as AbstractMesh) ?? "")?.scrollAncestors;
    const reached = (e: LayoutEntry) => {
      const key = overlayLayoutKey(e.actorId, e.componentId), mesh = meshes?.get(key);
      return !blocker || !mesh || holders?.includes(key) === true || drawsOver(mesh, blocker);
    };
    return [...entries.values()].filter(e => e.interactive !== false && e.hitTestable !== false && e.scroll && overlayRectContains(e.rect, x, y) && (!e.clip || overlayRectContains(e.clip, x, y)) && reached(e))
      .sort((a, b) => fit(b.scroll!) - fit(a.scroll!) || b.scrollAncestors.length - a.scrollAncestors.length || compareScrollOrder(a, b))[0];
  }
  /** Whether a scrolling box still takes the player's input: not once it, or what holds it, is turned off, hidden or gone. */
  scrolls(layerId: string, actorId: string, componentId?: string): boolean {
    const entry = this.layers.get(layerId)?.get(overlayLayoutKey(actorId, componentId));
    return !!entry?.scroll && entry.interactive !== false;
  }
  remove(layerId: string): void {
    this.layers.delete(layerId);
    this.releaseBinding(layerId);
  }
  private releaseBinding(layerId: string): void {
    const meshes = this.layerMeshes.get(layerId);
    if (meshes) for (const key of [...meshes.keys()]) this.release(meshes, key);
    this.layerMeshes.delete(layerId);
    const binding = this.bindings.get(layerId);
    if (!binding) return;
    this.bindings.delete(layerId);
    binding.scene.onBeforeRenderObservable.remove(binding.beforeRender);
    binding.scene.onDisposeObservable.remove(binding.onDispose);
    binding.scene.onNewMeshAddedObservable.remove(binding.addedMesh);
    binding.scene.onMeshRemovedObservable.remove(binding.removedMesh);
    setSceneClipOwner(binding.scene, binding, false);
  }
  dispose(): void {
    for (const layerId of this.layers.keys()) this.remove(layerId);
  }
}
