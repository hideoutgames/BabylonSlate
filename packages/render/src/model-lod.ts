import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import { Camera } from "@babylonjs/core/Cameras/camera";
import { Material } from "@babylonjs/core/Materials/material";
import { MultiMaterial } from "@babylonjs/core/Materials/multiMaterial";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { Geometry } from "@babylonjs/core/Meshes/geometry";
import { InstancedMesh } from "@babylonjs/core/Meshes/instancedMesh";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { SubMesh } from "@babylonjs/core/Meshes/subMesh";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import type { Nullable } from "@babylonjs/core/types";
import type { AssetContainer } from "@babylonjs/core/assetContainer";
import type { MeshoptSimplifier as Simplifier } from "meshoptimizer/simplifier";
import { simplifyLevels, type LodLevelIndices, type LodSimplifyInput } from "./model-lod-simplify";
import type { ModelLodWorkerReply, ModelLodWorkerRequest } from "./model-lod.worker";
import { isPoolMember } from "./instance-pool";
import { sceneLodDistanceScale, sceneRenderingSettings } from "./render-settings";
import { sharedVertexBuffer } from "./shared-vertex-buffer";
import { NodeTable } from "./node-table";
import { worldBounds } from "./world-bounds";

/** A mesh drawn on its own is dominated by its draw below this many triangles; simplifying it saves nothing. */
export const AUTO_LOD_MIN_SOURCE_TRIANGLES = 1024;
/** The fewest triangles the simplifier makes a useful level of: a Cube, Wedge or Pyramid has none to spare. */
const AUTO_LOD_MIN_SHARED_TRIANGLES = 32;
/**
 * The triangles a lighter mesh's instances must draw together for its levels to pay: a level about halves them, and
 * costs a pool group one more draw in each pass.
 */
const AUTO_LOD_MIN_BATCH_TRIANGLES = 32_768;
/** Screen-size band that keeps a mesh on its current level near a threshold. */
const AUTO_LOD_HYSTERESIS = 0.1;
/** Keep each main-thread fallback step short so views keep presenting frames. */
const AUTO_LOD_YIELD_MS = 8;
/** A stuck worker falls back to the main thread instead of holding model loads. */
const AUTO_LOD_WORKER_TIMEOUT_MS = 30_000;
/**
 * Generated levels are shared by every Scene (editor, Play, previews). Models
 * a Scene still uses stay cached, plus this many recently released ones.
 */
const AUTO_LOD_CACHED_MODELS = 32;

type LodSubMesh = {
  materialIndex: number;
  verticesStart: number;
  verticesCount: number;
  indexStart: number;
  indexCount: number;
};

/** CPU level data; identical for every Scene that loads the same model bytes. */
type LodLevelData = {
  /** Babylon screen-coverage threshold with the viewport aspect normalized to 1. */
  coverage: number;
  indices: Uint16Array | Uint32Array;
  subMeshes: LodSubMesh[];
  triangles: number;
};
type MeshLevels = { vertexCount: number; indexCount: number; levels: LodLevelData[] };
type ModelLevels = Map<number, MeshLevels>;

/** A level as used by one Scene: shared CPU data plus that Scene's Geometry. */
type SceneLevel = { data: LodLevelData; geometry?: Geometry };

/** Generated index-only levels for one decoded model container in one Scene. */
export interface ModelLodSet {
  /** Levels for a container mesh; actor clones resolve through `Mesh.source`. */
  levelsFor(source: Mesh | null | undefined): readonly SceneLevel[] | undefined;
  /** Index bytes held by every generated level, for geometry accounting. */
  readonly indexBytes: number;
  dispose(): void;
}

/** Babylon's screen coverage for a projected screen size on a square viewport. */
function autoLodCoverage(screenSize: number): number {
  return (Math.PI / 4) * screenSize * screenSize;
}

let simplifierLoad: Promise<typeof Simplifier | null> | undefined;

function loadSimplifier(): Promise<typeof Simplifier | null> {
  simplifierLoad ??= import("meshoptimizer/simplifier")
    .then(async ({ MeshoptSimplifier }) => {
      if (!MeshoptSimplifier.supported) throw new Error("WebAssembly is unavailable");
      await MeshoptSimplifier.ready;
      return MeshoptSimplifier;
    })
    .catch((error: unknown) => {
      console.warn(`[render] Automatic LOD is unavailable; models render at full detail: ${String(error)}`);
      return null;
    });
  return simplifierLoad;
}

function materialsOf(material: Material | null): Material[] {
  if (!material) return [];
  if (material instanceof MultiMaterial) return material.subMaterials.filter((entry): entry is Material => entry !== null);
  return [material];
}

/** Indexed meshes that Babylon draws through their own LOD list. */
function drawsOwnLevels(mesh: AbstractMesh): mesh is Mesh {
  if (!(mesh instanceof Mesh) || mesh.isUnIndexed || !mesh.geometry || mesh.hasThinInstances) return false;
  // Babylon selects LODs for glTF instances without the Scene selector.
  if (mesh.instances.length > 0) return false;
  // CPU skinning rewrites the position buffer that levels share.
  return !(mesh.skeleton && !mesh.computeBonesUsingShaders);
}

/**
 * Whether a mesh of `triangles`, too light for levels on its own, gets them because `instances` of it draw together
 * (foliage of one Model, a pool group). A denser mesh has its levels whatever its count.
 */
export function sharedLevelsPay(triangles: number, instances: number): boolean {
  return lightMesh(triangles) && triangles * instances >= AUTO_LOD_MIN_BATCH_TRIANGLES;
}

function lightMesh(triangles: number): boolean {
  return triangles >= AUTO_LOD_MIN_SHARED_TRIANGLES && triangles < AUTO_LOD_MIN_SOURCE_TRIANGLES;
}

/** Triangle-list model meshes worth simplifying: the dense ones, or the `light` ones many instances share. */
function eligible(mesh: AbstractMesh, light: boolean): mesh is Mesh {
  if (!drawsOwnLevels(mesh)) return false;
  if (materialsOf(mesh.material).some((material) => material.fillMode !== Material.TriangleFillMode)) return false;
  const triangles = mesh.getTotalIndices() / 3;
  return light ? lightMesh(triangles) : triangles >= AUTO_LOD_MIN_SOURCE_TRIANGLES;
}

type PreparedMesh = {
  index: number;
  input: LodSimplifyInput;
  vertexCount: number;
  indexCount: number;
  wideIndices: boolean;
  subMeshes: Omit<LodSubMesh, "indexStart" | "indexCount">[];
};

/** Copy one mesh's vertex streams and submesh index ranges out of Babylon. */
function prepareMesh(mesh: Mesh, index: number, alone: boolean): PreparedMesh | null {
  const positions = mesh.getVerticesData(VertexBuffer.PositionKind);
  const indices = mesh.getIndices();
  const vertexCount = mesh.getTotalVertices();
  if (!positions || !indices || vertexCount === 0 || !mesh.subMeshes?.length) return null;
  const normals = mesh.getVerticesData(VertexBuffer.NormalKind);
  const uvs = mesh.getVerticesData(VertexBuffer.UVKind);
  return {
    index,
    vertexCount,
    indexCount: mesh.getTotalIndices(),
    // Matching the source index width keeps material defines identical.
    wideIndices: vertexCount > 0xffff || mesh.geometry!.getIndexBuffer()?.is32Bits === true,
    subMeshes: mesh.subMeshes.map((subMesh) => ({
      materialIndex: subMesh.materialIndex,
      verticesStart: subMesh.verticesStart,
      verticesCount: subMesh.verticesCount,
    })),
    input: {
      positions: new Float32Array(positions),
      normals: normals ? new Float32Array(normals) : null,
      uvs: uvs ? new Float32Array(uvs) : null,
      ranges: mesh.subMeshes.map((subMesh) =>
        Uint32Array.from(indices.slice(subMesh.indexStart, subMesh.indexStart + subMesh.indexCount))),
      deforming: Boolean(mesh.skeleton || mesh.morphTargetManager),
      alone,
    },
  };
}

/** Concatenate a level's submesh ranges into one index buffer. */
function levelData(prepared: PreparedMesh, level: LodLevelIndices): LodLevelData {
  const count = level.ranges.reduce((total, range) => total + range.length, 0);
  const indices = prepared.wideIndices ? new Uint32Array(count) : new Uint16Array(count);
  const subMeshes: LodSubMesh[] = [];
  let indexStart = 0;
  for (const [part, range] of level.ranges.entries()) {
    indices.set(range, indexStart);
    subMeshes.push({ ...prepared.subMeshes[part]!, indexStart, indexCount: range.length });
    indexStart += range.length;
  }
  return { coverage: autoLodCoverage(level.screenSize), indices, subMeshes, triangles: level.triangles };
}

/**
 * Runs `work` under the native-preparation admission a model's level
 * generation needs (its vertex copies and simplification), or directly.
 */
export type ModelLodAdmission = <T>(work: () => Promise<T>) => Promise<T>;

let lodTurns: Promise<unknown> = Promise.resolve();
let queuedTurns = 0;
let lodWorker: Worker | null = null;

function releaseWorker(): void {
  lodWorker?.terminate();
  lodWorker = null;
}

/**
 * Models generate levels one at a time, in a shared worker that exits when the
 * line drains, returning the simplifier's heap, or after any failure. A model
 * takes its admission and copies its vertex streams only in its own turn, so
 * one waiting in line holds neither memory nor a preparation slot.
 */
function inLodTurn<T>(work: () => Promise<T>): Promise<T> {
  queuedTurns++;
  const turn = lodTurns.then(work).finally(() => {
    if (--queuedTurns === 0) releaseWorker();
  });
  lodTurns = turn.catch(() => {});
  return turn;
}

function simplifyInWorker(meshes: LodSimplifyInput[]): Promise<LodLevelIndices[][]> {
  return new Promise<LodLevelIndices[][]>((resolve, reject) => {
    const worker = lodWorker ??= new Worker(new URL("./model-lod.worker.ts", import.meta.url), { type: "module" });
    const finish = (settle: () => void, failed: boolean) => {
      clearTimeout(timeout);
      worker.onmessage = worker.onerror = worker.onmessageerror = null;
      if (failed) releaseWorker();
      settle();
    };
    const fail = (message: string) => finish(() => reject(new Error(message)), true);
    const timeout = setTimeout(() => fail("timed out"), AUTO_LOD_WORKER_TIMEOUT_MS);
    worker.onmessage = (event: MessageEvent<ModelLodWorkerReply>) => {
      const reply = event.data;
      if ("error" in reply) fail(reply.error);
      else finish(() => resolve(reply.levels), false);
    };
    worker.onerror = (event) => fail(event.message || "worker failed");
    worker.onmessageerror = () => fail("invalid worker reply");
    // Structured cloning leaves these inputs intact for the main-thread fallback.
    worker.postMessage({ meshes } satisfies ModelLodWorkerRequest);
  });
}

const yieldToFrames = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

async function simplifyMeshes(meshes: LodSimplifyInput[]): Promise<LodLevelIndices[][]> {
  if (typeof Worker !== "undefined") {
    try {
      return await simplifyInWorker(meshes);
    } catch (error) {
      console.warn(`[render] Automatic LOD worker failed; simplifying on the main thread: ${String(error)}`);
    }
  }
  const simplifier = await loadSimplifier();
  if (!simplifier) return meshes.map(() => []);
  const results: LodLevelIndices[][] = [];
  let sliceStart = performance.now();
  for (const mesh of meshes) {
    if (performance.now() - sliceStart > AUTO_LOD_YIELD_MS) {
      await yieldToFrames();
      sliceStart = performance.now();
    }
    try {
      results.push(simplifyLevels(simplifier, mesh));
    } catch (error) {
      console.warn(`[render] Automatic LOD skipped a mesh: ${String(error)}`);
      results.push([]);
    }
  }
  return results;
}

async function generateLevels(prepared: PreparedMesh[]): Promise<ModelLevels> {
  const results = await simplifyMeshes(prepared.map((mesh) => mesh.input));
  const models: ModelLevels = new Map();
  for (const [position, mesh] of prepared.entries()) {
    const levels = results[position] ?? [];
    if (levels.length) models.set(mesh.index, {
      vertexCount: mesh.vertexCount,
      indexCount: mesh.indexCount,
      levels: levels.map((level) => levelData(mesh, level)),
    });
  }
  return models;
}

type CachedModel = { key: string; levels: Promise<ModelLevels>; users: number };
/** Least recently used first. */
const generatedModels = new Map<string, CachedModel>();

function touchModel(cached: CachedModel): void {
  if (generatedModels.get(cached.key) !== cached) return;
  generatedModels.delete(cached.key);
  generatedModels.set(cached.key, cached);
}

/** The cached generation for `key`, now used once more. */
function takeCachedModel(key: string): CachedModel | undefined {
  const cached = generatedModels.get(key);
  if (!cached) return undefined;
  cached.users++;
  touchModel(cached);
  return cached;
}

function cacheModel(key: string, levels: Promise<ModelLevels>): CachedModel {
  const created: CachedModel = { key, levels, users: 1 };
  levels.catch(() => {
    if (generatedModels.get(key) === created) generatedModels.delete(key);
  });
  generatedModels.set(key, created);
  return created;
}

function releaseModel(cached: CachedModel): void {
  if (--cached.users > 0) return;
  touchModel(cached);
  let unused = 0;
  for (const entry of generatedModels.values()) if (!entry.users) unused++;
  for (const [key, entry] of generatedModels) {
    if (unused <= AUTO_LOD_CACHED_MODELS) break;
    if (entry.users) continue;
    generatedModels.delete(key);
    unused--;
  }
}

/**
 * Simplify every eligible mesh of a decoded model. Levels are index buffers
 * over the source vertices, so skinning, morph targets, tangents and extra UV
 * sets stay valid. `cacheKey` identifies the model bytes, so other Scenes that
 * load the same model reuse the generated indices, waiting for a generation in
 * progress without a turn or admission of their own. `admit` wraps the work of
 * the model's turn. `light` simplifies the meshes too light for levels on their
 * own instead, for a model whose instances share them (`sharedLevelsPay`).
 */
export async function generateModelLods(
  container: Pick<AssetContainer, "meshes">,
  assertCurrent: () => void = () => {},
  cacheKey?: string,
  admit: ModelLodAdmission = (work) => work(),
  light = false,
): Promise<ModelLodSet> {
  const candidates = container.meshes.flatMap((mesh, index) => eligible(mesh, light) ? [{ mesh, index }] : []);
  const alone = container.meshes.filter((mesh) => mesh.getTotalVertices() > 0).length === 1;
  if (cacheKey && light) cacheKey = `${cacheKey}:light`;
  let models: ModelLevels = new Map();
  let cached: CachedModel | undefined;
  // Low-poly models never load the simplifier.
  if (candidates.length) {
    try {
      cached = cacheKey ? takeCachedModel(cacheKey) : undefined;
      models = await (cached?.levels ?? inLodTurn(async () => {
        assertCurrent();
        // Another Scene may have generated these levels while this one waited.
        cached = cacheKey ? takeCachedModel(cacheKey) : undefined;
        if (cached) return cached.levels;
        return admit(async () => {
          const levels = generateLevels(candidates.flatMap(({ mesh, index }) => prepareMesh(mesh, index, alone) ?? []));
          if (cacheKey) cached = cacheModel(cacheKey, levels);
          return levels;
        });
      }));
      assertCurrent();
    } catch (error) {
      if (cached) releaseModel(cached);
      throw error;
    }
  }
  const records = new Map<Mesh, SceneLevel[]>();
  let indexBytes = 0;
  for (const { mesh, index } of candidates) {
    const model = models.get(index);
    // A cached entry must describe this mesh's actual loaded buffers.
    if (!model || model.vertexCount !== mesh.getTotalVertices() || model.indexCount !== mesh.getTotalIndices()) continue;
    records.set(mesh, model.levels.map((data) => ({ data })));
    for (const level of model.levels) indexBytes += level.indices.byteLength;
  }
  let disposed = false;
  return {
    levelsFor: (source) => (source ? records.get(source) : undefined),
    indexBytes,
    dispose() {
      if (disposed) return;
      disposed = true;
      if (cached) releaseModel(cached);
      for (const levels of records.values()) {
        for (const level of levels) {
          if (level.geometry && !level.geometry.isDisposed()) level.geometry.dispose();
          level.geometry = undefined;
        }
      }
      records.clear();
    },
  };
}

/**
 * One Geometry per level shared by every actor in the Scene. It is released
 * with its last LOD mesh and rebuilt from the retained indices by the next.
 */
function levelGeometry(source: Mesh, level: SceneLevel, index: number): Geometry {
  if (level.geometry && !level.geometry.isDisposed()) return level.geometry;
  const sourceGeometry = source.geometry!;
  const total = sourceGeometry.getTotalVertices();
  const geometry = new Geometry(`${source.name} LOD${index + 1}`, source.getScene(), undefined, false, null, total);
  const buffers = sourceGeometry.getVertexBuffers() ?? {};
  for (const kind of Object.keys(buffers)) geometry.setVerticesBuffer(sharedVertexBuffer(buffers[kind]!), total);
  geometry.setIndices(level.data.indices, total, false);
  level.geometry = geometry;
  return geometry;
}

type LodBinding = {
  master: Mesh;
  levels: { mesh: Mesh; coverage: number; triangles: number }[];
  /** Level last selected per camera, for hysteresis. */
  current: WeakMap<Camera, number>;
  /** A pooled primitive's levels, or a light mesh's, which draws its source while `gpudebug sharedlevels` is off. */
  shared: boolean;
};

type SceneLods = {
  bindings: Set<LodBinding>;
  masters: WeakMap<AbstractMesh, LodBinding>;
  /** The level each pool member draws (`memberLevel`). */
  members: NodeTable<MemberLevel>;
};

const sceneLods = new WeakMap<Scene, SceneLods>();
/** Each pool member's last selected level per camera, for hysteresis (the master's own is `LodBinding.current`). */
const memberLevels = new WeakMap<AbstractMesh, WeakMap<Camera, number>>();
/** The levels of a member no camera has drawn yet (never written). */
const NO_LEVELS = new WeakMap<Camera, number>();
/** Render state Babylon reads from the drawn LOD mesh rather than its master. */
function mirrorLodState(master: Mesh, lod: Mesh): void {
  if (lod.material !== master.material) lod.material = master.material;
  if (lod.receiveShadows !== master.receiveShadows) lod.receiveShadows = master.receiveShadows;
  if (lod.renderingGroupId !== master.renderingGroupId) lod.renderingGroupId = master.renderingGroupId;
  if (lod.alphaIndex !== master.alphaIndex) lod.alphaIndex = master.alphaIndex;
  if (lod.visibility !== master.visibility) lod.visibility = master.visibility;
  // A pool group's source is hidden, and so are its levels: they draw its members, never themselves.
  if (lod.isVisible !== master.isVisible) lod.isVisible = master.isVisible;
  if (lod.layerMask !== master.layerMask) lod.layerMask = master.layerMask;
  if (lod.sideOrientation !== master.sideOrientation) lod.sideOrientation = master.sideOrientation;
  if (lod.skeleton !== master.skeleton) lod.skeleton = master.skeleton;
  if (lod.morphTargetManager !== master.morphTargetManager) lod.morphTargetManager = master.morphTargetManager;
  // Blocked meshes skip world-matrix evaluation; the NONUNIFORMSCALING define
  // follows the master through the level's parent link.
  if (lod.nonUniformScaling !== master.nonUniformScaling) lod.computeWorldMatrix(true);
}

/** Babylon screen coverage of a bounding sphere centred on (`x`, `y`, `z`), independent of the bound render target. */
export function autoLodScreenCoverage(radius: number, x: number, y: number, z: number, camera: Camera): number {
  if (radius <= 0) return 0;
  if (camera.mode === Camera.ORTHOGRAPHIC_CAMERA) {
    const half = camera.getEngine().getRenderHeight(true) / 2;
    const height = (camera.orthoTop ?? half) - (camera.orthoBottom ?? -half);
    return height > 0 ? (Math.PI * radius * radius) / (height * height) : Infinity;
  }
  // Runs per master mesh and render pass, so it must not allocate.
  const eye = camera.globalPosition, dx = x - eye.x, dy = y - eye.y, dz = z - eye.z;
  const distance = Math.sqrt(dx * dx + dy * dy + dz * dz);
  if (distance <= radius) return Infinity;
  const tangent = Math.tan(camera.fov / 2);
  return (Math.PI * radius * radius) / (4 * distance * distance * tangent * tangent);
}

/** The level of `levels`, finest first (0: the source), for a screen `coverage`; `previous` holds near a threshold. */
export function levelForCoverage(levels: readonly { coverage: number }[], coverage: number, previous: number | undefined): number {
  if (previous === undefined) {
    let level = 0;
    while (level < levels.length && coverage < levels[level]!.coverage) level++;
    return level;
  }
  const coarser = (1 - AUTO_LOD_HYSTERESIS) ** 2;
  const finer = (1 + AUTO_LOD_HYSTERESIS) ** 2;
  let level = Math.min(previous, levels.length);
  while (level < levels.length && coverage < levels[level]!.coverage * coarser) level++;
  while (level > 0 && coverage > levels[level - 1]!.coverage * finer) level--;
  return level;
}

/**
 * The level `binding` draws for `subject` (its master, or a pool member drawing in the master's batch, measured by
 * its own bounds) from `camera`, with hysteresis kept in `current`.
 */
function selectLevel(binding: LodBinding, camera: Camera, commit: boolean, subject: AbstractMesh = binding.master,
  current: WeakMap<Camera, number> = binding.current): number {
  const scene = binding.master.getScene();
  // A Scene's own Geometry quality: SceneLayers keep full detail (`pinFullRenderQuality`).
  const settings = sceneRenderingSettings(scene);
  if (!settings.autoLod || (binding.shared && settings.comparisons.has("sharedlevels"))) {
    if (commit) current.delete(camera);
    return 0;
  }
  const scale = sceneLodDistanceScale(scene, camera);
  // The bounds of a mesh that moved are read without bringing its whole bounding info up to date.
  const bounds = worldBounds(subject);
  let screen: number;
  if (bounds) screen = autoLodScreenCoverage(bounds[9]!, bounds[6]!, bounds[7]!, bounds[8]!, camera);
  else {
    const { radiusWorld, centerWorld } = subject.getBoundingInfo().boundingSphere;
    screen = autoLodScreenCoverage(radiusWorld, centerWorld.x, centerWorld.y, centerWorld.z, camera);
  }
  const coverage = screen * scale * scale;
  const level = levelForCoverage(binding.levels, coverage, current.get(camera));
  if (commit) current.set(camera, level);
  return level;
}

/** What a camera's levels follow from besides each mesh's bounds; `stamp` is another whenever any of it is. */
export interface AutoLodView {
  readonly camera: Camera;
  stamp: number;
  /** Levels selected from it so far; a kept one is not selected again. */
  selections: number;
}
type ViewInputs = AutoLodView & { x: number; y: number; z: number; lens: number; scale: number };
const lodViews = new WeakMap<Camera, ViewInputs>();
let viewStamps = 0;

/** `camera`'s view as its levels read it now. */
export function autoLodView(camera: Camera): AutoLodView {
  let view = lodViews.get(camera);
  if (!view) lodViews.set(camera, (view = { camera, stamp: 0, selections: 0, x: NaN, y: NaN, z: NaN, lens: NaN, scale: NaN }));
  const { x, y, z } = camera.globalPosition;
  const settings = sceneRenderingSettings(camera.getScene());
  // Negative while `gpudebug sharedlevels` is off: another view to every member's kept level.
  const distance = sceneLodDistanceScale(camera.getScene(), camera);
  const scale = !settings.autoLod ? 0 : settings.comparisons.has("sharedlevels") ? -distance : distance;
  const lens = autoLodLens(camera);
  if (view.x !== x || view.y !== y || view.z !== z || view.lens !== lens || view.scale !== scale) {
    view.x = x; view.y = y; view.z = z; view.lens = lens; view.scale = scale;
    view.stamp = ++viewStamps;
  }
  return view;
}

/** What a camera's coverage follows from besides its place: its field of view, or, below zero, its orthographic height. */
export function autoLodLens(camera: Camera): number {
  if (camera.mode !== Camera.ORTHOGRAPHIC_CAMERA) return camera.fov;
  const half = camera.getEngine().getRenderHeight(true) / 2;
  return -((camera.orthoTop ?? half) - (camera.orthoBottom ?? -half));
}

/**
 * The level pool member `member` was last given, for a view, a world matrix and a source: another of any selects again.
 * One record per member, kept beside it: a field on the mesh would give levelled meshes another shape than the rest.
 */
export interface MemberLevel {
  readonly member: InstancedMesh;
  view: AutoLodView | null;
  stamp: number;
  matrix: number;
  binding: LodBinding | null;
  level: number;
  drawn: Mesh;
}

const worldFlag = (mesh: AbstractMesh): number => (mesh as unknown as { _worldMatrix: { updateFlag: number } })._worldMatrix.updateFlag;

/** The record of the level `member`, whose source has automatic levels, draws; nothing is selected yet for a new one. */
export function memberLevel(member: InstancedMesh): MemberLevel {
  const { members } = lodsFor(member.getScene()), record = members.get(member);
  return record?.member === member ? record : keepMember(members, member);
}

/** Apart from `memberLevel`, which each pass asks of every member: what a closure here captures is allocated at every call. */
function keepMember(members: NodeTable<MemberLevel>, member: InstancedMesh): MemberLevel {
  const record: MemberLevel = { member, view: null, stamp: 0, matrix: 0, binding: null, level: 0, drawn: member.sourceMesh };
  members.set(member, record);
  member.onDisposeObservable.addOnce(() => { if (members.get(member) === record) members.set(member, undefined); });
  return record;
}

/** Selects the level `record`'s member, of `binding`'s group, draws from `view`, and keeps it. */
function selectMember(binding: LodBinding, record: MemberLevel, view: AutoLodView): Mesh {
  const { member } = record;
  let current = memberLevels.get(member);
  if (!current) memberLevels.set(member, (current = new WeakMap()));
  const level = selectLevel(binding, view.camera, true, member, current);
  view.selections++;
  record.view = view;
  record.stamp = view.stamp;
  record.matrix = worldFlag(member);
  record.binding = binding;
  record.level = level;
  return (record.drawn = level === 0 ? binding.master : binding.levels[level - 1]!.mesh);
}

/** Whether `record` still says what its member draws from `view`: it, the view and its source are as they were. */
function levelStands(record: MemberLevel, view: AutoLodView): boolean {
  return record.view === view && record.stamp === view.stamp && record.matrix === worldFlag(record.member) &&
    record.binding!.master === record.member.sourceMesh;
}

/**
 * The mesh `record`'s member draws through from `view`: what the Scene selector gives, selected again only when the
 * member, the view or the member's group changed. `fresh` selects anyway.
 */
export function memberLevelMesh(record: MemberLevel, view: AutoLodView, fresh = false): Mesh {
  return !fresh && levelStands(record, view) ? record.drawn : selectMember(bindingOf(record.member)!, record, view);
}

const autoLodSelectors = new WeakSet<object>();

/**
 * Whether `selector` is automatic LOD's Scene selector: it draws a mesh that is no master and no master's pool member
 * as Babylon's `getLOD` would (every master has Babylon LOD levels, `addLODLevel`).
 */
export function isAutoLodSelector(selector: unknown): boolean {
  return typeof selector === "function" && autoLodSelectors.has(selector);
}

function lodsFor(scene: Scene): SceneLods {
  return sceneLods.get(scene) ?? keepLods(scene);
}

/** Apart from `lodsFor`, which each pass asks for every member: what a closure here captures is allocated at every call. */
function keepLods(scene: Scene): SceneLods {
  const state: SceneLods = { bindings: new Set(), masters: new WeakMap(), members: new NodeTable() };
  sceneLods.set(scene, state);
  // Babylon consults the Scene selector in direct Scene.render calls and in
  // every ObjectRenderer pass (FrameGraph, shadow maps, outline masks).
  const selector = (mesh: AbstractMesh, camera: Camera): Nullable<AbstractMesh> => {
    const binding = state.masters.get(mesh);
    if (!binding && mesh instanceof InstancedMesh) {
      // A pool member draws in the batch of the level chosen for its own bounds, which Babylon reads from it.
      const source = state.masters.get(mesh.sourceMesh);
      if (!source) return mesh.getLOD(camera);
      const drawn = selectMember(source, memberLevel(mesh), autoLodView(camera));
      (mesh as unknown as { _currentLOD: AbstractMesh })._currentLOD = drawn;
      return drawn;
    }
    if (!binding) return mesh.getLOD(camera);
    const level = selectLevel(binding, camera, true);
    if (level === 0) return binding.master;
    const lod = binding.levels[level - 1]!.mesh;
    // Mesh.getLOD refreshes a level's submesh bounds for submesh culling.
    if (lod.subMeshes.length > 1) {
      const world = binding.master.getWorldMatrix();
      for (const subMesh of lod.subMeshes) subMesh.updateBoundingInfo(world);
    }
    return lod;
  };
  autoLodSelectors.add(selector);
  scene.customLODSelector = selector;
  const mirror = scene.onBeforeRenderObservable.add(() => {
    for (const binding of state.bindings) {
      for (const level of binding.levels) mirrorLodState(binding.master, level.mesh);
    }
  });
  scene.onDisposeObservable.addOnce(() => {
    scene.onBeforeRenderObservable.remove(mirror);
    state.bindings.clear();
    sceneLods.delete(scene);
  });
  return state;
}

/** The binding whose levels `mesh` draws: its own, or, for a pool member, its group source's. */
function bindingOf(mesh: AbstractMesh): LodBinding | undefined {
  const source = mesh instanceof InstancedMesh ? mesh.sourceMesh : mesh;
  // Asked of every shadow caster each frame: every master has Babylon levels, and most meshes have none.
  if (!(source instanceof Mesh) || !source.hasLODLevels) return undefined;
  return sceneLods.get(source.getScene())?.masters.get(source);
}

/**
 * Whether automatic LOD chooses the level `mesh` draws: a master, whose levels it attached, or a pool member, which
 * draws a level of its group's source chosen for its own bounds.
 */
export function isAutoLodMaster(mesh: AbstractMesh): boolean {
  return bindingOf(mesh) !== undefined;
}

/**
 * The level the Scene selector will draw for this camera, without advancing
 * its hysteresis. 0 is the master (a pool member's source); undefined for meshes without automatic LOD.
 */
export function peekAutoLodLevel(mesh: AbstractMesh, camera: Camera | null): number | undefined {
  const binding = bindingOf(mesh);
  if (!binding) return undefined;
  if (!camera) return 0;
  if (mesh === binding.master) return selectLevel(binding, camera, false);
  const record = memberLevel(mesh as InstancedMesh);
  return levelStands(record, autoLodView(camera)) ? record.level
    : selectLevel(binding, camera, false, mesh, memberLevels.get(mesh) ?? NO_LEVELS);
}

/** The mesh that holds `level` (`peekAutoLodLevel`) of `mesh`: its master for 0 and for a level it does not have. */
export function autoLodLevelMesh(mesh: AbstractMesh, level: number): Mesh | undefined {
  const binding = bindingOf(mesh);
  return binding && (binding.levels[level - 1]?.mesh ?? binding.master);
}

/** Scene meshes other than automatic LOD levels, which draw in place of their master. */
export function liveMeshCount(scene: Scene): number {
  let count = 0;
  for (const mesh of scene.meshes) if (!mesh.isBlocked) count++;
  return count;
}

/** Automatic LOD summary for this Scene's active camera. */
export function autoLodDiagnostics(scene: Scene): { meshes: number; reduced: number; trianglesSaved: number } {
  const lods = sceneLods.get(scene);
  let meshes = 0;
  let reduced = 0;
  let trianglesSaved = 0;
  if (!lods) return { meshes, reduced, trianglesSaved };
  for (const binding of lods.bindings) {
    // A pool group's source is hidden: its members draw.
    for (const mesh of [binding.master, ...binding.master.instances]) {
      if (!mesh.isEnabled() || !mesh.isVisible) continue;
      meshes++;
      const level = peekAutoLodLevel(mesh, scene.activeCamera) ?? 0;
      if (level === 0) continue;
      reduced++;
      trianglesSaved += binding.master.getTotalIndices() / 3 - binding.levels[level - 1]!.triangles;
    }
  }
  return { meshes, reduced, trianglesSaved };
}

/**
 * Attach generated levels to one actor's cloned meshes. LOD meshes are
 * children of their master, so actor disposal releases them, and they never
 * render on their own: Babylon skips meshes that are another mesh's level.
 */
export function attachModelLods(root: TransformNode, lods: ModelLodSet): number {
  let attached = 0;
  for (const mesh of root.getChildMeshes()) {
    // A pooled leaf draws in its group's batch: the group's source carries the levels, once, for all its members
    // (the Scene selector picks each member's own).
    const pooled = isPoolMember(mesh);
    const master = pooled ? mesh.sourceMesh : mesh;
    if (!(master instanceof Mesh) || master.isBlocked || master.hasLODLevels) continue;
    const levels = lods.levelsFor(master.source);
    // Levels are triangle lists over the source; a wireframe or point material
    // on this actor draws them through Babylon's own topology conversion.
    if (!levels?.length || master.geometry !== master.source!.geometry || !(pooled || drawsOwnLevels(master))) continue;
    // A source built later for the same container mesh (another group of its geometry) takes them as it is built.
    if (pooled) templateLevels.set(master.source!, levels);
    attachLevels(master, levels);
    attached++;
  }
  return attached;
}

/** The levels of each container mesh some pool source drew, for the group sources built from it afterwards. */
const templateLevels = new WeakMap<Mesh, readonly SceneLevel[]>();
/** The pooled primitives among them (`LodBinding.shared`). */
const sharedTemplates = new WeakSet<Mesh>();

/**
 * Gives a pool group's new `source`, built from container mesh `template`, the levels a source of the same mesh was
 * given (`attachModelLods`), so a member moving to another group of its geometry keeps drawing at its level.
 */
export function attachTemplateLods(source: Mesh, template: Mesh): void {
  const levels = templateLevels.get(template);
  if (levels && !source.hasLODLevels) attachLevels(source, levels, sharedTemplates.has(template));
}

/**
 * Records `lods`' levels of the pool template `template`, for the group sources built from it afterwards
 * (`attachTemplateLods`), and gives them to `sources`, those built already. False when it has none.
 */
export function provideTemplateLods(template: Mesh, lods: ModelLodSet, sources: Iterable<Mesh>): boolean {
  const levels = lods.levelsFor(template);
  if (!levels?.length) return false;
  templateLevels.set(template, levels);
  sharedTemplates.add(template);
  for (const source of sources) if (!source.isDisposed()) attachTemplateLods(source, template);
  return true;
}

/**
 * Gives the busy group sources of a pool geometry too light for levels on its own (`template`) the levels `request`
 * generates, once some group needs them. Returns what to call with a group's source whenever a member joins it
 * (`InstanceGeometry.joined`): a group whose members pay for the levels (`sharedLevelsPay`) gets them, and keeps them.
 */
export function levelBusyGroups(template: Mesh, request: () => Promise<ModelLodSet | null>): (source: Mesh) => void {
  const triangles = template.getTotalIndices() / 3;
  const waiting = new Set<Mesh>();
  let levels: readonly SceneLevel[] | undefined;
  let requested = false;
  const give = (source: Mesh) => {
    if (levels?.length && !source.isDisposed() && !source.hasLODLevels) attachLevels(source, levels, true);
  };
  return (source) => {
    if (source.hasLODLevels || !sharedLevelsPay(triangles, source.instances.length)) return;
    if (levels) return give(source);
    waiting.add(source);
    if (requested) return;
    requested = true;
    void request().then((lods) => {
      levels = lods?.levelsFor(template) ?? [];
    }, (error: unknown) => {
      levels = [];
      if (!template.isDisposed()) console.warn(`[render] ${template.name} draws at full detail: ${String(error)}`);
    }).then(() => {
      for (const each of waiting) give(each);
      waiting.clear();
    });
  };
}

/**
 * A level's readiness, asked for the variant it draws: instanced where its master is an instanced source. Babylon's
 * `Mesh.isReady` asks its levels too, but hands them whether it is instanced as `completeCheck`, and a level has no
 * instance of its own: it would ask for the plain variant, which no pass draws, and leave it on the sub-mesh. The next
 * draw then asks for the instanced one again, and while that compiles Babylon draws the batch with the plain one it finds.
 */
function levelIsReady(this: Mesh, completeCheck = false): boolean {
  const master = this.parent;
  return Mesh.prototype.isReady.call(this, completeCheck, master instanceof Mesh && master.instances.length > 0);
}

/** Gives `master` its generated `levels`, children it releases, which the Scene selector draws in its place. */
function attachLevels(master: Mesh, levels: readonly SceneLevel[], shared = false): void {
  const scene = master.getScene();
  const state = lodsFor(scene);
  const binding: LodBinding = { master, levels: [], current: new WeakMap(), shared };
  master.useLODScreenCoverage = true;
  for (const [index, level] of levels.entries()) {
    const lod = new Mesh(`${master.name} LOD${index + 1}`, scene);
    levelGeometry(master, level, index).applyToMesh(lod);
    lod.subMeshes = [];
    for (const part of level.data.subMeshes)
      new SubMesh(part.materialIndex, part.verticesStart, part.verticesCount, part.indexStart, part.indexCount, lod);
    lod.parent = master;
    lod.isReady = levelIsReady;
    lod.isPickable = false;
    lod.hasVertexAlpha = master.hasVertexAlpha;
    lod.useVertexColors = master.useVertexColors;
    lod.numBoneInfluencers = master.numBoneInfluencers;
    lod.computeBonesUsingShaders = master.computeBonesUsingShaders;
    lod.computeWorldMatrix(true);
    mirrorLodState(master, lod);
    if (master.skeleton?.needInitialSkinMatrix) lod.updatePoseMatrix(master.getPoseMatrix());
    master.addLODLevel(level.data.coverage, lod);
    binding.levels.push({ mesh: lod, coverage: level.data.coverage, triangles: level.data.triangles });
  }
  // Material swaps reach every level before the next readiness probe.
  master.onMaterialChangedObservable.add(() => {
    for (const level of binding.levels) level.mesh.material = master.material;
  });
  master.onDisposeObservable.addOnce(() => {
    state.bindings.delete(binding);
    state.masters.delete(master);
    for (const level of binding.levels) if (!level.mesh.isDisposed()) level.mesh.dispose();
  });
  state.bindings.add(binding);
  state.masters.set(master, binding);
}
