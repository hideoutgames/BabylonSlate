import { playSlotOrder } from "./play-slot-order";
import type { Camera } from "@babylonjs/core/Cameras/camera";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { Scene } from "@babylonjs/core/scene";
import {
  parseSkyboxProperties,
  parseOverlayPanelProperties,
  parseText2DProperties,
  parseText3DProperties,
  parseOverlayVisualStyle,
  parseSpringArmProperties,
  type OverlayVisualStyle,
  type SpriteLook,
} from "@haptic/core";
import {
  ownedVisualTexturePreparation,
  meshAssetFingerprint,
  meshAssetInstallRevision,
  type MeshAssetContext,
} from "./mesh-assets";
import {
  beginSlotModelAnimLoad,
  createModelActorRoot,
  isEditorModelPlaceholder,
  isSlotModelInstalled,
  invalidateSlotAnimLoad,
  publishModelHierarchyAnimations,
} from "./glb-anim";
import {
  applyAuthoredCameraProperties,
  applyAuthoredLightProperties,
} from "./scene-illumination";
import { joystick2DMesh } from "./joystick2d-mesh";
import { uiControl2DMesh } from "./ui-controls2d-mesh";
import { BitmapAllocationLimitError } from "./text2d-bitmap";
import { text2DBitmapBytes, text2DRedraw, type Text2DRedraw } from "./text2d-mesh";
import { setSpringArmProperties, SPRING_ARM_MESH_KIND, springArmRigsOf } from "./spring-arm";
import { sceneShadowController } from "./shadow-controller";
import {
  partsNeedOrigin,
  type AssignMeshCommand,
  type AssignMeshPart,
  type DeferredModelLoad,
  type PlayVisualTargets,
  type SnapshotSceneBinding,
} from "./snapshot-binding";
import {
  appliedPlayVisibilityOf,
  hideComponentParts,
  reapplyPlayVisualVisibility,
  rememberComponentPartVisibility,
  setPlayVisualVisibility,
} from "./snapshot-visibility";
import {
  applyLoadedModelMaterials,
  applyMaterialToActorMeshes,
  hasRetainedMaterialOwners,
  materialPreparationRestarts,
  releaseRetainedMaterialOwners,
  retainWorkingMaterialOwners,
  retireRemovedComponentMaterials,
} from "./snapshot-materials";
import {
  actorIlluminationOf,
  applyPlayLightProperties,
  applyPlayShadows,
  hasActorIllumination,
  refreshPlayActiveCamera,
  updateComponentIllumination,
} from "./snapshot-illumination";
import {
  applyComponentTransformsCommand,
  cancelPendingVisualReplacement,
  componentAssignmentsOf,
  hasPendingVisualReplacement,
  hiddenComponentIds,
  pendingVisualReplacement,
  pendingVisualReplacementsOf,
  playVisualComponentsOf,
  recordVisualAssignment,
  visualAssignmentOf,
} from "./snapshot-component-commands";
import {
  applyPlayVisualSorting,
  createPlayVisual,
} from "./snapshot-visual-factory";

const rejectedTextAssignments = new WeakMap<SnapshotSceneBinding, Map<number, string>>();
const rejectedPreparedAssignments = new WeakMap<SnapshotSceneBinding, Map<number, string>>();

export function forgetRejectedAssignments(binding: SnapshotSceneBinding, slotId: number): void {
  rejectedTextAssignments.get(binding)?.delete(slotId);
  rejectedPreparedAssignments.get(binding)?.delete(slotId);
}

export function disposeRejectedAssignments(binding: SnapshotSceneBinding): void {
  rejectedPreparedAssignments.delete(binding);
  rejectedTextAssignments.delete(binding);
}

/**
 * What each assignment built: the install revision of the assets it read (`meshAssetInstallRevision`, which holds no
 * asset map), the visual it built or is preparing, held weakly (an assignment the slot keeps must not keep a visual
 * since disposed), and whether building it failed (its staged construction threw, or its model load failed).
 */
type BuiltVisual = { revision: number; visual: WeakRef<Mesh> | undefined; failed: boolean };
const builtVisuals = new WeakMap<AssignMeshCommand, BuiltVisual>();
/** Assignments whose staged visual's construction threw: nothing was built for them. */
const failedConstructions = new WeakSet<AssignMeshCommand>();

/** Hash a request and its installed assets only to compare or record a rejection. */
function rejectionKey(command: AssignMeshCommand, assets: MeshAssetContext, suffix = ""): () => string {
  let key: string | undefined;
  return () => key ??= `${JSON.stringify(command)}|${meshAssetFingerprint(assets)}${suffix}`;
}

const overlayVisualKinds = new Set(["2dtexture", "2dmaterial", "2dpanel", "2dbackgroundblur", "2dtext", "2drichtext", "2dpainter", "2djoystick", "2dcontrol"]);

/** One assignMesh request, recorded on the binding, as each strategy below reads it. */
interface AssignMeshContext {
  readonly scene: Scene;
  readonly binding: SnapshotSceneBinding;
  readonly command: AssignMeshCommand;
  readonly meshKind: string | null;
  readonly previousParts: NonNullable<AssignMeshCommand["parts"]> | undefined;
  readonly reusable: boolean;
  readonly componentHelpers: boolean | undefined;
  readonly retireRemovedMaterials: () => void;
}

/**
 * Remember (and rebuild) the Play mesh for a slot from an assignMesh command. The runtime re-sends an actor's visual
 * with every component property write, unchanged when the value was (a script writing a Text3D's text every tick), so
 * a command asking for the visual the slot already shows, or is preparing, in `scene` keeps it (`standingAssignment`): a
 * rebuild would replace a drawn mesh with one that has not drawn, which a world view hides until its variants are known
 * ready, and would restart a staged visual's preparation before it ever adopts. A command that changes only what a 2D
 * Text says redraws the text with that visual (`redrawTextInPlace`), one that only hides or shows components does
 * so in it (`showComponentsInPlace`), and one that only sorts a Sprite or Tilemap or changes a Spring Arm's properties
 * updates it (`updateDrawSettingsInPlace`). The command also carries where the actor's components are now, which the
 * visual takes as it would a `setComponentTransforms` (`moveComponentsInPlace`) before any of this is decided, so a
 * write on an actor whose components move is still the write alone.
 */
export function applyAssignMesh(
  scene: Scene,
  binding: SnapshotSceneBinding,
  command: AssignMeshCommand,
): void {
  // Taken now, not when its visual is built, which may wait for a model: the first sun and fill in order light the Scene.
  playSlotOrder(binding, command.slotId);
  const standing = standingAssignment(scene, binding, command.slotId);
  if (standing) moveComponentsInPlace(binding, standing, command);
  if (standing && sameJson(standing, command)) return;
  if (redrawTextInPlace(scene, binding, command)) return;
  if (showComponentsInPlace(scene, binding, command)) return;
  if (updateDrawSettingsInPlace(scene, binding, command)) return;
  assignVisual(scene, binding, command);
}

/**
 * Poses the components `command` has moved since the slot's assignment `current` was sent, in the visuals the slot
 * shows and prepares, and writes those poses into `current`, so that what else the command changes is compared
 * without them. A script moves a component and writes one of its actor's properties in the same tick (a Spring Arm
 * turned and a Field of View tweened, a lamp carried and dimmed): the write's command is sent first, with the new
 * poses, and the tick's `setComponentTransforms` after it. Nothing is done when the command names other components,
 * parents one to another or changes how many nonvisual parents one has, which is for a rebuild, or when either
 * assignment draws without an actor origin, which the poses alone could change.
 */
function moveComponentsInPlace(binding: SnapshotSceneBinding, current: AssignMeshCommand, command: AssignMeshCommand): void {
  const before = current.parts, after = command.parts;
  if (!before || !after || before.length !== after.length || !partsNeedOrigin(before) || !partsNeedOrigin(after)) return;
  const moved: AssignMeshPart[] = [];
  for (let index = 0; index < after.length; index++) {
    const was = before[index]!, now = after[index]!;
    if (was.componentId !== now.componentId || !sameJson(was.parentId, now.parentId) || !sameJson(was.parentIds, now.parentIds) ||
      was.parentTransforms?.length !== now.parentTransforms?.length) return;
    if (!sameJson(was.position, now.position) || !sameJson(was.rotation, now.rotation) || !sameJson(was.scale, now.scale) ||
      !sameJson(was.parentTransforms, now.parentTransforms)) moved.push(now);
  }
  if (!moved.length) return;
  const parts = new Map(before.map((part) => [part.componentId, part]));
  for (const now of moved) {
    const was = parts.get(now.componentId)!;
    was.position = now.position; was.rotation = now.rotation; was.scale = now.scale;
    if (now.parentTransforms) was.parentTransforms = now.parentTransforms;
  }
  applyComponentTransformsCommand(binding, { type: "setComponentTransforms", slotId: command.slotId, parts: moved.map((part) => ({
    componentId: part.componentId, parentId: part.parentId,
    transform: {
      position: { x: part.position[0], y: part.position[1], z: part.position[2] },
      rotation: { x: part.rotation[0], y: part.rotation[1], z: part.rotation[2], w: part.rotation[3] },
      scale: { x: part.scale[0], y: part.scale[1], z: part.scale[2] },
    },
    ...(part.parentTransforms ? { parentTransforms: part.parentTransforms } : {}),
    ...(part.parentIds ? { parentIds: part.parentIds } : {}),
  })) });
}

/** The slots and clips each install of the clip maps (`modelClipAnimationGuids`) rebuilt a visual for. */
const clipRebuilds = new WeakMap<object, Set<string>>();

/** Whether the installed sources give Model `model` the clip `clipAssetGuid`: its own, or one it binds from another file. */
function modelOffersClip(binding: SnapshotSceneBinding, model: string, clipAssetGuid: string): boolean {
  for (const animation of binding.modelClipAnimationGuids?.get(model)?.values() ?? []) if (animation === clipAssetGuid) return true;
  return binding.retargetAnimationLoads?.get(model)?.some((load) =>
    load.animationGuid === clipAssetGuid && binding.modelSources?.has(load.sourceModelGuid) === true) === true;
}

/**
 * A slot's animation names `clipAssetGuid`, which its Model lacks but the installed sources now give it: an Animation
 * loaded after the visual was built (a Play Slot Animation loads its clip on demand). Builds the slot's visual again
 * from its assignment, so its Model binds the clip, the current visual drawing until the new one adopts; once per
 * slot, clip and install. True while that rebuild runs, so the clip is not reported missing meanwhile.
 */
export function rebuildSlotForLoadedClip(binding: SnapshotSceneBinding, slotId: number, clipAssetGuid: string | undefined): boolean {
  const clipMaps = binding.modelClipAnimationGuids;
  const command = visualAssignmentOf(binding, slotId);
  const visual = binding.meshes.get(slotId);
  if (!clipAssetGuid || !clipMaps || !command || !visual || visual.isDisposed()) return false;
  const rebuilding = () => hasPendingVisualReplacement(binding, slotId) || materialPreparationRestarts(binding).has(slotId);
  let rebuilt = clipRebuilds.get(clipMaps);
  const key = `${slotId}\0${clipAssetGuid}`;
  if (rebuilt?.has(key)) return rebuilding();
  const models = [command.meshAssetGuid, ...(command.parts ?? []).map((part) => part.meshAssetGuid)];
  if (!models.some((model) => model && binding.modelSources?.has(model) && modelOffersClip(binding, model, clipAssetGuid))) return false;
  if (!rebuilt) clipRebuilds.set(clipMaps, rebuilt = new Set());
  rebuilt.add(key);
  assignVisual(visual.getScene(), binding, command);
  return rebuilding();
}

/**
 * The assignment the slot's visual in `scene` was built for, while that visual is still the one the slot shows or is
 * preparing: as later commands left that assignment (style, control state, painter, text reveal and visibility commands
 * update it and the visual in place), built with the installed assets the binding holds now, and its model load not
 * failed. None for a retired slot, a visual moved to another host Scene or rebuilt from the slot's state, a preparation
 * or model load that failed (the same assignment tries again).
 */
function standingAssignment(scene: Scene, binding: SnapshotSceneBinding, slotId: number): AssignMeshCommand | undefined {
  const current = visualAssignmentOf(binding, slotId);
  const built = current && builtVisuals.get(current);
  const visual = built?.visual?.deref();
  if (!built || !visual || built.failed || built.revision !== meshAssetInstallRevision(binding)) return undefined;
  const shown = pendingVisualReplacement(binding, slotId) ?? binding.meshes.get(slotId);
  return shown === visual && !shown.isDisposed() && shown.getScene() === scene ? current : undefined;
}

/** Builds the slot's visual for `command`, then records what it built (`builtVisuals`). */
function assignVisual(scene: Scene, binding: SnapshotSceneBinding, command: AssignMeshCommand): void {
  // A material command's restart builds the same assignment again.
  failedConstructions.delete(command);
  assignMeshVisual(scene, binding, command);
  recordBuiltVisual(binding, command);
}

/** Records the visual the slot shows or is preparing as the one `command` built. */
function recordBuiltVisual(binding: SnapshotSceneBinding, command: AssignMeshCommand): void {
  const visual = pendingVisualReplacement(binding, command.slotId) ?? binding.meshes.get(command.slotId);
  const built: BuiltVisual = {
    revision: meshAssetInstallRevision(binding), failed: failedConstructions.has(command), visual: visual && new WeakRef(visual),
  };
  builtVisuals.set(command, built);
  // Observed without turning the slot's load into a success: a readiness wait on it must still reject.
  void binding.slotAnimLoads?.get(command.slotId)?.catch(() => { built.failed = true; });
}

const textCarriers: ReadonlySet<string> = new Set(["text2d", "parts"]);
const partTextCarrier: ReadonlySet<string> = new Set(["text2d"]);
const textContent: ReadonlySet<string> = new Set(["text"]);

type Text2DPayload = AssignMeshCommand["text2d"];

function sameButTextContent(previous: Text2DPayload, next: Text2DPayload): boolean {
  if (!previous || !next) return !previous && !next;
  return sameJsonObject(previous, next, textContent);
}

/** Whether two assignments ask for the same visual but for what their 2D Text says. */
function sameButText(previous: AssignMeshCommand, next: AssignMeshCommand): boolean {
  if (!sameJsonObject(previous, next, textCarriers) || !sameButTextContent(previous.text2d, next.text2d)) return false;
  const before = previous.parts, after = next.parts;
  if (!before || !after) return !before && !after;
  return before.length === after.length && before.every((part, index) =>
    sameJsonObject(part, after[index]!, partTextCarrier) && sameButTextContent(part.text2d, after[index]!.text2d));
}

/** How an assignment's visual takes pointers (`stampOverlayPick`), which Visibility changes with what it hides. */
const pickFields = ["hitTest", "hasButton", "buttonComponentId", "buttonActorGuid", "notHitTestable", "disabledInButton", "turnedOff"] as const;
const visibilityCarriers: ReadonlySet<string> = new Set(["hidden", "parts", ...pickFields]);
const partVisibility: ReadonlySet<string> = new Set(["hidden", "pick"]);

/** Whether two assignments ask for the same visual but for which of its components are hidden and how they take pointers. */
function sameButVisibility(previous: AssignMeshCommand, next: AssignMeshCommand): boolean {
  if (!sameJsonObject(previous, next, visibilityCarriers)) return false;
  const before = previous.parts, after = next.parts;
  if (!before || !after) return !before && !after;
  return before.length === after.length && before.every((part, index) => sameJsonObject(part, after[index]!, partVisibility));
}

/**
 * A command that only hides or shows components or changes how they take pointers (Set Visibility) does so in the
 * visual the slot shows or is preparing, whose preparation goes on. False when it asks for more.
 */
function showComponentsInPlace(scene: Scene, binding: SnapshotSceneBinding, command: AssignMeshCommand): boolean {
  const { slotId } = command;
  const current = standingAssignment(scene, binding, slotId);
  if (!current || !sameButVisibility(current, command)) return false;
  // Written into the slot's own assignment: a restarted preparation builds from that object.
  const next = componentAssignmentsOf(command);
  for (const [componentId, assigned] of componentAssignmentsOf(current)) assigned.hidden = next.get(componentId)!.hidden;
  const prepared = pendingVisualReplacement(binding, slotId);
  if (writePicks(current, command)) {
    for (const root of new Set([binding.meshes.get(slotId), prepared])) if (root && !root.isDisposed()) stampOverlayPick(root, current);
  }
  const loadsInto = !prepared && materialPreparationRestarts(binding).has(slotId);
  if (prepared || loadsInto) hideWaitingComponents(binding, current);
  if (!loadsInto) applyComponentVisibility(binding, prepared ?? binding.meshes.get(slotId)!, current);
  return true;
}

/** Writes how `next` and its parts take pointers into `current`, which has the same parts; whether that changed it. */
function writePicks(current: AssignMeshCommand, next: AssignMeshCommand): boolean {
  let changed = false;
  for (const field of pickFields) if (current[field] !== next[field]) { Object.assign(current, { [field]: next[field] }); changed = true; }
  for (const [index, part] of (current.parts ?? []).entries()) {
    const pick = next.parts![index]!.pick;
    if (!sameJson(part.pick, pick)) { part.pick = pick; changed = true; }
  }
  return changed;
}

const sortingFields = ["sortingLayer", "orderInLayer"] as const;
const drawSettingCarriers: ReadonlySet<string> = new Set([...sortingFields, "parts"]);
const partDrawSettings: ReadonlySet<string> = new Set([...sortingFields, "springArm"]);
type DrawSettings = Pick<AssignMeshPart, (typeof sortingFields)[number] | "springArm">;

/** The draw settings `next` changes of `previous`; none when it gives or drops one, which the slot's assignment has no place for. */
function changedDrawSettings(previous: DrawSettings, next: DrawSettings): Array<keyof DrawSettings> | null {
  const changed = ([...sortingFields, "springArm"] as const).filter((field) => !sameJson(previous[field], next[field]));
  return changed.some((field) => previous[field] === undefined || next[field] === undefined) ? null : changed;
}

/**
 * A command that only sorts a Sprite or Tilemap (Sorting Layer, Order in Layer: a top-down game writes the order from
 * Y every tick) or changes a Spring Arm's properties (Arm Length, its lag) does so in the visual the slot shows and
 * the one it prepares, whose preparation goes on: no mesh, material or texture is built and no shadow sync runs.
 * False, with nothing changed, when it asks for more.
 */
function updateDrawSettingsInPlace(scene: Scene, binding: SnapshotSceneBinding, command: AssignMeshCommand): boolean {
  const { slotId } = command;
  const current = standingAssignment(scene, binding, slotId);
  if (!current || !sameJsonObject(current, command, drawSettingCarriers)) return false;
  const before = current.parts ?? [], after = command.parts ?? [];
  if (!current.parts !== !command.parts || before.length !== after.length ||
    !before.every((part, index) => sameJsonObject(part, after[index]!, partDrawSettings))) return false;
  // Each of the actor's own settings and of its parts', with what the command changes of it.
  const updates: Array<[DrawSettings, DrawSettings, Array<keyof DrawSettings>]> = [];
  for (const [was, now] of [[current, command] as const, ...before.map((part, index) => [part, after[index]!] as const)]) {
    const changed = changedDrawSettings(was, now);
    if (!changed) return false;
    updates.push([was, now, changed]);
  }
  // Written into the slot's own assignment: a restarted preparation builds from that object.
  for (const [was, now, changed] of updates) for (const field of changed) Object.assign(was, { [field]: now[field] });
  const sorting = binding.meshSorting.get(slotId);
  if (sorting) Object.assign(sorting, { sortingLayer: current.sortingLayer, orderInLayer: current.orderInLayer });
  const sorts = updates.some(([, , changed]) => changed.some((field) => field !== "springArm"));
  const arms = new Map<string, AssignMeshPart["springArm"]>(before.flatMap((part, index) => updates[index + 1]![2].includes("springArm") ? [[`${slotId}|${part.componentId}`, part.springArm] as const] : []));
  for (const root of new Set([binding.meshes.get(slotId), pendingVisualReplacement(binding, slotId)])) {
    if (!root || root.isDisposed()) continue;
    if (sorts) applyPlayVisualSorting(root, slotId, binding);
    for (const rig of arms.size ? springArmRigsOf(root) : []) if (arms.has(rig.key)) setSpringArmProperties(rig, parseSpringArmProperties(arms.get(rig.key)));
  }
  return true;
}

/** Hides and shows the components of `root`, a visual its slot keeps, as `assignment` says. */
function applyComponentVisibility(binding: SnapshotSceneBinding, root: Mesh, assignment: AssignMeshCommand): void {
  const components = playVisualComponentsOf(root);
  if (!components) return;
  rememberComponentPartVisibility(components, hiddenComponentIds(assignment));
  reapplyPlayVisualVisibility(binding, root);
}

/**
 * What an assignment that waits, for its assets or for the visual it prepares, hides of the one its slot shows
 * meanwhile: at once. What it shows again comes with what the actor still loads, so a look replaced while hidden never
 * shows.
 */
export function hideWaitingComponents(binding: SnapshotSceneBinding, command: AssignMeshCommand): void {
  const hidden = hiddenComponentIds(command);
  if (!hidden.size) return;
  const assigned = visualAssignmentOf(binding, command.slotId);
  if (assigned) for (const [componentId, component] of componentAssignmentsOf(assigned)) if (hidden.has(componentId)) component.hidden = true;
  for (const root of [binding.meshes.get(command.slotId), pendingVisualReplacement(binding, command.slotId)]) {
    const components = root && playVisualComponentsOf(root);
    if (components) hideComponentParts(components, hidden);
  }
}

/**
 * A command that changes only what a 2D Text says (a script writing a score or a timer) redraws that text with the
 * visual the slot shows: `text2DRedraw` replaces its glyph geometry and atlas pixels, and no mesh, material or
 * texture joins or leaves the Scene, which would cost a Scene readiness probe and hide the text until its new meshes
 * are known ready. False, with nothing changed, when the command differs from the slot's assignment in anything
 * else, the slot does not show the visual that assignment built, or a text cannot redraw with what it owns (Rich
 * Text, a Text Material, an underline, another atlas size); the caller then rebuilds as for any other change.
 */
function redrawTextInPlace(scene: Scene, binding: SnapshotSceneBinding, command: AssignMeshCommand): boolean {
  const { slotId } = command;
  const current = visualAssignmentOf(binding, slotId);
  const built = current && builtVisuals.get(current);
  const visual = built?.visual?.deref();
  if (!current || !built || !visual || built.failed || built.revision !== meshAssetInstallRevision(binding)) return false;
  if (hasPendingVisualReplacement(binding, slotId) || binding.meshes.get(slotId) !== visual || visual.isDisposed() || visual.getScene() !== scene) return false;
  // A refused assignment is the slot's recorded one while the slot still shows its predecessor's visual, and a
  // preparation in flight restarts for the assignment it began with.
  if (rejectedTextAssignments.get(binding)?.has(slotId) || rejectedPreparedAssignments.get(binding)?.has(slotId) ||
    materialPreparationRestarts(binding).has(slotId)) return false;
  if (!sameButText(current, command)) return false;

  const redraws: Text2DRedraw[] = [];
  /** Gives up the redraws planned so far: the caller rebuilds instead. */
  const rebuild = (): false => {
    for (const redraw of redraws) redraw.discard();
    return false;
  };
  // What stays alive while a text redraws: the bitmap texts the visual holds. A rebuild holds a new copy of each as well.
  const limits = { bitmapLimits: { retainedBytes: text2DBitmapBytes(visual) } };
  /** Plans one text's redraw from the properties a rebuild would build it from; false when the text must be rebuilt. */
  const plan = (mesh: Mesh | undefined, meshKind: string | null | undefined, properties: unknown): boolean => {
    if (!mesh || meshKind !== "2dtext") return false;
    const redraw = text2DRedraw(mesh, properties, binding, limits);
    if (redraw) redraws.push(redraw);
    return redraw !== null;
  };
  try {
    if (!partsNeedOrigin(command.parts)) {
      // The slot's single visual draws the command's own text.
      if (current.text2d?.text === command.text2d?.text) return false;
      if (!plan(visual, command.meshKind, parseText2DProperties(command.text2d ?? {}, { rich: false }))) return false;
    } else {
      const components = playVisualComponentsOf(visual);
      for (let index = 0; index < command.parts!.length; index++) {
        const part = command.parts![index]!;
        if (part.text2d && current.parts![index]!.text2d?.text !== part.text2d.text &&
          !plan(components?.get(part.componentId), part.meshKind, part.text2d)) return rebuild();
      }
    }
  } catch {
    // An allocation refusal is the rebuild's to meet and report.
    return rebuild();
  }
  if (redraws.length === 0) return false;
  beginAssignMesh(scene, binding, command);
  for (const redraw of redraws) redraw.apply();
  recordBuiltVisual(binding, command);
  binding.onVisualChanged?.(slotId);
  return true;
}

function assignMeshVisual(
  scene: Scene,
  binding: SnapshotSceneBinding,
  command: AssignMeshCommand,
): void {
  const assign = beginAssignMesh(scene, binding, command);
  if (reuseIlluminationHelpers(assign)) return;
  if (updateLightInPlace(assign)) return;
  if (updateCameraInPlace(assign)) return;
  const existing = binding.meshes.get(command.slotId);
  const modelSource = command.meshAssetGuid ? binding.modelSources?.get(command.meshAssetGuid) : undefined;
  if (loadIntoModelPlaceholder(assign, existing, modelSource)) return;
  if (stagePreparedVisual(assign, existing, modelSource)) return;
  rebuildVisual(assign, existing);
}

/** Record the request's kind, parts and properties; every strategy starts from them. */
function beginAssignMesh(
  scene: Scene,
  binding: SnapshotSceneBinding,
  command: AssignMeshCommand,
): AssignMeshContext {
  recordVisualAssignment(binding, command);
  const previousParts = binding.meshParts.get(command.slotId);
  const reusable = !hasPendingVisualReplacement(binding, command.slotId) &&
    binding.meshKinds.get(command.slotId) === (command.meshKind ?? null) &&
    binding.meshAssetGuids.get(command.slotId) === command.meshAssetGuid;
  cancelPendingVisualReplacement(binding, command.slotId);
  const primaryId = !partsNeedOrigin(command.parts)
    ? (command.primaryComponentId ?? command.parts?.[0]?.componentId)
    : undefined;
  if (primaryId) binding.primaryComponentIds.set(command.slotId, primaryId);
  else binding.primaryComponentIds.delete(command.slotId);
  const styles = new Map<string, OverlayVisualStyle>();
  for (const part of command.parts ?? []) if (overlayVisualKinds.has(part.meshKind ?? "")) styles.set(part.componentId, parseOverlayVisualStyle(part.overlayStyle));
  if (primaryId && overlayVisualKinds.has(command.meshKind ?? "") && !styles.has(primaryId)) styles.set(primaryId, parseOverlayVisualStyle(command.overlayStyle));
  binding.overlayStyles.set(command.slotId, styles);
  const looks = new Map<string, SpriteLook>();
  for (const part of command.parts ?? []) if (part.spriteLook) looks.set(part.componentId, part.spriteLook);
  if (primaryId && command.spriteLook && !looks.has(primaryId)) looks.set(primaryId, command.spriteLook);
  if (looks.size > 0) binding.spriteLooks.set(command.slotId, looks);
  else binding.spriteLooks.delete(command.slotId);
  const componentIds = command.parts?.length
    ? new Set(command.parts.map((part) => part.componentId))
    : primaryId
      ? new Set([primaryId])
      : null;
  const retireRemovedMaterials = () => retireRemovedComponentMaterials(binding, command.slotId, componentIds);
  const meshKind = command.meshKind ?? null;
  binding.meshKinds.set(command.slotId, meshKind);
  binding.meshSorting.set(command.slotId, {
    actorGuid: command.actorGuid, sortingLayer: command.sortingLayer, orderInLayer: command.orderInLayer,
    castShadows: command.castShadows, receiveShadows: command.receiveShadows, occluder: command.occluder, shadingMode: command.shadingMode,
  });
  binding.meshAssetGuids.set(command.slotId, command.meshAssetGuid);
  if (command.parts && command.parts.length > 0) {
    binding.meshParts.set(command.slotId, command.parts);
  } else {
    binding.meshParts.delete(command.slotId);
  }
  if (command.skybox) {
    binding.skyboxProps.set(command.slotId, command.skybox);
  } else if (meshKind === "skybox") {
    binding.skyboxProps.set(command.slotId, parseSkyboxProperties(undefined));
  }
  if (command.light) binding.lightProps.set(command.slotId, command.light);
  if (command.text3d) {
    binding.text3dProps.set(command.slotId, command.text3d);
  } else if (meshKind === "text3d") {
    binding.text3dProps.set(command.slotId, parseText3DProperties({}));
  }
  if (command.text2d) {
    binding.text2dProps.set(
      command.slotId,
      parseText2DProperties(command.text2d, {
        rich: meshKind === "2drichtext",
      }),
    );
  } else if (meshKind === "2dtext" || meshKind === "2drichtext") {
    binding.text2dProps.set(
      command.slotId,
      parseText2DProperties({}, { rich: meshKind === "2drichtext" }),
    );
  }
  if (command.overlayPanel) {
    binding.overlayPanelProps.set(command.slotId, {
      ...parseOverlayPanelProperties(command.overlayPanel),
      destWidth: command.overlayPanel.destWidth,
      destHeight: command.overlayPanel.destHeight,
    });
  } else if (meshKind === "2dpanel") {
    binding.overlayPanelProps.set(
      command.slotId,
      parseOverlayPanelProperties({
        source: "texture",
        textureGuid: command.meshAssetGuid,
      }),
    );
  }
  if (command.camera) {
    binding.cameraProps.set(command.slotId, command.camera);
  }
  const componentHelpers = command.parts?.some(part => part.light || part.camera);
  return { scene, binding, command, meshKind, previousParts, reusable, componentHelpers, retireRemovedMaterials };
}

/** Light, camera and visibility changes update a multipart actor's existing helpers and parts. */
function reuseIlluminationHelpers(assign: AssignMeshContext): boolean {
  const { scene, binding, command, previousParts, reusable, componentHelpers } = assign;
  const existingRoot = binding.meshes.get(command.slotId);
  if (componentHelpers && reusable && existingRoot?.getScene() === scene && previousParts && command.parts &&
    hasActorIllumination(existingRoot) && sameComponentVisuals(previousParts, command.parts)) {
    const parts = new Map(command.parts.map(part => [part.componentId, part]));
    let selectedCamera: Camera | undefined;
    for (const helper of actorIlluminationOf(existingRoot)!) {
      const part = helper.componentId ? parts.get(helper.componentId) : undefined;
      if (helper.light && part?.light) {
        helper.lightProperties = part.light;
        applyPlayLightProperties(helper.light, part.light);
      }
      if (helper.camera && part?.camera) {
        applyAuthoredCameraProperties(helper.camera, part.camera);
        // An actor is looked through its first Camera component.
        selectedCamera ??= helper.camera;
      }
    }
    if (selectedCamera) binding.cameras.set(command.slotId, selectedCamera);
    applyComponentVisibility(binding, existingRoot, command);
    stampOverlayPick(existingRoot, command);
    applyPlayVisualSorting(existingRoot, command.slotId, binding);
    // A part whose Cast or Receive Shadows changed waits for a sync; anything else is the frame's own shadow work.
    const shadows = sceneShadowController(scene);
    if (shadows.hasPendingParticipation()) shadows.requestSync();
    refreshPlayActiveCamera(scene, binding);
    return true;
  }
  return false;
}

/** A light actor's property change updates its light. */
function updateLightInPlace(assign: AssignMeshContext): boolean {
  const { scene, binding, command, componentHelpers } = assign;
  const existingLight = binding.lights.get(command.slotId);
  if (existingLight && command.light && !componentHelpers) {
    applyPlayLightProperties(existingLight, command.light);
    refreshPlayActiveCamera(scene, binding);
    return true;
  }
  return false;
}

/** A camera actor's property change updates its camera. */
function updateCameraInPlace(assign: AssignMeshContext): boolean {
  const { scene, binding, command, componentHelpers } = assign;
  const existingCamera = binding.cameras.get(command.slotId);
  const hasSpringArm = command.parts?.some((part) => part.meshKind === SPRING_ARM_MESH_KIND);
  if (existingCamera && command.camera && !hasSpringArm && !componentHelpers) {
    applyAuthoredCameraProperties(existingCamera, command.camera);
    refreshPlayActiveCamera(scene, binding);
    return true;
  }
  return false;
}

/** An editor model placeholder loads the model into itself. */
function loadIntoModelPlaceholder(
  assign: AssignMeshContext,
  existing: Mesh | undefined,
  modelSource: Blob | undefined,
): boolean {
  const { scene, binding, command, retireRemovedMaterials } = assign;
  if (existing && existing.getScene() === scene && isEditorModelPlaceholder(existing) &&
    modelSource && command.meshAssetGuid && !partsNeedOrigin(command.parts)) {
    const guid = command.meshAssetGuid;
    if (isSlotModelInstalled(binding, guid, modelSource, existing)) {
      // Nothing loads, so register no preparation: same-tick material commands apply directly.
      applyComponentVisibility(binding, existing, command);
      stampOverlayPick(existing, command);
      applyPlayVisualSorting(existing, command.slotId, binding);
      if (hasRetainedMaterialOwners(binding, command.slotId)) {
        // A superseded replacement deferred material commands for this instance.
        applyMaterialToActorMeshes(binding, command.slotId, existing);
        retireRemovedMaterials();
        releaseRetainedMaterialOwners(binding, command.slotId);
        binding.onVisualChanged?.(command.slotId);
      }
      return true;
    }
    hideWaitingComponents(binding, command);
    const refreshes = materialPreparationRestarts(binding);
    // A material command restarts the preparation for the same assignment: it rebuilds, whatever the slot shows.
    const restart = () => assignVisual(scene, binding, command);
    retainWorkingMaterialOwners(binding, command.slotId, Boolean(existing));
    refreshes.set(command.slotId, restart);
    const load = beginSlotModelAnimLoad(scene, binding, command.slotId, guid, modelSource, existing,
      () => {
        stampOverlayPick(existing, command);
        applyPlayVisualSorting(existing, command.slotId, binding);
        applyComponentVisibility(binding, existing, command);
        // Adopted glTF parts inherit the last snapshot flag, not live membership.
        setPlayVisualVisibility(binding, existing,
          appliedPlayVisibilityOf(existing) ?? binding.liveSlots.has(command.slotId), true);
        retireRemovedMaterials();
        releaseRetainedMaterialOwners(binding, command.slotId);
        binding.onVisualChanged?.(command.slotId);
      },
      () => binding.meshes.get(command.slotId) === existing && refreshes.get(command.slotId) === restart,
      (prepared) => applyLoadedModelMaterials(binding, command.slotId, guid, prepared),
    );
    void load.finally(() => {
      if (refreshes.get(command.slotId) === restart) refreshes.delete(command.slotId);
    }).catch(() => {});
    return true;
  }
  return false;
}

/**
 * Models and texture-owning visuals prepare a hidden successor and adopt it
 * once its loads finish, while the predecessor keeps drawing.
 */
function stagePreparedVisual(
  assign: AssignMeshContext,
  existing: Mesh | undefined,
  modelSource: Blob | undefined,
): boolean {
  const { scene, binding, command, meshKind, retireRemovedMaterials } = assign;
  const ownsTexture = (kind: string | null | undefined) =>
    kind === "skybox" || kind === "sprite" || kind === "tilemap";
  const stagesModels = Boolean(command.parts?.some((part) => part.foliage)) || Boolean(existing && modelSource && command.meshAssetGuid && !partsNeedOrigin(command.parts)) ||
    (partsNeedOrigin(command.parts) && command.parts?.some((part) =>
      part.meshAssetGuid && !["water", "sprite", "tilemap", "2djoystick", "2dcontrol", "2dpanel", "2dtexture", "2dmaterial", "2dbutton", "2dtext", "2drichtext"].includes(part.meshKind ?? "")));
  if (stagesModels || (existing && (ownsTexture(meshKind) || command.parts?.some((part) => ownsTexture(part.meshKind))))) {
    const working = existing ?? createModelActorRoot(scene, `actor-${command.slotId}`);
    if (!existing) binding.meshes.set(command.slotId, working);
    else hideWaitingComponents(binding, command);
    // Staged models never record or compare rejections. Other preparations keep
    // the request-time asset state: installs replace the binding's asset maps,
    // so a shallow copy is enough to key a later asynchronous rejection.
    const descriptor = rejectionKey(command, stagesModels ? binding : { ...binding });
    const rejected = rejectedPreparedAssignments.get(binding) ?? new Map<number, string>();
    rejectedPreparedAssignments.set(binding, rejected);
    if (!stagesModels && rejected.has(command.slotId) && rejected.get(command.slotId) === descriptor()) return true;
    const targets: PlayVisualTargets = { spriteOverlays: new Map(), lights: new Map(), cameras: new Map() };
    const deferred: DeferredModelLoad[] = [];
    let candidate: Mesh | undefined;
    let adopted = false;
    const releaseProvisional = () => {
      if (adopted) return;
      for (const light of targets.lights.values()) light.dispose();
      for (const camera of targets.cameras.values()) camera.dispose();
      targets.lights.clear(); targets.cameras.clear();
    };
    try {
      candidate = createPlayVisual(scene, command.slotId, binding, deferred, targets);
      candidate.setEnabled(false);
      candidate.onDisposeObservable.addOnce(releaseProvisional);
      stampOverlayPick(candidate, command);
      applyMaterialToActorMeshes(binding, command.slotId, candidate);
    } catch (error) {
      candidate?.dispose(); releaseProvisional();
      if (!stagesModels) rejected.set(command.slotId, descriptor());
      // Nothing was staged: the same assignment builds again (a rejected one returns above until its assets change).
      failedConstructions.add(command);
      console.warn(`[render] Visual preparation failed: ${String(error)}`);
      return true;
    }
    const staged = candidate;
    const pending = pendingVisualReplacementsOf(binding);
    pending.set(command.slotId, staged);
    const refreshes = materialPreparationRestarts(binding);
    const restart = () => assignVisual(scene, binding, command);
    retainWorkingMaterialOwners(binding, command.slotId, Boolean(existing));
    refreshes.set(command.slotId, restart);
    const ownsLoad = () => pending.get(command.slotId) === staged &&
      binding.meshes.get(command.slotId) === working && !staged.isDisposed() && !scene.isDisposed;
    const preparation = Promise.all([
      ownedVisualTexturePreparation(staged),
      ...deferred.map((start) => start({ ownsLoad })),
    ]);
    const load = preparation.then(() => {
      if (!ownsLoad()) return;
      staged.position.copyFrom(working.position);
      staged.rotation.copyFrom(working.rotation);
      staged.rotationQuaternion = working.rotationQuaternion?.clone() ?? null;
      staged.scaling.copyFrom(working.scaling);
      staged.parent = working.parent;
      // Material commands restart preparation; do not attach an unprepared
      // successor generation after the joined preparation has completed.
      // Retirement must not cancel this winning candidate or its new helpers.
      binding.slotVisualReady?.(command.slotId, staged);
      pending.delete(command.slotId);
      disposeSlotVisuals(binding, command.slotId);
      retireRemovedMaterials();
      releaseRetainedMaterialOwners(binding, command.slotId);
      binding.meshes.set(command.slotId, staged);
      for (const [slot, overlay] of targets.spriteOverlays) (binding.spriteOverlays ??= new Map()).set(slot, overlay);
      for (const [slot, light] of targets.lights) {
        binding.lights.set(slot, light);
        const props = binding.lightProps.get(slot);
        if (props) applyAuthoredLightProperties(light, props); else light.setEnabled(true);
      }
      for (const [slot, camera] of targets.cameras) binding.cameras.set(slot, camera);
      for (const helper of actorIlluminationOf(staged) ?? []) {
        if (helper.light) {
          if (helper.lightProperties) applyAuthoredLightProperties(helper.light, helper.lightProperties);
          else helper.light.setEnabled(true);
        }
      }
      adopted = true;
      rejected.delete(command.slotId);
      staged.setEnabled(true);
      updateComponentIllumination(staged);
      // The adopted root inherits the last snapshot flag, not live membership.
      setPlayVisualVisibility(binding, staged,
        appliedPlayVisibilityOf(working) ?? binding.liveSlots.has(command.slotId));
      if (deferred.length) publishModelHierarchyAnimations(binding, command.slotId, staged);
      refreshPlayActiveCamera(scene, binding);
      applyPlayShadows(scene);
      binding.onVisualChanged?.(command.slotId);
    }, (error: unknown) => {
      if (!ownsLoad()) return;
      if (stagesModels) throw error;
      rejected.set(command.slotId, descriptor());
      // The exact texture owner reports preparation failure once.
    }).finally(() => {
      if (refreshes.get(command.slotId) === restart) refreshes.delete(command.slotId);
      if (pending.get(command.slotId) === staged) pending.delete(command.slotId);
      if (!adopted) staged.dispose();
    }).then(() => {
      // Retiring the predecessor clears its slot load. Keep successful model
      // readiness observable without retaining the preparation's closures.
      // A newer assignment or retirement must remain authoritative.
      if (stagesModels && adopted && binding.meshes.get(command.slotId) === staged &&
        !binding.slotAnimLoads?.has(command.slotId)) {
        (binding.slotAnimLoads ??= new Map()).set(command.slotId, Promise.resolve());
      }
    });
    if (stagesModels) (binding.slotAnimLoads ??= new Map()).set(command.slotId, load);
    void load.catch((error: unknown) => console.warn(`[render] Visual publication failed: ${String(error)}`));
    return true;
  }
  return false;
}

/** Every other visual is rebuilt in place, as is a text that `redrawTextInPlace` could not redraw. */
function rebuildVisual(assign: AssignMeshContext, existing: Mesh | undefined): void {
  const { scene, binding, command, meshKind, retireRemovedMaterials } = assign;
  const stagesText = meshKind === "2dtext" || meshKind === "2drichtext" ||
    command.parts?.some((part) => part.meshKind === "2dtext" || part.meshKind === "2drichtext");
  // Text performs all allocation checks and construction while its predecessor
  // remains usable. Native retirement must not erase the newly authored props.
  let stagedText: Mesh | null = null;
  const deferredModels: DeferredModelLoad[] = [];
  if (stagesText) {
    // Script text writes re-emit assignMesh every tick; hash installed assets
    // only to compare or record a rejected allocation.
    const descriptor = rejectionKey(command, binding, `|${scene.getEngine().getCaps().maxTextureSize}`);
    const rejected = rejectedTextAssignments.get(binding);
    if (existing && rejected?.has(command.slotId) && rejected.get(command.slotId) === descriptor()) return;
    try {
      stagedText = createPlayVisual(scene, command.slotId, binding, deferredModels);
      rejected?.delete(command.slotId);
    } catch (error) {
      if (!(error instanceof BitmapAllocationLimitError) || !existing) throw error;
      const failed = rejected ?? new Map<number, string>();
      failed.set(command.slotId, descriptor());
      rejectedTextAssignments.set(binding, failed);
      console.warn(`[render] ${error.message}`);
      return;
    }
  }
  if (stagedText) {
    stampOverlayPick(stagedText, command);
    try { applyMaterialToActorMeshes(binding, command.slotId, stagedText); }
    catch (error) { stagedText.dispose(); throw error; }
  }
  // A hidden text rewritten every tick must not show its new glyphs for a frame.
  const lastVisible = existing ? appliedPlayVisibilityOf(existing) : undefined;
  if (existing) {
    disposeSlotVisuals(binding, command.slotId);
  }
  retireRemovedMaterials();
  releaseRetainedMaterialOwners(binding, command.slotId);
  const rebuilt = stagedText ?? createPlayVisual(scene, command.slotId, binding);
  binding.meshes.set(command.slotId, rebuilt);
  updateComponentIllumination(rebuilt);
  for (const start of deferredModels) void start().catch(() => {});
  stampOverlayPick(rebuilt, command);
  // A rebuilt mesh loses its material, so re-apply the recorded assignment.
  if (!stagedText) applyMaterialToActorMeshes(binding, command.slotId, rebuilt);
  setPlayVisualVisibility(binding, rebuilt, lastVisible ?? binding.liveSlots.has(command.slotId));
  refreshPlayActiveCamera(scene, binding);
  binding.onVisualChanged?.(command.slotId);
}

/** Gives a visual, again once an update in place adds meshes to it, its assignment's Hit Test and what a tap answers. */
export function stampOverlayPick(mesh: Mesh, command: AssignMeshCommand): void {
  if (!command.hitTest && !command.actorGuid) return;
  // Each part's meshes, down to the next part's, take that part's pick (an element button's) or else the actor's.
  const components = playVisualComponentsOf(mesh), parts = new Map<unknown, AssignMeshPart["pick"]>();
  if (command.parts?.some((part) => part.pick)) for (const part of command.parts) parts.set(components?.get(part.componentId), part.pick);
  const pickOf = (target: AbstractMesh) => {
    for (let at: AbstractMesh["parent"] = target; parts.size && at; at = at.parent) if (parts.has(at)) return parts.get(at) ?? command;
    return command;
  };
  const apply = (target: AbstractMesh) => {
    const { hitTest, hasButton, buttonComponentId, buttonActorGuid, notHitTestable, disabledInButton, turnedOff } = pickOf(target);
    target.metadata = {
      ...(typeof target.metadata === "object" && target.metadata
        ? target.metadata
        : {}),
      overlayHitTest: hitTest,
      overlayActorGuid: command.actorGuid,
      overlayHasButton: hasButton === true,
      overlayButtonComponentId: buttonComponentId,
      overlayButtonActorGuid: buttonActorGuid,
    };
    const control = uiControl2DMesh(target);
    if (control) {
      // The control stamps its own Hit Test, which its updates write again.
      control.setHitTestable(!notHitTestable, disabledInButton ? hitTest : undefined);
      control.setTurnedOff(turnedOff === true);
      return;
    }
    if (target.metadata?.uiControl2DDecoration || target.metadata?.uiControl2DOption) {
      target.isPickable = target.metadata?.uiControl2DOption === true && !notHitTestable;
      return;
    }
    const joystick = joystick2DMesh(target);
    if (joystick) {
      joystick.turnedOff = turnedOff === true;
      // A disabled one still keeps the tap from what is behind it, and gives it to the button that holds it.
      target.metadata.overlayHitTest = notHitTestable ? "ignore" : disabledInButton ? hitTest : "block";
      target.metadata.overlayHasButton = disabledInButton === true;
      target.isPickable = !notHitTestable;
    } else if (target.metadata?.joystick2DThumb) {
      target.isPickable = false;
    } else if (hitTest) {
      target.isPickable = hitTest !== "ignore";
    }
  };
  apply(mesh);
  for (const child of mesh.getChildMeshes()) {
    // LOD levels draw in place of their master and are never pick targets.
    if (child.isBlocked) continue;
    if ((child.metadata as { text2dGlyph?: boolean } | null)?.text2dGlyph) {
      child.isPickable = false;
      continue;
    }
    apply(child);
  }
}

function disposeSlotVisuals(
  binding: SnapshotSceneBinding,
  slotId: number,
): void {
  cancelPendingVisualReplacement(binding, slotId);
  binding.meshes.get(slotId)?.dispose();
  binding.meshes.delete(slotId);
  binding.spriteOverlays?.get(slotId)?.dispose();
  binding.spriteOverlays?.delete(slotId);
  invalidateSlotAnimLoad(binding, slotId);
  binding.lights.get(slotId)?.dispose();
  binding.lights.delete(slotId);
  binding.cameras.get(slotId)?.dispose();
  binding.cameras.delete(slotId);
}

function sameComponentVisuals(previous: readonly AssignMeshPart[], next: readonly AssignMeshPart[]): boolean {
  if (previous.length !== next.length) return false;
  // Illumination and visibility writes must not replace an actor's working meshes
  // or reset its spring-arm lag. Every other part field still requires assignment.
  return previous.every((part, index) => sameJsonObject(part, next[index]!, part.light && next[index]!.light ? lightFields : illuminationFields));
}

const illuminationFields: ReadonlySet<string> = new Set(["light", "camera", "hidden"]);
/** A light draws nothing itself, and its Cast Shadows is one of its light's properties. */
const lightFields: ReadonlySet<string> = new Set([...illuminationFields, "castShadows"]);

const jsonOmitted = (value: unknown): boolean => value === undefined || typeof value === "function" || typeof value === "symbol";
const jsonNull = (value: unknown): boolean => value === null || typeof value === "number" && !Number.isFinite(value);

/** Whether JSON.stringify renders both values identically, key order included, without building the strings. */
function sameJson(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  // As an array element JSON renders what it cannot represent as null, like NaN and Infinity.
  if (jsonOmitted(a) || jsonNull(a)) return jsonOmitted(b) || jsonNull(b);
  if (jsonOmitted(b) || jsonNull(b) || typeof a !== "object" || typeof b !== "object") return false;
  if (typeof (a as { toJSON?: unknown }).toJSON === "function" || typeof (b as { toJSON?: unknown }).toJSON === "function")
    return JSON.stringify(a) === JSON.stringify(b);
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    for (let index = 0; index < a.length; index++) if (!sameJson(a[index], b[index])) return false;
    return true;
  }
  if (ArrayBuffer.isView(a) && ArrayBuffer.isView(b) && a.constructor === b.constructor && !(a instanceof DataView)) {
    // Typed arrays render as objects keyed by index; compare the elements directly.
    const left = a as unknown as ArrayLike<number>, right = b as unknown as ArrayLike<number>;
    if (left.length !== right.length) return false;
    for (let index = 0; index < left.length; index++) {
      const x = left[index]!, y = right[index]!;
      if (x !== y && (Number.isFinite(x) || Number.isFinite(y))) return false;
    }
    return true;
  }
  return sameJsonObject(a as object, b as object);
}

/** Own enumerable keys in order, skipping `skip` and the values JSON leaves out of objects. */
function sameJsonObject(a: object, b: object, skip?: ReadonlySet<string>): boolean {
  const left = Object.keys(a), right = Object.keys(b);
  const x = a as Record<string, unknown>, y = b as Record<string, unknown>;
  let i = 0, j = 0;
  for (;;) {
    while (i < left.length && (skip?.has(left[i]!) || jsonOmitted(x[left[i]!]))) i++;
    while (j < right.length && (skip?.has(right[j]!) || jsonOmitted(y[right[j]!]))) j++;
    if (i === left.length || j === right.length) return i === left.length && j === right.length;
    if (left[i] !== right[j] || !sameJson(x[left[i]!], y[right[j]!])) return false;
    i++; j++;
  }
}
