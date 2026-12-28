import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { CommandMessage } from "@haptic/bridge";
import type { SpriteAnimationPayload, SpritePayload, TileUv } from "@haptic/assets";
import { isWholeTextureUv, spriteAnimationFrameAt, WHOLE_TEXTURE_UV } from "@haptic/assets";
import { createSpriteQuad, setSpriteQuadFlip, setSpriteQuadSize, setSpriteQuadUvs, spriteQuadFlip } from "./sprite-quad";
import { setSpriteTint, spriteTintOf } from "./sprite-tint";
import { applyAlbedoTexture, applySpriteVisibility, spritePayloadFor, spritePixelsPerUnit, type MeshAssetContext } from "./mesh-assets";
import type { SnapshotSceneBinding } from "./snapshot-apply";
import type { AssignMeshPart } from "./snapshot-binding";
import { playVisualComponentsOf } from "./snapshot-component-commands";
import type { AnimBoneModifier, AnimLayerBlend, AnimLayerMaskRef } from "@haptic/core";
import { applyPose, poseRigFor, type PoseAdditive, type PoseClip, type PoseLayering } from "./anim-pose";
import { batchedSpriteOf, ejectBatchedSprite } from "./world-sprite-batcher";

const scratchFlipUv: TileUv = { ...WHOLE_TEXTURE_UV };
const scratchFlipPivot = { x: 0, y: 0 };
const scratchBatchedFrame: {
  textureGuid: string | null;
  assets: MeshAssetContext | undefined;
  uv: TileUv | null;
  width: number;
  height: number;
  pivotX: number;
  pivotY: number;
} = {
  textureGuid: null,
  assets: undefined,
  uv: null,
  width: 0,
  height: 0,
  pivotX: 0,
  pivotY: 0,
};

/**
 * Bind a Sprite Animation asset frame (texture, region, size, pivot) onto the sprite quad; a sheet cell shows its
 * UVs, other frames the whole texture. A sheet frame without UVs names a cell the sheet lacks and draws nothing.
 * `flipX` / `flipY` mirror it about its pivot (Flip Frame).
 */
export function applySpriteAnimationAssetFrame(
  mesh: Mesh,
  payload: SpriteAnimationPayload,
  normalisedTime: number,
  options?: {
    applyTexture?: (mesh: Mesh, textureGuid: string | null | undefined) => void;
    assets?: MeshAssetContext;
    pixelsPerUnit?: number;
    flipX?: boolean;
    flipY?: boolean;
    layer?: "primary" | "secondary";
  },
): void {
  const authored = spriteAnimationFrameAt(payload, normalisedTime);
  if (!authored) return;
  const flipX = options?.flipX;
  const flipY = options?.flipY;
  let uv: TileUv | null;
  let pivotX: number;
  let pivotY: number;
  if (!flipX && !flipY) {
    uv = authored.uv ?? null;
    pivotX = authored.pivot.x;
    pivotY = authored.pivot.y;
  } else {
    const srcUv = authored.uv;
    const u0 = srcUv ? srcUv.u0 : 0;
    const v0 = srcUv ? srcUv.v0 : WHOLE_TEXTURE_UV.v0;
    const u1 = srcUv ? srcUv.u1 : 1;
    const v1 = srcUv ? srcUv.v1 : WHOLE_TEXTURE_UV.v1;
    scratchFlipUv.u0 = flipX ? u1 : u0;
    scratchFlipUv.u1 = flipX ? u0 : u1;
    scratchFlipUv.v0 = flipY ? v1 : v0;
    scratchFlipUv.v1 = flipY ? v0 : v1;
    uv = scratchFlipUv;
    pivotX = flipX ? 1 - authored.pivot.x : authored.pivot.x;
    pivotY = flipY ? 1 - authored.pivot.y : authored.pivot.y;
  }
  const ppu =
    options?.pixelsPerUnit && options.pixelsPerUnit > 0
      ? options.pixelsPerUnit
      : 100;
  const offSheet = payload.source === "sheet" && !authored.uv;
  const width = offSheet ? 0 : (authored.width ?? 100) / ppu;
  const height = offSheet ? 0 : (authored.height ?? 100) / ppu;
  const textureGuid = authored.textureGuid || null;
  const batched = batchedSpriteOf(mesh);
  if (batched) {
    scratchBatchedFrame.textureGuid = textureGuid;
    scratchBatchedFrame.assets = options?.assets;
    scratchBatchedFrame.uv = uv;
    scratchBatchedFrame.width = width;
    scratchBatchedFrame.height = height;
    scratchBatchedFrame.pivotX = pivotX;
    scratchBatchedFrame.pivotY = pivotY;
    try {
      batched.updateFrame(options?.layer ?? "primary", scratchBatchedFrame);
    } finally {
      scratchBatchedFrame.assets = undefined;
      scratchBatchedFrame.uv = null;
    }
    return;
  }
  options?.applyTexture?.(mesh, textureGuid);
  setSpriteQuadUvs(mesh, uv);
  // The frame's pivot sits on the actor origin, where the box2d collider is centred.
  scratchFlipPivot.x = pivotX;
  scratchFlipPivot.y = pivotY;
  setSpriteQuadSize(mesh, width, height, scratchFlipPivot);
}

type AnimStateCommand = Extract<CommandMessage, { type: "animState" }>;

export type AnimClipLayer = NonNullable<AnimStateCommand["layers"]>[number];

interface SpriteAnimSlot {
  mesh: Mesh;
  payload: SpritePayload;
  overlayMesh?: Mesh;
  ensureOverlayMesh?: () => Mesh;
  assets?: MeshAssetContext;
  /** What the frames convert their pixels with (`spritePixelsPerUnit`); the Sprite's own when unset. */
  pixelsPerUnit?: number;
  spriteAnimations?: ReadonlyMap<string, SpriteAnimationPayload>;
  applyTexture?: (mesh: Mesh, textureGuid: string | null | undefined) => void;
}

/** The part an actor's clips play on: its first Sprite. None when it draws without parts, its one visual being the slot's own. */
function animatedSpritePart(binding: SnapshotSceneBinding, slotId: number): AssignMeshPart | undefined {
  return binding.meshParts.get(slotId)?.find((part) => part.meshKind === "sprite");
}

/** The mesh that part, or the slot's own visual, draws with. */
function animatedSpriteMesh(binding: SnapshotSceneBinding, slotId: number, part: AssignMeshPart | undefined): Mesh | undefined {
  const root = binding.meshes.get(slotId);
  return root && part ? playVisualComponentsOf(root)?.get(part.componentId) : root;
}

function ensurePlaySpriteOverlayMesh(
  binding: SnapshotSceneBinding,
  slotId: number,
  mesh: Mesh,
  payload: SpritePayload,
): Mesh {
  if (!binding.spriteOverlays) binding.spriteOverlays = new Map();
  let overlay = binding.spriteOverlays.get(slotId);
  if (!overlay || overlay.isDisposed()) {
    overlay = createSpriteQuad(
      mesh.getScene(),
      `${mesh.name}-blend`,
      payload,
      spritePixelsPerUnit(payload.pixelsPerUnit, binding, binding.isOverlaySlot?.(slotId) === true),
    );
    overlay.parent = mesh;
    overlay.visibility = 0;
    // Babylon does not inherit `isVisible`: a hidden actor's overlay starts hidden (`setPlayVisualVisibility`).
    overlay.isVisible = mesh.isVisible;
    overlay.alphaIndex = mesh.alphaIndex;
    overlay.renderingGroupId = mesh.renderingGroupId;
    overlay.metadata = { ...(mesh.metadata ?? {}) };
    applyAlbedoTexture(overlay, mesh.getScene(), payload.textureGuid, binding, {
      shadingMode: (animatedSpritePart(binding, slotId) ?? binding.meshSorting.get(slotId))?.shadingMode ?? "2d",
    });
    // The crossfade draws with the sprite's own Tint and flips (`applySpriteLook`).
    const flip = spriteQuadFlip(mesh);
    setSpriteQuadFlip(overlay, flip.flipX, flip.flipY);
    setSpriteTint(overlay, spriteTintOf(mesh));
    binding.spriteOverlays.set(slotId, overlay);
  }
  return overlay;
}

export function resolvePlaySpriteSlot(
  binding: SnapshotSceneBinding,
  payloads: ReadonlyMap<string, SpritePayload> | undefined,
  slotId: number,
): SpriteAnimSlot | undefined {
  const part = animatedSpritePart(binding, slotId);
  const mesh = animatedSpriteMesh(binding, slotId, part);
  const guid = part ? part.meshAssetGuid : binding.meshAssetGuids.get(slotId);
  if (!mesh || !guid || !payloads) return undefined;
  const payload = spritePayloadFor(binding, guid, payloads);
  if (!payload) return undefined;
  return {
    mesh,
    payload,
    overlayMesh: binding.spriteOverlays?.get(slotId),
    ensureOverlayMesh: () => ensurePlaySpriteOverlayMesh(binding, slotId, mesh, payload),
    assets: binding,
    pixelsPerUnit: spritePixelsPerUnit(payload.pixelsPerUnit, binding, binding.isOverlaySlot?.(slotId) === true),
  };
}

/**
 * Promotes a batched Play sprite to a standalone quad (`ejectBatchedSprite`). The one its actor's clips play on also
 * gets its crossfade overlay now, showing the overlay layer it drew batched, as an unbatched sprite has one from when it
 * is built: so it is in the visual's mesh list an outline or a selection takes next. True when `mesh` was batched.
 */
export function ejectPlaySprite(binding: SnapshotSceneBinding, slotId: number, mesh: AbstractMesh): boolean {
  const batched = batchedSpriteOf(mesh);
  if (!batched) return false;
  const overlay = batched.secondary;
  // The frame before the component's flips: the quad turns it over itself.
  const uv = { u0: overlay.frameU0, v0: overlay.frameV0, u1: overlay.frameU1, v1: overlay.frameV1 };
  const frame = overlay.active && overlay.visibility > 0
    ? {
      uv: isWholeTextureUv(uv) ? null : uv,
      width: overlay.width, height: overlay.height, pivot: { x: overlay.framePivotX, y: overlay.framePivotY },
      textureGuid: overlay.textureGuid, visibility: overlay.visibility,
    }
    : null;
  if (!ejectBatchedSprite(mesh)) return false;
  const part = animatedSpritePart(binding, slotId);
  if (animatedSpriteMesh(binding, slotId, part) !== mesh) return true;
  const quad = resolvePlaySpriteSlot(binding, binding.spritePayloads, slotId)?.ensureOverlayMesh?.();
  if (quad && frame) {
    applyAlbedoTexture(quad, quad.getScene(), frame.textureGuid, binding, {
      shadingMode: (part ?? binding.meshSorting.get(slotId))?.shadingMode ?? "2d",
    });
    setSpriteQuadUvs(quad, frame.uv);
    setSpriteQuadSize(quad, frame.width, frame.height, frame.pivot);
    applySpriteVisibility(quad, frame.visibility);
  }
  return true;
}

/** Ejects every batched sprite of the binding's slots (`ejectPlaySprite`). */
export function ejectAllPlaySprites(binding: SnapshotSceneBinding): void {
  for (const [slotId, root] of binding.meshes) {
    ejectPlaySprite(binding, slotId, root);
    for (const mesh of root.getChildMeshes()) ejectPlaySprite(binding, slotId, mesh);
  }
}

export interface MissingAnimClip {
  slotId: number;
  clipName: string;
  clipAssetGuid?: string;
  clipKind: "animation" | "sprite";
}

/** Hears of a clip its slot lacks. True when the clip is on its way, so its layer waits for it. */
export type MissingAnimClipHandler = (info: MissingAnimClip) => unknown;

/** Passes each missing clip on once per slot and clip, so a state that replays every frame reports it once. */
export function onceMissingClip(report: (info: MissingAnimClip) => void): (info: MissingAnimClip) => void {
  const reported = new Set<string>();
  return (info) => {
    const key = `${info.slotId}\0${info.clipKind}\0${info.clipAssetGuid ?? ""}\0${info.clipName}`;
    if (reported.has(key)) return;
    reported.add(key);
    report(info);
  };
}

interface SceneAnimHost {
  isPhysicsDriven?(slotId: number): boolean;
  /** The slot's own clips; layers resolve only from these, never another actor's. */
  getPoseClips(slotId: number): readonly PoseClip[];
  getSpriteSlot?(slotId: number): SpriteAnimSlot | undefined;
  onMissingClip?: MissingAnimClipHandler;
}

function animStateLayers(command: AnimStateCommand): AnimClipLayer[] {
  if (command.layers && command.layers.length > 0) {
    return command.layers;
  }
  if (!command.clipName && !command.clipAssetGuid) return [];
  return [
    {
      stateId: command.stateId,
      clipAssetGuid: command.clipAssetGuid ?? "",
      clipName: command.clipName ?? "",
      clipKind: command.clipKind ?? "animation",
      normalisedTime: command.normalisedTime,
      weight: command.blendWeights[command.stateId] ?? 1,
    },
  ];
}

function clipMatches(
  entry: Pick<PoseClip, "name" | "clipAssetGuid">,
  clipName: string,
  clipAssetGuid?: string,
): boolean {
  if (entry.name !== clipName) return false;
  if (!clipAssetGuid) return true;
  return entry.clipAssetGuid === clipAssetGuid;
}

const NO_CLIPS: readonly PoseClip[] = [];

/** Below this a scan beats a map lookup, and short lists skip the index entirely. */
const INDEXED_CLIPS = 6;
/**
 * Clips by name, in list order, each with its position. A slot's clip list is
 * replaced whole when a model's clips load or unload and a bound clip's name
 * and clip guid are fixed, so the list's identity and length key its index. An
 * in-place replacement of the same length is caught too: a hit must still sit
 * at its recorded position, and a miss is confirmed against a snapshot of the
 * list, either of which rebuilds the index. The one edit left unseen is an
 * in-place replacement that makes an earlier clip than the hit match as well.
 */
interface ClipEntry {
  clip: PoseClip;
  position: number;
}
interface ClipIndex {
  members: readonly PoseClip[];
  byName: Map<string, ClipEntry[]>;
  /** By name and clip guid (`clipKey`), so a lookup naming both finds its clip without scanning same-name clips. */
  byClip: Map<string, ClipEntry[]>;
}

/** A clip's name and clip guid as one key; NUL separates them, as neither holds it. */
function clipKey(name: string, clipAssetGuid: string | undefined): string {
  return `${name}\u0000${clipAssetGuid ?? ""}`;
}
const clipIndexes = new WeakMap<readonly PoseClip[], ClipIndex>();

function buildClipIndex(clips: readonly PoseClip[]): ClipIndex {
  const byName = new Map<string, ClipEntry[]>();
  const byClip = new Map<string, ClipEntry[]>();
  const add = (map: Map<string, ClipEntry[]>, key: string, entry: ClipEntry) => {
    const list = map.get(key);
    if (list) list.push(entry);
    else map.set(key, [entry]);
  };
  for (let i = 0; i < clips.length; i++) {
    const clip = clips[i]!;
    const entry = { clip, position: i };
    add(byName, clip.name, entry);
    add(byClip, clipKey(clip.name, clip.clipAssetGuid), entry);
  }
  const index = { members: clips.slice(), byName, byClip };
  clipIndexes.set(clips, index);
  return index;
}

function indexedFrom(index: ClipIndex, clips: readonly PoseClip[]): boolean {
  if (index.members.length !== clips.length) return false;
  for (let i = 0; i < clips.length; i++) if (index.members[i] !== clips[i]) return false;
  return true;
}

function findIndexedClip(
  clips: readonly PoseClip[],
  clipName: string,
  clipAssetGuid?: string,
): PoseClip | undefined {
  let index = clipIndexes.get(clips);
  let fresh = false;
  if (!index || index.members.length !== clips.length) {
    index = buildClipIndex(clips);
    fresh = true;
  }
  for (;;) {
    let moved = false;
    // Check `byName` first so unique clip names avoid concatenating a `clipKey` string on every lookup.
    const byName = index.byName.get(clipName);
    const named = clipAssetGuid && byName && byName.length > 1
      ? index.byClip.get(clipKey(clipName, clipAssetGuid))
      : byName;
    if (named) {
      for (let i = 0; i < named.length; i++) {
        const entry = named[i]!;
        if (!clipMatches(entry.clip, clipName, clipAssetGuid)) continue;
        if (clips[entry.position] === entry.clip) return entry.clip;
        moved = true;
        break;
      }
    }
    // A hit that left its position, or a miss in a list edited in place, rebuilds once.
    if (fresh || (!moved && indexedFrom(index, clips))) return undefined;
    index = buildClipIndex(clips);
    fresh = true;
  }
}

/** The first clip, in list order, with the clip's name (and guid when one is given). */
function findClip(
  clips: readonly PoseClip[],
  clipName: string,
  clipAssetGuid?: string,
): PoseClip | undefined {
  if (clips.length >= INDEXED_CLIPS) return findIndexedClip(clips, clipName, clipAssetGuid);
  for (let i = 0; i < clips.length; i++) {
    if (clipMatches(clips[i]!, clipName, clipAssetGuid)) return clips[i];
  }
  return undefined;
}

const scratchSpriteFrameOptions: {
  applyTexture?: (mesh: Mesh, textureGuid: string | null | undefined) => void;
  assets?: MeshAssetContext;
  pixelsPerUnit?: number;
  flipX?: boolean;
  flipY?: boolean;
  layer?: "primary" | "secondary";
} = {};

/** False when the layer names no loaded Sprite Animation: the quad keeps showing what it showed. */
function applySpriteLayer(
  slot: SpriteAnimSlot,
  mesh: Mesh,
  layer: AnimClipLayer,
  targetLayer?: "primary" | "secondary",
): boolean {
  const animation = layer.clipAssetGuid
    ? slot.spriteAnimations?.get(layer.clipAssetGuid)
    : undefined;
  if (!animation) return false;
  scratchSpriteFrameOptions.applyTexture = slot.applyTexture;
  scratchSpriteFrameOptions.assets = slot.assets;
  scratchSpriteFrameOptions.pixelsPerUnit = slot.pixelsPerUnit ?? slot.payload.pixelsPerUnit;
  scratchSpriteFrameOptions.flipX = layer.flipX;
  scratchSpriteFrameOptions.flipY = layer.flipY;
  scratchSpriteFrameOptions.layer = targetLayer;
  try {
    applySpriteAnimationAssetFrame(mesh, animation, layer.normalisedTime, scratchSpriteFrameOptions);
  } finally {
    scratchSpriteFrameOptions.applyTexture = undefined;
    scratchSpriteFrameOptions.assets = undefined;
  }
  return true;
}

function applySpriteLayers(
  scene: SceneAnimHost,
  slotId: number,
  primary: AnimClipLayer,
  secondary: AnimClipLayer | undefined,
): void {
  const slot = scene.getSpriteSlot?.(slotId);
  const batched = slot ? batchedSpriteOf(slot.mesh) : undefined;
  if (!slot || !applySpriteLayer(slot, slot.mesh, primary, "primary")) {
    scene.onMissingClip?.({
      slotId,
      clipName: primary.clipName,
      clipAssetGuid: primary.clipAssetGuid,
      clipKind: "sprite",
    });
    return;
  }
  if (batched) {
    batched.setLayerVisibility("primary", primary.weight);
    const secondaryWeight = secondary && secondary.weight > 0 && applySpriteLayer(slot, slot.mesh, secondary, "secondary")
      ? secondary.weight
      : 0;
    batched.setLayerVisibility("secondary", secondaryWeight);
    return;
  }
  applySpriteVisibility(slot.mesh, primary.weight);
  const overlay = slot.overlayMesh ?? (secondary && secondary.weight > 0 ? slot.ensureOverlayMesh?.() : undefined);
  if (overlay) {
    applySpriteVisibility(
      overlay,
      secondary && applySpriteLayer(slot, overlay, secondary) ? secondary.weight : 0,
    );
  }
}

/** Hides a Sprite left part-way through a fade: the state it blended into shows no frame, so no layer's weight ends it. */
function finishSpriteFade(scene: SceneAnimHost, slotId: number): void {
  const slot = scene.getSpriteSlot?.(slotId);
  if (!slot) return;
  const batched = batchedSpriteOf(slot.mesh);
  if ((batched?.primary.visibility ?? slot.mesh.visibility) >= 1) return;
  if (batched) {
    batched.setLayerVisibility("primary", 0);
    batched.setLayerVisibility("secondary", 0);
    return;
  }
  applySpriteVisibility(slot.mesh, 0);
  if (slot.overlayMesh) applySpriteVisibility(slot.overlayMesh, 0);
}

// Per-call scratch (animState runs per animated actor per tick): the clip
// layers, then each distinct clip once with its frame and summed weight.
// Entries are cleared after each call so no clip outlives its Scene here.
// Not re-entrant; host callbacks only look up or warn.
const poseClips: (PoseClip | undefined)[] = [];
const poseLayers: (AnimClipLayer | undefined)[] = [];
const poseFrames: number[] = [];
const poseWeights: number[] = [];
const poseMasks: (readonly AnimLayerMaskRef[] | undefined)[] = [];
const poseAdditive: (PoseAdditive | undefined)[] = [];
const poseAdditivePool: Array<{ reference: PoseClip | null; frame: number }> = [];
const poseRootLock: (string | undefined)[] = [];
const NO_BLENDS: readonly AnimLayerBlend[] = [];
const NO_MODIFIERS: readonly AnimBoneModifier[] = [];
const scratchLayering: {
  masks: ArrayLike<readonly AnimLayerMaskRef[] | undefined>;
  blends: readonly AnimLayerBlend[];
  modifiers: readonly AnimBoneModifier[];
  additive: ArrayLike<PoseAdditive | undefined>;
  rootLock: ArrayLike<string | undefined>;
} = {
  masks: poseMasks,
  blends: NO_BLENDS,
  modifiers: NO_MODIFIERS,
  additive: poseAdditive,
  rootLock: poseRootLock,
};

function sameAdditive(a: PoseAdditive | undefined, b: PoseAdditive | undefined): boolean {
  if (!a || !b) return a === b;
  return a.reference === b.reference && a.frame === b.frame;
}

function sameMasks(a: readonly AnimLayerMaskRef[] | undefined, b: readonly AnimLayerMaskRef[] | undefined): boolean {
  if (a === b) return true;
  if (!a || !b || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i]!.blend !== b[i]!.blend || a[i]!.input !== b[i]!.input) return false;
  return true;
}

/** The Layered Blend input a layer plays on, or undefined where it is of the pose beneath, or under several blends. */
function branchOf(layer: AnimClipLayer): AnimLayerMaskRef | undefined {
  const { masks } = layer;
  return masks?.length === 1 && masks[0]!.input >= 0 ? masks[0] : undefined;
}

/** Rigs that have shown a pose with every layer's clip there: before that, a slot has no pose of its own to hold. */
const wholePoses = new WeakSet<ReturnType<typeof poseRigFor>>();

/**
 * `blends` while the clips of `waiting` are on their way: each input gives up the share they have of it, which the pose
 * beneath the branch then takes. Clips arrive once, so this may allocate.
 */
function blendsWithoutWaiting(blends: readonly AnimLayerBlend[], layers: readonly AnimClipLayer[], waiting: readonly AnimClipLayer[]): AnimLayerBlend[] {
  return blends.map((blend, b) => ({
    ...blend,
    weights: blend.weights.map((weight, input) => {
      let total = 0;
      let missing = 0;
      for (const layer of layers) {
        const branch = branchOf(layer);
        if (layer.additive || branch?.blend !== b || branch.input !== input) continue;
        total += layer.weight;
        if (waiting.includes(layer)) missing += layer.weight;
      }
      return missing > 0 ? weight * Math.max(0, 1 - missing / total) : weight;
    }),
  }));
}

/**
 * A sprite shows two frames at most: of the frames of three or four states in a mix, the two with the most weight, in
 * list order, sharing the weight of them all. A state that shows no frame keeps its share, so the others fade out.
 */
function heaviestSpritePair(layers: readonly AnimClipLayer[]): AnimClipLayer[] {
  const sprites = layers.filter((layer) => layer.clipKind === "sprite");
  const pair = [...sprites].sort((a, b) => b.weight - a.weight).slice(0, 2);
  const sum = (list: readonly AnimClipLayer[]) => list.reduce((total, layer) => total + layer.weight, 0);
  const scale = sum(sprites) / (sum(pair) || 1);
  return sprites.filter((layer) => pair.includes(layer)).map((layer) => ({ ...layer, weight: layer.weight * scale }));
}

/** The clip's frame at a layer's normalised time (clamped to the clip). */
function clipFrame(clip: PoseClip, normalisedTime: number): number {
  const t = Number.isFinite(normalisedTime) ? Math.min(1, Math.max(0, normalisedTime)) : 0;
  return clip.from + t * Math.max(0, clip.to - clip.from);
}

/**
 * Poses a slot from its animation state: 3D clip layers blend by weight through the slot's pose rig (`applyPose`),
 * and sprite layers bake their frame onto the quad (two frames crossfade through its overlay).
 */
export function applyAnimStateToScene(
  scene: SceneAnimHost,
  command: AnimStateCommand,
): void {
  if (scene.isPhysicsDriven?.(command.slotId)) return;
  const layers = animStateLayers(command);
  let sprites = 0;
  let spritePrimary: AnimClipLayer | undefined;
  let spriteSecondary: AnimClipLayer | undefined;
  let count = 0;
  let additivePoolUsed = 0;
  /**
   * A layer that counts, but whose clip is on its way. Without it the pose would sink toward rest until the clip is
   * there: the slot holds its pose, or on a Layered Blend's branch the pose beneath shows through for as long.
   */
  let waits = false;
  let waitingBranches: AnimClipLayer[] | null = null;
  const slotClips = scene.getPoseClips(command.slotId);
  try {
    for (let i = 0; i < layers.length; i++) {
      const layer = layers[i]!;
      if (layer.clipKind === "sprite") {
        sprites++;
        if (!spritePrimary) spritePrimary = layer;
        else spriteSecondary ??= layer;
        continue;
      }
      // A state with no clip names none: it plays nothing, so its slot rests and nothing is missing.
      if (!layer.clipName && !layer.clipAssetGuid) continue;
      // A slot without its own clip (still loading, or not on its Model) must
      // not play another actor's clip of the same name.
      const clip = findClip(slotClips, layer.clipName, layer.clipAssetGuid);
      if (!clip) {
        const onItsWay = scene.onMissingClip?.({
          slotId: command.slotId,
          clipName: layer.clipName,
          clipAssetGuid: layer.clipAssetGuid,
          clipKind: "animation",
        });
        // An additive layer adds nothing until its clip is there, and the pose beneath plays on.
        if (onItsWay === true && layer.weight > 0 && !layer.additive) {
          if (branchOf(layer)) (waitingBranches ??= []).push(layer);
          else waits = true;
        }
        continue;
      }
      // An additive layer adds its change from its base pose: the rest pose, or its base clip on this slot.
      let additive: PoseAdditive | undefined;
      if (layer.additive) {
        const base = layer.additiveBase;
        const reference = base ? findClip(slotClips, base.clipName, base.clipAssetGuid) ?? null : null;
        if (base && !reference) {
          const onItsWay = scene.onMissingClip?.({ slotId: command.slotId, clipName: base.clipName, clipAssetGuid: base.clipAssetGuid, clipKind: "animation" });
          // Measured from the rest pose instead, its change would be another one.
          if (onItsWay === true) continue;
        }
        let pooled = poseAdditivePool[additivePoolUsed];
        if (!pooled) {
          pooled = { reference: null, frame: 0 };
          poseAdditivePool[additivePoolUsed] = pooled;
        }
        pooled.reference = reference;
        pooled.frame = reference && base ? clipFrame(reference, base.normalisedTime) : 0;
        additivePoolUsed++;
        additive = pooled;
      }
      // Layers playing a clip at the same time (under the same Layered Blend inputs, alike additive or not) play it
      // once with their weights summed; players of a clip at different times each keep theirs.
      let at = -1;
      for (let j = 0; j < count; j++) {
        const known = poseLayers[j]!;
        if (poseClips[j] === clip && known.normalisedTime === layer.normalisedTime && sameMasks(poseMasks[j], layer.masks) && sameAdditive(poseAdditive[j], additive)) {
          at = j;
          break;
        }
      }
      if (at < 0) {
        poseClips[count] = clip;
        poseLayers[count] = layer;
        poseWeights[count] = layer.weight;
        poseMasks[count] = layer.masks;
        poseAdditive[count] = additive;
        poseRootLock[count] = layer.rootMotionBone;
        count++;
        continue;
      }
      poseWeights[at] += layer.weight;
    }
    // What a branch leaves would go to the blends inside it as well as to the pose beneath: hold instead.
    if (waitingBranches && layers.some((layer) => (layer.masks?.length ?? 0) > 1)) {
      waits = true;
      waitingBranches = null;
    }
    const rig = slotClips.length > 0 ? poseRigFor(slotClips) : null;
    // What no layer plays rests.
    if (rig && !(waits && wholePoses.has(rig))) {
      if (!waits) wholePoses.add(rig);
      for (let i = 0; i < count; i++) poseFrames[i] = clipFrame(poseClips[i]!, poseLayers[i]!.normalisedTime);
      // Additive and root motion clips need the layering too.
      let perClip = false;
      for (let i = 0; i < count; i++) perClip ||= poseAdditive[i] !== undefined || poseRootLock[i] !== undefined;
      let layering: PoseLayering | null = null;
      if (command.layerBlends?.length || command.boneModifiers?.length || perClip) {
        const blends = command.layerBlends ?? NO_BLENDS;
        scratchLayering.blends = waitingBranches ? blendsWithoutWaiting(blends, layers, waitingBranches) : blends;
        scratchLayering.modifiers = command.boneModifiers ?? NO_MODIFIERS;
        layering = scratchLayering;
      }
      applyPose(rig, count, poseClips, poseFrames, poseWeights, layering);
    }
  } finally {
    scratchLayering.blends = NO_BLENDS;
    scratchLayering.modifiers = NO_MODIFIERS;
    for (let i = 0; i < additivePoolUsed; i++) poseAdditivePool[i]!.reference = null;
    for (let i = 0; i < count; i++) {
      poseClips[i] = undefined;
      poseLayers[i] = undefined;
      poseMasks[i] = undefined;
      poseAdditive[i] = undefined;
      poseRootLock[i] = undefined;
    }
  }
  if (sprites > 2) [spritePrimary, spriteSecondary] = heaviestSpritePair(layers);
  if (spritePrimary) {
    applySpriteLayers(scene, command.slotId, spritePrimary, spriteSecondary);
  } else if (layers.length === 0) {
    finishSpriteFade(scene, command.slotId);
  }
}

export function sceneAnimHostFromBinding(
  binding: SnapshotSceneBinding,
  options: {
    spritePayloads?: ReadonlyMap<string, SpritePayload>;
    spriteAnimations?: ReadonlyMap<string, SpriteAnimationPayload>;
    applyTexture?: (mesh: Mesh, textureGuid: string | null | undefined) => void;
    onMissingClip?: MissingAnimClipHandler;
  } = {},
): SceneAnimHost {
  let boundSlotId = -1;
  let boundMesh: Mesh | undefined;
  let boundPayload: SpritePayload | undefined;
  const ensureOverlayMesh = (): Mesh => ensurePlaySpriteOverlayMesh(binding, boundSlotId, boundMesh!, boundPayload!);
  const scratchSlot: SpriteAnimSlot = {
    mesh: undefined as unknown as Mesh,
    payload: undefined as unknown as SpritePayload,
    overlayMesh: undefined,
    ensureOverlayMesh,
    assets: binding,
    spriteAnimations: undefined,
    applyTexture: options.applyTexture,
  };
  return {
    isPhysicsDriven: (slotId) => binding.ragdoll?.isDriven(slotId) ?? false,
    getPoseClips: (slotId) => binding.slotPoseClips?.get(slotId) ?? NO_CLIPS,
    getSpriteSlot: (slotId) => {
      const part = animatedSpritePart(binding, slotId);
      const guid = part ? part.meshAssetGuid : binding.meshAssetGuids.get(slotId);
      const mesh = guid ? animatedSpriteMesh(binding, slotId, part) : undefined;
      if (!mesh || !guid || !options.spritePayloads) return undefined;
      const payload = spritePayloadFor(binding, guid, options.spritePayloads);
      if (!payload) return undefined;
      boundSlotId = slotId;
      boundMesh = mesh;
      boundPayload = payload;
      scratchSlot.mesh = mesh;
      scratchSlot.payload = payload;
      scratchSlot.pixelsPerUnit = spritePixelsPerUnit(payload.pixelsPerUnit, binding, binding.isOverlaySlot?.(slotId) === true);
      scratchSlot.overlayMesh = binding.spriteOverlays?.get(slotId);
      scratchSlot.spriteAnimations = options.spriteAnimations ?? binding.spriteAnimations;
      return scratchSlot;
    },
    onMissingClip: options.onMissingClip,
  };
}
