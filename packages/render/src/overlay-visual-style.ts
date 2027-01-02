import type { MaterialDefines } from "@babylonjs/core/Materials/materialDefines";
import { MaterialPluginBase } from "@babylonjs/core/Materials/materialPluginBase";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import type { UniformBuffer } from "@babylonjs/core/Materials/uniformBuffer";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { Node } from "@babylonjs/core/node";
import type { SubMesh } from "@babylonjs/core/Meshes/subMesh";
import type { Scene } from "@babylonjs/core/scene";
import { readOverlayVisualStyle, type OverlayVisualStyle } from "@haptic/core";
import { drawsInOverlayPaintOrder } from "./overlay-paint-order";
import { noteRenderChange, RenderChange } from "./render-change-journal";
import { markSceneReadinessDirty } from "./scene-readiness-signal";
import { ObjectTable } from "./object-table";

type VisualStyleBinding = {
  /** What it draws with: its component's own style, its opacity times `inherited`. */
  style: OverlayVisualStyle;
  /** Its component's own Opacity and Tint (`applyOverlayVisualStyle`). */
  own: OverlayVisualStyle;
  /** Its ancestors' Opacity (`setOverlayInheritedOpacity`): 1 until its key is given one. */
  inherited: number;
  /** Its root's own and ancestors' names, nearest first, as they were when it was bound: where it looks up `inherited`. */
  names: string[] | null;
  meshes: AbstractMesh[];
  /** Meshes of a component binding that also carry a letter tint; null on a letter tint's own binding. */
  tinted: LetterTint[] | null;
};
/**
 * One mesh's RGB multiplier over its component's style (a Rich Text letter's Tint). While it is not white the mesh
 * draws through `binding`, its own, whose style is the component's times this tint, worked out only when either
 * changes; at white the mesh draws through the component's binding again, so an untinted mesh's draw reads exactly
 * what it did without one.
 */
type LetterTint = {
  mesh: AbstractMesh;
  r: number; g: number; b: number;
  /** The component binding whose style this composes with; null until the component's style is first applied. */
  source: VisualStyleBinding | null;
  binding: VisualStyleBinding;
};
const bindings = new ObjectTable<AbstractMesh, VisualStyleBinding>();
const roots = new ObjectTable<AbstractMesh, VisualStyleBinding>();
const letterTints = new WeakMap<AbstractMesh, LetterTint>();
const materials = new WeakSet<StandardMaterial>();
const white: OverlayVisualStyle = { opacity: 1, tint: [1, 1, 1, 1] };

/**
 * Inherited Opacity by mesh name, per Scene: the multiplier a 2D element's ancestors give it (`overlayInheritedOpacity`
 * in core), keyed by its component visual's name (and, for an actor drawn by its root, the root's). A binding takes the
 * value of its root's nearest named ancestor (or its own name) that has one, so a UI control's labels and menu rows
 * follow their control, and a rebuilt visual finds its value by name. Bindings are indexed under every name of their
 * ancestry, so a write reaches only the bindings beneath that name.
 */
type InheritedOpacityStore = { values: Map<string, number>; bindings: Map<string, Set<VisualStyleBinding>> };
const inheritedStores = new WeakMap<Scene, InheritedOpacityStore>();

function inheritedStore(scene: Scene): InheritedOpacityStore {
  let store = inheritedStores.get(scene);
  if (!store) inheritedStores.set(scene, store = { values: new Map(), bindings: new Map() });
  return store;
}

function nearestInherited(store: InheritedOpacityStore, names: readonly string[]): number {
  for (const name of names) {
    const value = store.values.get(name);
    if (value !== undefined) return value;
  }
  return 1;
}

function composeStyle(binding: VisualStyleBinding): void {
  const own = binding.own;
  binding.style = binding.inherited === 1 ? own : { opacity: own.opacity * binding.inherited, tint: own.tint };
}

/**
 * `meshes` now draw on the other side of full opacity: marks the readiness of those that blend differently for it. One
 * that draws in its Scene's 2D paint order blends at any opacity with the unlit Material and with a Scene Layer
 * Material, so neither its program nor its list changes (what its draw does with alpha is bound at each draw, `Style`);
 * a Standard Material blends by the style itself (`OverlayVisualStylePlugin`).
 */
function markBlendChange(scene: Scene, meshes: readonly AbstractMesh[]): void {
  const changed = meshes.filter((mesh) => !drawsInOverlayPaintOrder(mesh) || mesh.material instanceof StandardMaterial);
  if (changed.length > 0) markSceneReadinessDirty(scene, "layerStyle", changed);
}

/** Draws `binding` with its current own style and inherited multiplier, telling the journal and readiness of the change. */
function restyle(binding: VisualStyleBinding, root: AbstractMesh, before: number): void {
  composeStyle(binding);
  const { tinted, meshes } = binding;
  if (tinted) for (let index = 0; index < tinted.length; index += 1) composeLetterTint(tinted[index]!);
  // Each of its meshes draws the new style: the render change journal hears of each, as a style change.
  for (let index = 0; index < meshes.length; index += 1) noteRenderChange(meshes[index]!, RenderChange.Style);
  // Only this component's own meshes can blend differently now.
  if ((before < 1) !== (binding.style.opacity * binding.style.tint[3] < 1)) markBlendChange(root.getScene(), meshes);
}

/**
 * Sets (or, with undefined, removes) the inherited Opacity of the visual named `name` in `scene`: every style binding
 * at or beneath it whose nearest valued name it is draws with its own Opacity times `value` from now on.
 */
export function setOverlayInheritedOpacity(scene: Scene, name: string, value: number | undefined): void {
  const store = inheritedStore(scene);
  if (store.values.get(name) === value) return;
  if (value === undefined) store.values.delete(name);
  else store.values.set(name, value);
  refreshInherited(store, name);
}

/** Replaces every inherited Opacity in `scene` with `values`; only bindings whose multiplier changes are touched. */
export function replaceOverlayInheritedOpacity(scene: Scene, values: ReadonlyMap<string, number>): void {
  const store = inheritedStore(scene);
  const changed: string[] = [];
  for (const name of store.values.keys()) if (!values.has(name)) changed.push(name);
  for (const name of changed) store.values.delete(name);
  for (const [name, value] of values) {
    if (store.values.get(name) === value) continue;
    store.values.set(name, value);
    changed.push(name);
  }
  for (const name of changed) refreshInherited(store, name);
}

/** Removes every inherited Opacity in `scene` whose name starts with `prefix` (a despawned slot's). */
export function deleteOverlayInheritedOpacityPrefix(scene: Scene, prefix: string): void {
  const store = inheritedStores.get(scene);
  if (!store) return;
  const removed = [...store.values.keys()].filter((name) => name.startsWith(prefix));
  for (const name of removed) store.values.delete(name);
  for (const name of removed) refreshInherited(store, name);
}

function refreshInherited(store: InheritedOpacityStore, name: string): void {
  for (const binding of store.bindings.get(name) ?? []) {
    const inherited = nearestInherited(store, binding.names!);
    if (inherited === binding.inherited) continue;
    const before = binding.style.opacity * binding.style.tint[3];
    binding.inherited = inherited;
    restyle(binding, binding.meshes[0]!, before);
  }
}

function ancestryNames(root: AbstractMesh): string[] {
  const names: string[] = [];
  for (let node: Node | null = root; node; node = node.parent) if (node.name) names.push(node.name);
  return names;
}

/** Constant-time binding lookup; glyph reveal remains a separate visibility multiplier. */
export function overlayVisualStyle(mesh: AbstractMesh | undefined): OverlayVisualStyle {
  return mesh ? bindings.get(mesh)?.style ?? white : white;
}

/**
 * `target` draws with `source`'s style (its opacity and tint, live), or white without one: a draw batch binds what its
 * members bind (`draw-batching.ts`).
 */
export function shareOverlayVisualStyle(target: AbstractMesh, source: AbstractMesh): void {
  const binding = bindings.get(source);
  if (binding) bindings.set(target, binding);
  else bindings.delete(target);
}

/** Bind only this component's native children, before other components are parented beneath it. */
export function applyOverlayVisualStyle(root: AbstractMesh, value: unknown): void {
  const binding = roots.get(root) ?? bindStyle(root);
  const before = binding.style.opacity * binding.style.tint[3], held = binding.own;
  // Asked on every tick of a fade and every redraw of a control: the same values keep the style object they have, and make none.
  readOverlayVisualStyle(value, asked);
  const { opacity, tint } = asked;
  if (opacity === held.opacity && tint[0] === held.tint[0] && tint[1] === held.tint[1] && tint[2] === held.tint[2] && tint[3] === held.tint[3]) return;
  binding.own = { opacity, tint: [tint[0], tint[1], tint[2], tint[3]] };
  restyle(binding, root, before);
}

/** What `applyOverlayVisualStyle` was asked for last: read and compared at once. */
const asked: OverlayVisualStyle = { opacity: 1, tint: [1, 1, 1, 1] };

/** Binds `root` and what hangs on it to a style of their own, white until one is applied. */
function bindStyle(root: AbstractMesh): VisualStyleBinding {
  const scene = root.getScene();
  const store = inheritedStore(scene);
  const names = ancestryNames(root);
  const binding: VisualStyleBinding = { style: white, own: white, inherited: nearestInherited(store, names), names, meshes: [root, ...root.getChildMeshes()], tinted: null };
  composeStyle(binding);
  for (const name of names) {
    const set = store.bindings.get(name);
    if (set) set.add(binding);
    else store.bindings.set(name, new Set([binding]));
  }
  roots.set(root, binding);
  for (const mesh of binding.meshes) {
    bindings.set(mesh, binding);
    // A letter tint set before its component's style composes with it from now on.
    const tint = letterTints.get(mesh);
    if (tint) attachLetterTint(tint, binding);
    enableOverlayVisualMaterial(mesh);
    noteRenderChange(mesh);
  }
  root.onDisposeObservable.addOnce(() => {
    roots.delete(root);
    for (const mesh of binding.meshes) bindings.delete(mesh);
    const store = inheritedStores.get(scene);
    for (const name of names) {
      const set = store?.bindings.get(name);
      set?.delete(binding);
      if (set?.size === 0) store!.bindings.delete(name);
    }
  });
  // A new binding drawn faded by its ancestors blends from the start.
  if (binding.inherited < 1) markBlendChange(scene, binding.meshes);
  return binding;
}

/**
 * Multiplies `mesh`'s colour by `r`, `g` and `b` on top of its component's style (a Rich Text letter's Tint); white
 * (1, 1, 1) removes it. Call it only when the value changes; it composes with styles applied before or after.
 */
export function setOverlayLetterTint(mesh: AbstractMesh, r: number, g: number, b: number): void {
  let tint = letterTints.get(mesh);
  if (!tint) {
    if (r === 1 && g === 1 && b === 1) return;
    const own: LetterTint = { mesh, r: 1, g: 1, b: 1, source: null, binding: { style: white, own: white, inherited: 1, names: null, meshes: [mesh], tinted: null } };
    tint = own;
    letterTints.set(mesh, own);
    const source = bindings.get(mesh);
    if (source) attachLetterTint(own, source);
    mesh.onDisposeObservable.addOnce(() => {
      letterTints.delete(mesh);
      const list = own.source?.tinted;
      const at = list ? list.indexOf(own) : -1;
      if (at >= 0) list!.splice(at, 1);
      if (bindings.get(mesh) === own.binding) bindings.delete(mesh);
    });
  }
  if (tint.r === r && tint.g === g && tint.b === b) return;
  tint.r = r;
  tint.g = g;
  tint.b = b;
  composeLetterTint(tint);
  noteRenderChange(mesh, RenderChange.Style);
}

function attachLetterTint(tint: LetterTint, source: VisualStyleBinding): void {
  tint.source = source;
  (source.tinted ??= []).push(tint);
  composeLetterTint(tint);
}

/**
 * The letter's own binding takes its component's style times its tint, and the mesh draws through it, or through the
 * component's binding at white. The own binding stays current even then: a draw batch may still share it.
 */
function composeLetterTint(tint: LetterTint): void {
  const base = tint.source?.style ?? white;
  const isWhite = tint.r === 1 && tint.g === 1 && tint.b === 1;
  tint.binding.style = isWhite ? base : {
    opacity: base.opacity,
    tint: [base.tint[0] * tint.r, base.tint[1] * tint.g, base.tint[2] * tint.b, base.tint[3]],
  };
  const drawn = isWhite ? tint.source : tint.binding;
  if (drawn) bindings.set(tint.mesh, drawn);
  else bindings.delete(tint.mesh);
}

/** Also called when a texture finishes replacing its owned construction material. */
export function enableOverlayVisualMaterial(mesh: AbstractMesh): void {
  const material = mesh.material;
  if (!bindings.has(mesh) || !(material instanceof StandardMaterial) || materials.has(material)) return;
  materials.add(material);
  new OverlayVisualStylePlugin(material);
}

/** Shared Standard materials bind component multipliers per draw, without editing their color or alpha. */
class OverlayVisualStylePlugin extends MaterialPluginBase {
  constructor(material: StandardMaterial) {
    super(material, "HapticOverlayVisualStyle", 220, { HAPTIC_OVERLAY_STYLE: false }, true, false);
    this.registerForExtraEvents = true;
    this._enable(true);
    const needAlphaBlending = material.needAlphaBlendingForMesh.bind(material);
    material.needAlphaBlendingForMesh = (mesh) => {
      const style = overlayVisualStyle(mesh);
      return style.opacity * style.tint[3] < 1 || needAlphaBlending(mesh);
    };
  }
  override isCompatible(): boolean { return true; }
  override prepareDefines(defines: MaterialDefines, _scene: Scene, mesh: AbstractMesh): void {
    defines.HAPTIC_OVERLAY_STYLE = bindings.has(mesh);
  }
  override hardBindForSubMesh(buffer: UniformBuffer, _scene: Scene, _engine: unknown, subMesh: SubMesh): void {
    const { opacity, tint } = overlayVisualStyle(subMesh.getMesh());
    buffer.updateFloat4("hapticOverlayTint", tint[0], tint[1], tint[2], tint[3] * opacity);
  }
  override getUniforms() {
    return {
      ubo: [{ name: "hapticOverlayTint", size: 4, type: "vec4" }],
      fragment: this._material.getScene().getEngine().supportsUniformBuffers ? undefined : "uniform vec4 hapticOverlayTint;",
    };
  }
  override getCustomCode(type: string) {
    if (type !== "fragment") return null;
    return { CUSTOM_FRAGMENT_BEFORE_FRAGCOLOR: "\n#ifdef HAPTIC_OVERLAY_STYLE\ncolor *= hapticOverlayTint;\n#ifdef PREMULTIPLYALPHA\ncolor.rgb *= hapticOverlayTint.a;\n#endif\n#endif\n" };
  }
}
