import { Constants } from "@babylonjs/core/Engines/constants";
import type { Effect } from "@babylonjs/core/Materials/effect";
import type { Material } from "@babylonjs/core/Materials/material";
import { RawTexture3D } from "@babylonjs/core/Materials/Textures/rawTexture3D";
import { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { Node } from "@babylonjs/core/node";
import type { Scene } from "@babylonjs/core/scene";
import { ShaderStore } from "@babylonjs/core/Engines/shaderStore";
import type { MaterialParameterValue } from "@haptic/bridge";
import type { MaterialBuildPlan } from "@haptic/shader-graph";
import { onContextRestored } from "./context-restore";
import { EMISSIVE_LIGHT_INCLUDE } from "./emissive-light-define";
import type { EmissiveLight } from "./emissive-light-volume";
import { isInstancePoolSource } from "./instance-pool";
import { openRenderChangeReader, RenderChange, type RenderChangeReader } from "./render-change-journal";
import { sceneRenderingSettings, setSceneEmissiveLight } from "./render-settings";
import { isSpriteQuad } from "./sprite-quad";
import { isTilemapChunkMesh } from "./tilemap-mesh";

/*
 * Emit Light (Surface Materials): which Scenes draw the light of their glowing Materials, and when. The volume itself,
 * its shader and what follows the meshes are in `emissive-light-volume.ts`, loaded when a Scene first needs them, so a
 * game without the option carries this file alone: no shader code, no texture unit and nothing a frame.
 */

/** A Material with Emit Light on: its plan, and its parameters as they stand. */
export interface EmissiveSourceMaterial {
  readonly plan: MaterialBuildPlan;
  readonly read: (name: string) => MaterialParameterValue | null;
}

/** What the volume's file needs of this one, which it must not import. */
export interface EmissiveLightHost {
  readonly scene: Scene;
  readonly texture: RawTexture3D;
  readonly kinds: typeof RenderChange;
  /** Whether the quality level draws the light. */
  active(): boolean;
  openReader(): RenderChangeReader;
  isMesh(node: Node): node is AbstractMesh;
  sourceOf(material: Material): EmissiveSourceMaterial | undefined;
  /** Whether `mesh` is one object that shows now. */
  draws(mesh: AbstractMesh): boolean;
}

const sources = new WeakMap<Material, EmissiveSourceMaterial>();
type SceneState = { mode: "follow" | "load"; materials: number; light: EmissiveLight | null; texture: RawTexture3D | null; wanted: boolean; loading: Promise<void> | null };
const scenes = new WeakMap<Scene, SceneState>();

/**
 * Lets `scene` draw the light of glowing Materials: `follow`, from the first one that loads, as the editor's view does;
 * `load`, as `prepareEmissiveLight` decides with each Scene load, so that no Material a script brings builds every lit
 * shader again in the middle of a game. Any other Scene (a preview, a Scene Layer) never does.
 */
export function allowEmissiveLight(scene: Scene, mode: "follow" | "load"): void {
  scenes.set(scene, { mode, materials: 0, light: null, texture: null, wanted: false, loading: null });
  scene.onDisposeObservable.addOnce(() => {
    const state = scenes.get(scene);
    state?.light?.dispose();
    state?.texture?.dispose();
    scenes.delete(scene);
  });
}

/** Declares that `material` gives off light, as its plan says, for as long as it lives. */
export function noteEmissiveLightMaterial(material: Material, plan: MaterialBuildPlan, read: EmissiveSourceMaterial["read"]): void {
  sources.set(material, { plan, read });
  const scene = material.getScene(), state = scenes.get(scene);
  if (!state) return;
  state.materials++;
  material.onDisposeObservable.addOnce(() => { sources.delete(material); state.materials--; });
  if (state.mode === "follow") void prepareEmissiveLight(scene, true);
}

/** After a write to its parameters, `material` gives off what they say now. */
export function refreshEmissiveLight(material: Material): void {
  if (sources.has(material)) scenes.get(material.getScene())?.light?.materialChanged(material);
}

/** Whether `scene` is set to draw the light: false for a Material that came too late for it. */
export function emissiveLightPrepared(scene: Scene): boolean {
  return scenes.get(scene)?.wanted === true;
}

/**
 * Has `scene` draw the light from now on when `wanted` (one of its Materials gives some off), and resolves once its lit
 * programs can compile with it. A Scene that has begun goes on: its programs hold it. The next frame then builds the
 * volume whole.
 */
export async function prepareEmissiveLight(scene: Scene, wanted: boolean): Promise<void> {
  const state = scenes.get(scene);
  if (!state || (!wanted && !state.wanted && state.materials === 0)) return;
  state.wanted = true;
  await followEmissiveLightQuality(scene);
  // Loaded just now or held from the Scene before: a loading screen covers what it builds until `settleEmissiveLight`.
  state.light?.restart();
}

/** After a change of the quality level: one that draws the light loads what it needs, for a Scene prepared on one that does not. */
export async function followEmissiveLightQuality(scene: Scene): Promise<void> {
  const state = scenes.get(scene);
  if (state?.wanted && sceneRenderingSettings(scene).emissiveLight) await (state.loading ??= load(scene, state));
}

/** `scene` shows its first frame: lights that change from now on take their share of each frame. */
export function settleEmissiveLight(scene: Scene): void {
  scenes.get(scene)?.light?.settle();
}

async function load(scene: Scene, state: SceneState): Promise<void> {
  const { EMISSIVE_CELLS: [width, height], EMISSIVE_LIGHT_GLSL, EMISSIVE_TEXTURE_DEPTH: depth, createEmissiveLight } = await import("./emissive-light-volume");
  if (scene.isDisposed) return;
  ShaderStore.IncludesShadersStore[EMISSIVE_LIGHT_INCLUDE] = EMISSIVE_LIGHT_GLSL;
  const texture = state.texture = new RawTexture3D(null, width, height, depth, Constants.TEXTUREFORMAT_RGBA, scene, false, false,
    Constants.TEXTURE_BILINEAR_SAMPLINGMODE, Constants.TEXTURETYPE_HALF_FLOAT);
  texture.name = "Emissive Light";
  texture.wrapU = texture.wrapV = Constants.TEXTURE_WRAP_ADDRESSMODE;
  texture.wrapR = Constants.TEXTURE_CLAMP_ADDRESSMODE;
  state.light = createEmissiveLight({
    scene, texture, kinds: RenderChange,
    // `Ready` too: the one kind noted for an object the instance pool moves to another Material's source.
    openReader: () => openRenderChangeReader(scene, RenderChange.Transform | RenderChange.Visibility | RenderChange.Enabled | RenderChange.Material |
      RenderChange.Geometry | RenderChange.Ready),
    active: () => sceneRenderingSettings(scene).emissiveLight,
    isMesh: (node): node is AbstractMesh => node instanceof AbstractMesh,
    sourceOf: (material) => sources.get(material),
    draws: (mesh) => mesh.isEnabled() && mesh.isVisible && mesh.visibility > 0 && !mesh.hasThinInstances && !isInstancePoolSource(mesh) &&
      !isSpriteQuad(mesh) && !isTilemapChunkMesh(mesh) && !(mesh as unknown as { _masterMesh?: unknown })._masterMesh && mesh.getTotalVertices() > 0,
  });
  // A restored context holds an empty texture.
  onContextRestored(scene, () => state.light?.rebuild());
  // The editor's view has no loading screen to end: the first build is all it does at once.
  if (state.mode === "follow") scene.onAfterRenderObservable.add(() => state.light?.settle());
  setSceneEmissiveLight(scene);
}

/** Binds the volume for a draw with `effect`, a program with `EMISSIVE_LIGHT_DEFINE`. */
export function bindEmissiveLight(scene: Scene, effect: Effect): void {
  scenes.get(scene)?.light?.bind(effect);
}

/** Goes up with every change of what the volume lights: a reflection that holds an older one shows older light. 0 while `scene` draws none. */
export function emissiveLightRevision(scene: Scene): number {
  return scenes.get(scene)?.light?.revision ?? 0;
}

/** What the volume did so far, for the render diagnostics; null while `scene` draws none. */
export function emissiveLightStats(scene: Scene): { lights: number; waiting: number; work: number } | null {
  const light = scenes.get(scene)?.light;
  return light ? light.stats() : null;
}
