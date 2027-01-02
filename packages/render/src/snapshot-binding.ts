import type { Camera } from "@babylonjs/core/Cameras/camera";
import type { Light } from "@babylonjs/core/Lights/light";
import type { Material } from "@babylonjs/core/Materials/material";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { Node } from "@babylonjs/core/node";
import type { Scene } from "@babylonjs/core/scene";
import type {
  CommandMessage,
  MaterialParameterValue,
} from "@haptic/bridge";
import type {
  OverlayVisualStyle,
  SkyboxProperties,
  SpriteLook,
  Text2DProperties,
  Text3DProperties,
} from "@haptic/core";
import type { MeshAssetContext } from "./mesh-assets";
import { childrenOf } from "./node-children";
import type { OverlayPanelMeshOptions } from "./overlay-panel-mesh";
import type {
  AuthoredCameraProperties,
  AuthoredLightProperties,
} from "./scene-illumination";
import type { BoneAttachment } from "./bone-attachment";
import type { PoseClip } from "./anim-pose";
import type { MaterialResolveOptions } from "./material-library";
import { AreaRectLightGroup } from "./area-rect-light";
import type { Light2DGroup, Occluder2DGroup } from "./light-2d-group";

export type AssignMeshCommand = Extract<CommandMessage, { type: "assignMesh" }>;
export type AssignMeshPart = NonNullable<AssignMeshCommand["parts"]>[number];

export interface SnapshotSceneBinding extends MeshAssetContext {
  ragdoll?: import("./ragdoll-pose").RagdollPoseController;
  /** Runtime component records outlive asynchronous mesh realization. */
  outlines: Map<number, { actorId: string; bindings: import("@haptic/core").OutlineBinding[] }>;
  deformers: Map<number, { actorId: string; revision: number; bindings: import("@haptic/core").DeformerBinding[] }>;
  fogVolumes: Map<number, { actorId: string; bindings: import("@haptic/core").FogVolumeBinding[] }>;
  decals: Map<number, { actorId: string; bindings: import("@haptic/core").DecalBinding[] }>;
  reflectionProbes: Map<number, { actorId: string; bindings: import("@haptic/core").ReflectionProbeBinding[] }>;
  onVisualChanged?: (slotId: number) => void;
  areaLights: Map<number, AreaRectLightGroup>;
  /** Each slot's 2D lights, posed from its root like its area lights. */
  lights2D: Map<number, Light2DGroup>;
  /** Each 2D body slot's shadow casters, posed from its root. */
  occluders2D: Map<number, Occluder2DGroup>;
  meshes: SlotRootMap;
  boneAttachments: Map<number, BoneAttachment>;
  lights: Map<number, Light>;
  cameras: Map<number, Camera>;
  /**
   * Slots whose visual, built or staged, has had a light or camera helper (`createPlayHelperMesh`); a retired slot
   * leaves. Each apply poses the helpers of these slots' roots alone (`updateComponentIllumination`), not every actor's.
   */
  illuminatedSlots: Set<number>;
  lightProps: Map<number, AuthoredLightProperties>;
  cameraProps: Map<number, AuthoredCameraProperties>;
  skyboxProps: Map<number, SkyboxProperties>;
  text3dProps: Map<number, Text3DProperties>;
  text2dProps: Map<number, Text2DProperties>;
  /** Slots whose 2D Rich Texts' built-in letter effects hold (`setText2DEffectsPaused`); a retired slot leaves. */
  heldText2DEffects: Set<number>;
  overlayPanelProps: Map<number, OverlayPanelMeshOptions>;
  overlayStyles: Map<number, Map<string, OverlayVisualStyle>>;
  /** Each slot's Sprite components' Tint and flips by component id (`assignMesh` `spriteLook`, `setSpriteLook`). */
  spriteLooks: Map<number, Map<string, SpriteLook>>;
  /** Each slot's Tilemap components' session cells (Set Tile, `setTilemapCells`) by component and asset (`tilemapCopyKey`). */
  tilemapCopies: Map<number, Map<string, import("@haptic/assets").TilemapPayload>>;
  /** Snap the Play camera to the pixel grid (project `twoD.pixelPerfect`). */
  pixelPerfect?: boolean;
  /** Worker simulation clock, retained while paused and across visual rebuilds. */
  tilemapAnimationTimeMs?: number;
  tilemapAnimationScenes?: Set<Scene>;
  /** Reused each apply — no per-frame Set allocation. */
  liveSlots: Set<number>;
  /**
   * Per live slot, the apply pass (`liveSlotPass`) that last found it: an apply keeps the slots it finds again in
   * `liveSlots` and drops the rest, instead of clearing and refilling the set, whose storage would regrow every frame.
   */
  liveSlotPasses?: Map<number, number>;
  liveSlotPass?: number;
  /**
   * The overlay slots the last apply pass found, kept and pruned like `liveSlots` (stamped with the pass in
   * `overlaySlotPasses`). Only that pass's leftover sweep reads it, which copies what it keeps.
   */
  overlaySlots?: Set<number>;
  overlaySlotPasses?: Map<number, number>;
  /** Reused structural-pass results, indexed by the current snapshot actor. */
  snapshotMeshes: Array<Mesh | null>;
  /** `meshes.revision` at the last full `reconcileSnapshotVisuals`; mismatch forces full reconcile. */
  reconciledMeshesRevision?: number;
  /** Slot ids observed in an applied snapshot; gates absence-retire so
   * command-built visuals survive a stale buffer that predates them. */
  seenSlots: Set<number>;
  /**
   * Slots a despawn command retired that the snapshot the view holds may still list for the actors that left, by the
   * serial of the last snapshot that does (`despawnPlaySlot`).
   */
  despawnedSlots: Map<number, number>;
  /** meshKind from assignMesh, keyed by slotId. */
  meshKinds: Map<number, string | null>;
  /** Sprite / mesh asset guid from assignMesh, keyed by slotId. */
  meshAssetGuids: Map<number, string | null>;
  /** Extra component parts from assignMesh, keyed by slotId. */
  meshParts: Map<number, NonNullable<AssignMeshCommand["parts"]>>;
  meshSorting: Map<number, Pick<AssignMeshCommand, "actorGuid" | "sortingLayer" | "orderInLayer" | "castShadows" | "receiveShadows" | "occluder" | "shadingMode">>;
  /** Play: the Scene's static actors, by guid (`setStaticActors`). Absent in the editor. */
  staticActors?: ReadonlySet<string>;
  /**
   * Per posed slot, the pose of its first row (position, rotation, scale) where a static actor has not left it yet;
   * null for one that did and for an actor that is not static (`noteStaticPose`).
   */
  staticPoses?: Map<number, Float64Array | null>;
  /** Second sprite mesh used for two-layer clip crossfades. */
  spriteOverlays?: Map<number, Mesh>;
  /** Per-slot 3D clips, bound from the slot's own model instance once it loads (never another actor's). */
  slotPoseClips?: Map<number, Array<PoseClip & { dispose?(): void }>>;
  /** Last animState per slot, replayed when groups become available. */
  pendingAnimState?: Map<
    number,
    Extract<CommandMessage, { type: "animState" }>
  >;
  /** In-flight GLB AnimationGroup loads, keyed by slotId. */
  slotAnimLoads?: Map<number, Promise<void>>;
  /** Cancels in-flight loads when incremented. */
  slotAnimEpoch?: Map<number, number>;
  /** Called after a slot's clips are registered (replays its pending animation state). */
  slotAnimReady?: (slotId: number) => void;
  /** Move external render users to a prepared successor before retiring its predecessor. */
  slotVisualReady?: (slotId: number, successor: Mesh) => void;
  possessedCameraSlotId: number | null;
  /** The possessed slot's Camera component the view looks through; absent looks through its first. */
  possessedCameraComponentId?: string;
  /** Play: the main Scene's Layer Camera, in view while no camera slot is possessed. */
  layerCamera?: Camera | null;
  /** Material asset guid per slot (whole actor), keyed by slotId. */
  materialAssetGuids: Map<number, string | null>;
  /** Material asset guid per component, keyed by `slotId|componentId`. */
  componentMaterialGuids: Map<string, string | null>;
  /** Component identity for optimized visuals whose mesh is named only by actor slot. */
  primaryComponentIds: Map<number, string>;
  /** Private parameter values survive visual rebuilds but not reassignment/despawn. */
  materialParameters: Map<
    string,
    {
      materialAssetGuid: string;
      values: Map<string, MaterialParameterValue>;
    }
  >;
  releaseMaterialInstance?: (instanceKey: string, assetGuid?: string) => void;
  validateMaterialParameter?: (
    assetGuid: string,
    name: string,
    value: MaterialParameterValue,
  ) => boolean;
  /**
   * Sets one parameter on a component's own Material when it exists (`MaterialLibrary.setParameter`); false when it
   * does not, and the caller resolves and binds it.
   */
  setMaterialInstanceParameter?: (
    assetGuid: string,
    options: { scene: Scene; unlit?: boolean; instanceKey: string },
    name: string,
    value: MaterialParameterValue,
  ) => boolean;
  /** Resolves an assigned Material guid to a scene-local compiled material. */
  resolveMaterial?: (
    assetGuid: string,
    options?: MaterialResolveOptions & { scene?: Scene },
  ) => Material | null;
  /** Overlay Play: create missing visuals in the SceneLayer scene for this slot. */
  sceneForSlot?: (slotId: number) => Scene | null;
  /** Overlay Play: slot is tagged to a SceneLayer even if that scene is not live yet. */
  isOverlaySlot?: (slotId: number) => boolean;
}

/**
 * Map keyed `${slotId}|...` that indexes its keys by slot, so retiring one slot
 * visits only its own entries rather than scanning every slot's. Every write
 * and delete goes through `set`/`delete`/`clear`, wherever it is made.
 */
export class SlotKeyedMap<V> extends Map<string, V> {
  private readonly slotKeys = new Map<string, Set<string>>();

  override set(key: string, value: V): this {
    super.set(key, value);
    const end = key.indexOf("|");
    if (end >= 0) {
      const slot = key.slice(0, end);
      let keys = this.slotKeys.get(slot);
      if (!keys) this.slotKeys.set(slot, keys = new Set());
      keys.add(key);
    }
    return this;
  }

  override delete(key: string): boolean {
    const deleted = super.delete(key);
    const end = key.indexOf("|");
    if (deleted && end >= 0) {
      const slot = key.slice(0, end);
      const keys = this.slotKeys.get(slot);
      keys?.delete(key);
      if (keys && keys.size === 0) this.slotKeys.delete(slot);
    }
    return deleted;
  }

  override clear(): void {
    super.clear();
    this.slotKeys.clear();
  }

  /** Live, in insertion order: the same keys and order as filtering `keys()` by the slot prefix. */
  keysOfSlot(slotId: number): Iterable<string> {
    return this.slotKeys.get(String(slotId)) ?? [];
  }
}

/**
 * Slot roots by slot id that also index the roots themselves, so asking whether
 * a mesh is some slot's root never copies every slot. Every write and delete
 * goes through `set`/`delete`/`clear`, wherever it is made.
 */
export class SlotRootMap extends Map<number, Mesh> {
  /** How many slots hold each root. */
  private readonly rootSlots = new Map<AbstractMesh, number>();
  /** Moves with every write (`set`, `delete`, `clear`): readers that derive from the slots know when to derive again. */
  revision = 0;

  override set(slotId: number, root: Mesh): this {
    this.revision++;
    this.release(slotId);
    this.rootSlots.set(root, (this.rootSlots.get(root) ?? 0) + 1);
    return super.set(slotId, root);
  }

  override delete(slotId: number): boolean {
    this.revision++;
    this.release(slotId);
    return super.delete(slotId);
  }

  override clear(): void {
    this.revision++;
    super.clear();
    this.rootSlots.clear();
  }

  hasRoot(mesh: AbstractMesh): boolean {
    return this.rootSlots.has(mesh);
  }

  private release(slotId: number): void {
    const root = this.get(slotId);
    if (!root) return;
    const slots = this.rootSlots.get(root)!;
    if (slots > 1) this.rootSlots.set(root, slots - 1);
    else this.rootSlots.delete(root);
  }
}

/** Keys of one slot; stores a caller swapped in for a plain Map fall back to the scan. */
export function slotKeysOf(store: Map<string, unknown>, slotId: number): Iterable<string> {
  if (store instanceof SlotKeyedMap) return store.keysOfSlot(slotId);
  const prefix = `${slotId}|`;
  return [...store.keys()].filter((key) => key.startsWith(prefix));
}

export function createSnapshotSceneBinding(): SnapshotSceneBinding {
  return {
    outlines: new Map(),
    deformers: new Map(),
    fogVolumes: new Map(),
    decals: new Map(),
    reflectionProbes: new Map(),
    meshes: new SlotRootMap(),
    boneAttachments: new Map(),
    lights: new Map(),
    cameras: new Map(),
    illuminatedSlots: new Set(),
    lightProps: new Map(),
    areaLights: new Map(),
    lights2D: new Map(),
    occluders2D: new Map(),
    cameraProps: new Map(),
    skyboxProps: new Map(),
    text3dProps: new Map(),
    text2dProps: new Map(),
    heldText2DEffects: new Set(),
    overlayPanelProps: new Map(),
    overlayStyles: new Map(),
    spriteLooks: new Map(),
    tilemapCopies: new Map(),
    liveSlots: new Set(),
    snapshotMeshes: [],
    seenSlots: new Set(),
    despawnedSlots: new Map(),
    meshKinds: new Map(),
    meshAssetGuids: new Map(),
    meshParts: new Map(),
    meshSorting: new Map(),
    spriteOverlays: new Map(),
    slotPoseClips: new Map(),
    pendingAnimState: new Map(),
    slotAnimLoads: new Map(),
    slotAnimEpoch: new Map(),
    possessedCameraSlotId: null,
    materialAssetGuids: new Map(),
    componentMaterialGuids: new SlotKeyedMap(),
    primaryComponentIds: new Map(),
    materialParameters: new SlotKeyedMap(),
  };
}

export type SceneNode = import("@babylonjs/core/node").Node;

/**
 * The component a mesh of a slot's visual belongs to. A component's mesh is named `actor-<slot>|<componentId>`, and what
 * is built under it `<that name>:<suffix>`. A spawned component's id holds a colon of its own (`<actor guid>:<component
 * id>`), so a name alone does not say where the id ends: it is a sub-part only when an ancestor's id is what its name
 * continues. Imported glTF child names are arbitrary; their component is on an ancestor. A walk over one slot's meshes
 * passes a shared `nearest` memo, so each node is resolved once rather than once per descendant.
 */
export function componentIdForPlayMesh(
  mesh: AbstractMesh,
  slotId: number,
  binding: SnapshotSceneBinding,
  nearest?: Map<SceneNode, string | null>,
): string | null {
  return nearestComponentId(mesh, `actor-${slotId}|`, nearest) ?? binding.primaryComponentIds.get(slotId) ?? null;
}

function nearestComponentId(node: SceneNode, prefix: string, nearest?: Map<SceneNode, string | null>): string | null {
  const known = nearest?.get(node);
  if (known !== undefined) return known;
  const above = node.parent ? nearestComponentId(node.parent, prefix, nearest) : null;
  const own = node.name.startsWith(prefix) ? node.name.slice(prefix.length) : "";
  const id = !own || (above !== null && own.startsWith(`${above}:`)) ? above : own;
  nearest?.set(node, id);
  return id;
}

export function isMesh(value: AbstractMesh): value is Mesh {
  return value instanceof Mesh;
}

/** `actor-<slot>|<componentId>` identifies one visual component's mesh. */
export function playComponentMeshName(
  slotId: number,
  componentId: string,
): string {
  return `actor-${slotId}|${componentId}`;
}

/** Exact component roots, including the single-component actor fast path. */
export function meshForPlayComponent(binding: SnapshotSceneBinding, slotId: number, componentId: string): Mesh | null {
  const root = binding.meshes.get(slotId);
  if (!root || root.isDisposed()) return null;
  if (root.metadata?.playActorOrigin !== true) {
    return binding.primaryComponentIds.get(slotId) === componentId ? root : null;
  }
  const name = playComponentMeshName(slotId, componentId);
  return meshBelow(root, name);
}

/** The first mesh of this name below `node`, parents before their children as `getChildMeshes` lists them: a Layer Component asks for its node in every frame. */
function meshBelow(node: Node, name: string): Mesh | null {
  const children = childrenOf(node);
  if (!children) return null;
  for (let index = 0; index < children.length; index += 1) {
    const child = children[index]!;
    if (child.name === name && child instanceof Mesh) return child;
    const found = meshBelow(child, name);
    if (found) return found;
  }
  return null;
}

export function partsNeedOrigin(
  parts: readonly AssignMeshPart[] | undefined,
): boolean {
  if (!parts || parts.length === 0) return false;
  if (parts.length > 1 || parts.some((part) => part.light || part.camera || part.parentTransforms?.length || part.meshKind === "water" || part.meshKind === "waterRemoval" || part.meshKind === "cable" || part.meshKind === "mirror" || part.meshKind === "portal" || part.meshKind === "2djoystick" || part.meshKind === "2dcontrol" || part.meshKind === "dynamicRuntimeMesh")) return true;
  const part = parts[0]!;
  return (
    Boolean(part.landscape || part.foliage) ||
    part.position[0] !== 0 ||
    part.position[1] !== 0 ||
    part.position[2] !== 0 ||
    part.rotation[0] !== 0 ||
    part.rotation[1] !== 0 ||
    part.rotation[2] !== 0 ||
    part.rotation[3] !== 1 ||
    part.scale[0] !== 1 ||
    part.scale[1] !== 1 ||
    part.scale[2] !== 1
  );
}

export type DeferredModelLoad = (preparation?: { ownsLoad: () => boolean }) => Promise<void>;

export type PlayVisualTargets = {
  spriteOverlays: Map<number, Mesh>;
  lights: Map<number, Light>;
  cameras: Map<number, Camera>;
};
