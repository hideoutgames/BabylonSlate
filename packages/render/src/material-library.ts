import { materialTextureBindings, type ResourceLease } from "./resource-cache";
import { cutoutLease } from "./nearest-textures";
import type { GlobalParameterValueSource } from "./global-parameter-values";
import type { NodeMaterial } from "@babylonjs/core/Materials/Node/nodeMaterial";
import type { Texture } from "@babylonjs/core/Materials/Textures/texture";
import type { Material } from "@babylonjs/core/Materials/material";
import type { AbstractEngine } from "@babylonjs/core/Engines/abstractEngine";
import type { Observer } from "@babylonjs/core/Misc/observable";
import type { Scene } from "@babylonjs/core/scene";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { MultiMaterial } from "@babylonjs/core/Materials/multiMaterial";
import type { MaterialParameterValue } from "@haptic/bridge";
import { copyMaterialParameterValue } from "@haptic/core";
import {
  type MaterialBuildPlan,
  type MaterialDiagnostic,
  type MaterialDocument,
  type MaterialDomain,
  type MaterialFunctionDocument,
  type MaterialLowerResult,
  isMaterialTextureParameter,
  materialNodeTakesCubeTexture,
  materialParameterKind,
  materialTextureReads,
  type MaterialTextureRead,
  lowerMaterialDocumentCached,
  materialGraphParameters,
} from "@haptic/shader-graph";
import { isDisposedNodeMaterial } from "./gpu-resource-live";
import { validMaterialParameterValue } from "./material-parameters";
import { sceneMaterialQuality } from "./render-settings";
import { applyMaterialBounds } from "./material-bounds";
import { isInstancePoolSource } from "./instance-pool";
import { setDrawnMaterial } from "./pooled-visuals";
import { acceptsUserInterfaceMaterial, restoreUserInterfaceFallback } from "./user-interface-material";
import { rebindWaterMeshMaterial } from "./water-mesh";
import { markSceneReadinessDirty, onSceneReceiversChanged } from "./scene-readiness-signal";
import { shaderErrorRows } from "./material-glsl-diagnostics";
import { copyMaterialFallback, createMaterialFallback } from "./material-fallback";
import { forgetMaterialProgramFailure, materialDoesNotCompile, noteMaterialProgramFailure } from "./material-failures";
import {
  compileMaterialPlan,
  MaterialCompileStalled,
  materialCompileFailed,
  nodeMaterialTextures,
  prewarmDrawnMaterial,
  acquireWaterVariant,
  copyCompiledMaterial,
  sharesMaterialGraph,
  type AuthoredMaterialVariant,
  type CompiledMaterial,
  waterVariantBase,
} from "./material-compiler";

export { materialDoesNotCompile };

interface AcquiredMaterial {
  ok: true;
  material: NodeMaterial;
  hash: string;
  /** Fully resolved plan used for this acquisition, including nested functions. */
  plan: MaterialBuildPlan;
  ready: Promise<readonly MaterialDiagnostic[]>;
}

interface UnavailableMaterial {
  ok: false;
  diagnostics: MaterialDiagnostic[];
}

type MaterialAcquireResult = AcquiredMaterial | UnavailableMaterial;

const ownedPreparations = new WeakMap<Material, () => Promise<readonly MaterialDiagnostic[]>>();

/**
 * Generations (shading variant and generation hash) that some Scene on the Engine has prepared without diagnostics.
 * Another Scene building one again generates the same shader text, so the Engine's effect cache hands it the program
 * (`shareCompiledProgram`) and the build is JavaScript only.
 */
const preparedOnEngine = new WeakMap<AbstractEngine, Set<string>>();

function enginePreparedSet(engine: AbstractEngine): Set<string> {
  let prepared = preparedOnEngine.get(engine);
  if (!prepared) preparedOnEngine.set(engine, prepared = new Set());
  return prepared;
}

function preparedGenerationKey(unlit: boolean, logicalSceneBuffers: boolean | undefined, hash: string): string {
  return JSON.stringify([unlit, logicalSceneBuffers === true, hash]);
}

/** Borrow the exact currently requested library preparation without acquiring.
 * A working material can still represent a pending replacement returned by resolve(). */
export function ownedMaterialPreparation(material: Material): Promise<readonly MaterialDiagnostic[]> | undefined {
  return ownedPreparations.get(material)?.();
}

/** See `materialCompileFailed`: the editor compiles this without strict mode. */
export function materialUnavailable(
  result: MaterialAcquireResult,
): result is UnavailableMaterial {
  return result.ok === false;
}

export function materialAvailable(
  result: MaterialAcquireResult,
): result is AcquiredMaterial {
  return result.ok === true;
}

type MaterialAcquireOptions = {
  logicalSceneBuffers?: boolean;
  unlit?: boolean;
  instanceKey?: string;
  /** Reject a resolved plan before compilation or taking a cached reference. */
  validatePlan?: (plan: MaterialBuildPlan) => MaterialDiagnostic | undefined;
};

export type MaterialResolveOptions = MaterialAcquireOptions & {
  parameters?: ReadonlyMap<string, MaterialParameterValue>;
};

function cacheKey(
  assetGuid: string,
  unlit?: boolean,
  instanceKey?: string,
  logicalSceneBuffers?: boolean,
): string {
  const key = unlit ? `${assetGuid}:unlit` : assetGuid;
  return logicalSceneBuffers ? JSON.stringify([key, instanceKey ?? null, "logicalSceneBuffers"])
    : instanceKey === undefined ? key : JSON.stringify([key, instanceKey]);
}

/**
 * Move every mesh, including nested MultiMaterial slots, from one generation to another. A water mesh draws its
 * Material's water variant (`acquireWaterVariant`), so it moves to the next generation's water variant.
 */
function rebindMaterial(scene: Scene, from: Material, to: Material): void {
  // A Material edited out of the User Interface domain: a 2D component's surface takes its fallback look instead.
  const leavesUserInterface = acceptsUserInterfaceMaterial(from) && !acceptsUserInterfaceMaterial(to);
  const replaceSubmaterials = (material: Material) => {
    if (!(material instanceof MultiMaterial)) return;
    material.subMaterials = material.subMaterials.map((child) => {
      if (child === from) return to;
      if (child) replaceSubmaterials(child);
      return child;
    });
  };
  for (const mesh of [...scene.meshes]) {
    // A group source follows its members, which move to the group drawn with `to` (`setDrawnMaterial`).
    if (mesh instanceof Mesh && isInstancePoolSource(mesh)) continue;
    if (mesh.material === from) {
      if (!leavesUserInterface || !restoreUserInterfaceFallback(mesh)) applyMaterialBounds(setDrawnMaterial(mesh, to));
    }
    else if (mesh.material && waterVariantBase(mesh.material) === from && rebindWaterMeshMaterial(mesh, to)) applyMaterialBounds(mesh);
    else if (mesh.material) replaceSubmaterials(mesh.material);
  }
}

/**
 * The built graph that the private Materials (`instanceKey`) of one Material generation in a Scene draw: a build of its
 * own, with the plan's values, that no mesh draws. It lives as long as they do.
 */
interface SharedGraph {
  key: string;
  compiled: CompiledMaterial;
  textures: ReturnType<typeof materialTextureBindings>;
  /** Settles once the build and its textures' admission do. */
  ready: Promise<readonly MaterialDiagnostic[]>;
  users: number;
  /** What each copy does when a program of the graph cannot link. */
  linkErrors: Set<(diagnostics: readonly MaterialDiagnostic[]) => void>;
}

function disposeGraph(graph: SharedGraph): void {
  graph.compiled.dispose();
  graph.textures.dispose();
}

const textureFailure = (error: unknown): MaterialDiagnostic => ({
  code: "material.missingTexture",
  message: error instanceof Error ? error.message : "Material texture preparation failed",
  severity: "error",
});

/** `built` once the leased textures of `plan` are admitted too, or their failure. */
function withTexturePreparations(
  built: Promise<readonly MaterialDiagnostic[]>, plan: MaterialBuildPlan, textures: ReturnType<typeof materialTextureBindings>,
): Promise<readonly MaterialDiagnostic[]> {
  const preparations = plan.textures.flatMap((binding) => textures.ready(binding.textureGuid, binding.read) ?? []);
  if (!preparations.length) return built;
  return Promise.all([built, Promise.all(preparations)]).then(([diagnostics]) => diagnostics, (error: unknown) => [textureFailure(error)]);
}

/** Whether nothing can draw `entry`'s material any more: its owner or the Scene disposed it. */
function isRetired(entry: CacheEntry, scene: Scene): boolean {
  return entry.retired === true || isDisposedNodeMaterial(entry.material, scene);
}

const NO_FUNCTIONS: Record<string, MaterialFunctionDocument> = Object.freeze({});

interface MaterialLibraryOptions {
  particlePreview?: boolean;
  /** `read` is how the Material reads the texture, which a host passes on as `materialTextureSampling(read)`. */
  acquireTexture?: (guid: string, scene: Scene, read?: MaterialTextureRead) => ResourceLease<Texture> | null;
  /** Whether the texture `acquireTexture` would lease is already uploaded and ready, so leasing it decodes nothing. */
  textureReady?: (guid: string, read?: MaterialTextureRead) => boolean;
  textureIdentity?: (guid: string) => string | undefined;
  /** Whether an installed Texture is a cube, for a host that can tell: one of the other kind is never set on a texture parameter. */
  isCubeTexture?: (guid: string) => boolean;
  resolveTexture?: (guid: string, read?: MaterialTextureRead) => Texture | null;
  /** The Material Functions by guid. Replace a function document to change it: lowering is memoized on the
   * identity of each function a document reaches, so in-place mutation is not observed. */
  functions?: () => Record<string, MaterialFunctionDocument>;
  /** A Texture that is unavailable, and each diagnostic of a Material that does not compile without `onMaterialFailure`. */
  onTextureError?: (diagnostic: MaterialDiagnostic, assetGuid: string) => void;
  /** A Material that does not compile, with every diagnostic at once: called once per plan that fails in a Scene. */
  onMaterialFailure?: (assetGuid: string, diagnostics: readonly MaterialDiagnostic[]) => void;
  onMaterialReady?: (scene: Scene, assetGuid: string) => void;
  /**
   * Compile a first acquisition for the meshes already bound to it before `ready` settles, as a replacement
   * always is. For a host that binds at acquisition and captures right after (a thumbnail): nothing else
   * compiles until its own readiness wait, and a program that cannot link must fail the capture through
   * `ready`. A Scene host leaves it off, because its warm-up compiles under the Scene's final lighting and fog.
   */
  warmFirstAcquisition?: boolean;
  /** Compiles a replacement for what draws it without a mesh in the Scene (the Decals), before it takes its predecessor's place. */
  warmReplacement?: (scene: Scene, material: NodeMaterial) => Promise<unknown>;
  /** What Global Parameter nodes read; the editor's defaults when omitted. */
  globalParameters?: GlobalParameterValueSource;
}

interface QualitySource {
  document: MaterialDocument;
  options: MaterialAcquireOptions | undefined;
  /** Every value set since the Material was acquired, also of a parameter that the level now drawn leaves out. */
  written: Map<string, MaterialParameterValue>;
}

/** A checkerboard, and the Material it draws instead of. */
interface Fallback { assetGuid: string; unlit: boolean; instanceKey: string | undefined; compiled: CompiledMaterial }

/** A Material whose build failed at one quality level. */
interface FailedLevel { assetGuid: string; instanceKey: string | undefined; quality: QualitySource }

/** Whether `refreshQuality` builds it anew. What holds a particle's Material or a pass's asks again itself (`ParticleService.refreshMaterials`, the pass stack). */
function followsLevel(plan: MaterialBuildPlan, domain: MaterialDomain): boolean {
  return plan.followsQuality && domain !== "particle" && domain !== "postProcess";
}

interface CacheEntry {
  assetGuid: string;
  /** `dispose` ran. Its material can outlive that while the Engine still holds its programs (`CompiledMaterial.dispose`). */
  retired?: boolean;
  material: NodeMaterial;
  hash: string;
  refCount: number;
  dispose: () => void;
  setParameter: (name: string, parameter: MaterialParameterValue) => boolean;
  getParameter: (name: string) => MaterialParameterValue | null;
  resetParameter: (name: string) => boolean;
  instanceKey?: string;
  /** Of a Material that holds a Quality Switch: what builds it again at another level (`refreshQuality`). */
  quality?: QualitySource;
  ready: Promise<readonly MaterialDiagnostic[]>;
  preparation: () => Promise<readonly MaterialDiagnostic[]>;
}

/**
 * Scene-local cache of compiled materials.
 *
 * A Babylon material belongs to exactly one Scene, so the editor viewport,
 * a preview tab and a Play session each get their own instance even when they
 * are showing the same asset. Entries are keyed by asset guid plus the content
 * hash of the lowered plan, so editing a graph compiles a new material and
 * releasing the last reference disposes the old one.
 */
export class MaterialLibrary {
  private readonly scenes = new WeakMap<Scene, Map<string, CacheEntry>>();
  private readonly pending = new WeakMap<Scene, Map<string, CacheEntry>>();
  /**
   * The newest plan of each asset (and shading variant) that failed, with its diagnostics, shared by its instance keys:
   * their copies compile the same program. A request for that hash fails at once instead of compiling again, because
   * the Engine hands a retry the failed program from its cache without telling anyone, so a bound retry would never
   * become ready. A different hash (an edited graph, function or texture), `markDirty` and `releaseScene` end it; a
   * release does not, because the next holder would adopt the same dead program.
   */
  private readonly failures = new WeakMap<Scene, Map<string, { hash: string; diagnostics: readonly MaterialDiagnostic[] }>>();
  /**
   * What failed at the quality level of its Scene and holds a Quality Switch, by key: another level builds another
   * program, so it is tried again there (`refreshQuality`). Ends with the key's next good build or its release.
   */
  private readonly failedLevels = new WeakMap<Scene, Map<string, FailedLevel>>();
  /** What `refreshQuality` started and is not ready yet. */
  private readonly qualityBuilds = new Set<Promise<unknown>>();
  /**
   * The checkerboards that draw instead of failed Materials, by `fallbackKey`: one for each asset and shading variant,
   * kept until the Scene goes, and one for each private copy of it, which goes with the copy.
   */
  private readonly fallbacks = new WeakMap<Scene, Map<string, Fallback>>();
  /**
   * The graphs that further copies may draw, by asset, shading variant and generation. One that failed or that
   * `markDirty` dropped stays with the copies drawing it (`liveGraphs`) and serves no new one.
   */
  private readonly graphs = new WeakMap<Scene, Map<string, SharedGraph>>();
  private readonly liveGraphs = new WeakMap<Scene, Set<SharedGraph>>();
  private readonly tracked = new Set<Scene>();
  private readonly disposeObservers = new WeakMap<Scene, Observer<Scene>>();
  private readonly receiverSubscriptions = new WeakMap<Scene, () => void>();
  private readonly options: MaterialLibraryOptions;

  constructor(options: MaterialLibraryOptions = {}) {
    this.options = options;
  }

  /** A generation's identity: its plan and its textures' identities. */
  private generationHash(plan: MaterialBuildPlan): string {
    return this.options.textureIdentity
      ? JSON.stringify([plan.hash, plan.textures.map((texture) => [texture.textureGuid, this.options.textureIdentity!(texture.textureGuid) ?? null])])
      : plan.hash;
  }

  private entriesFor(scene: Scene): Map<string, CacheEntry> {
    const existing = this.scenes.get(scene);
    if (existing) return existing;
    const created = new Map<string, CacheEntry>();
    this.scenes.set(scene, created);
    this.pending.set(scene, new Map());
    this.failures.set(scene, new Map());
    this.failedLevels.set(scene, new Map());
    this.fallbacks.set(scene, new Map());
    this.graphs.set(scene, new Map());
    this.liveGraphs.set(scene, new Set());
    this.tracked.add(scene);
    // SceneLayer scenes are disposed without releaseScene. Babylon notifies
    // before it disposes materials, so the library retires its own first.
    const observer = scene.onDisposeObservable.addOnce(() => this.releaseScene(scene));
    if (observer) this.disposeObservers.set(scene, observer);
    // A program can fail to link for the lights and shadow maps its receivers bind (a varying or uniform limit).
    this.receiverSubscriptions.set(scene, onSceneReceiversChanged(scene, () => this.forgetFailures(scene)));
    return created;
  }

  /**
   * What draws instead of the Material `assetGuid` of `domain` while it does not compile (`createMaterialFallback`), or
   * null for a Post-Process Material. One for the asset and one for each private copy (`instanceKey`), so the next good
   * generation of each finds its own meshes again. Particle systems lease theirs and share the asset's.
   */
  fallbackFor(scene: Scene, assetGuid: string, domain: MaterialDomain, options?: MaterialAcquireOptions): NodeMaterial | null {
    if (scene.isDisposed) return null;
    this.entriesFor(scene);
    const fallbacks = this.fallbacks.get(scene)!;
    const unlit = options?.unlit === true;
    const of = (instanceKey: string | undefined, create: () => CompiledMaterial | null): CompiledMaterial | null => {
      const key = JSON.stringify([assetGuid, unlit, instanceKey ?? null, domain]);
      const known = fallbacks.get(key);
      if (known && !isDisposedNodeMaterial(known.compiled.material, scene)) return known.compiled;
      const compiled = create();
      if (compiled) fallbacks.set(key, { assetGuid, unlit, instanceKey, compiled });
      return compiled;
    };
    const create = () => createMaterialFallback(scene, domain, { unlit, particlePreview: this.options.particlePreview });
    const shared = of(undefined, create), instanceKey = domain === "particle" ? undefined : options?.instanceKey;
    return (shared && instanceKey !== undefined ? of(instanceKey, () => copyMaterialFallback(shared) ?? create()) : shared)?.material ?? null;
  }

  /** The checkerboards the Material of one key drew with in `scene`, whatever its Domain was. */
  private fallbacksOf(scene: Scene, assetGuid: string, unlit: boolean, instanceKey: string | undefined): Material[] {
    return [...this.fallbacks.get(scene)?.values() ?? []].flatMap((fallback) =>
      fallback.assetGuid === assetGuid && fallback.unlit === unlit && fallback.instanceKey === instanceKey ? [fallback.compiled.material] : []);
  }

  /**
   * `assetGuid`'s plan does not compile: remembers and reports it, once, and gives every mesh the generations under
   * `key` draw the checkerboard. Those stay in their maps, disposed: holders still own their reference counts, which the
   * next acquisition of the key inherits, so a holder's later `release` never lands on a newer generation. False where
   * no checkerboard draws (post-process passes, and particle systems, which lease theirs: `acquireParticleMaterial`).
   */
  private fail(scene: Scene, assetGuid: string, domain: MaterialDomain, key: string, failureKey: string, hash: string,
    diagnostics: readonly MaterialDiagnostic[], options?: MaterialAcquireOptions): boolean {
    const failures = this.failures.get(scene)!;
    const reported = failures.get(failureKey)?.hash === hash;
    failures.set(failureKey, { hash, diagnostics });
    const drew = [this.pending.get(scene)!.get(key), this.scenes.get(scene)!.get(key)].filter((entry) => entry && !isRetired(entry, scene)) as CacheEntry[];
    // A private copy that drew nothing gets its own checkerboard once something asks for it.
    const fallback = domain === "particle" ? null : this.fallbackFor(scene, assetGuid, domain, drew.length ? options : { ...options, instanceKey: undefined });
    if (fallback && drew.length) {
      for (const entry of drew) {
        rebindMaterial(scene, entry.material, fallback);
        entry.dispose();
      }
      markSceneReadinessDirty(scene, "materialLibrary");
    }
    if (reported) return fallback !== null;
    if (this.options.onMaterialFailure) this.options.onMaterialFailure(assetGuid, diagnostics);
    else for (const diagnostic of diagnostics) this.options.onTextureError?.(diagnostic, assetGuid);
    return fallback !== null;
  }

  /** Resolve the same function-aware plan as acquire, without taking GPU ownership, through the realm's shared
   * lowering memo (`lowerMaterialDocumentCached`): documents are replaced, never edited in place. Callers must not
   * change the result. A Quality Switch takes the level `scene` is at. */
  planFor(scene: Scene, doc: MaterialDocument, unlit?: boolean): MaterialLowerResult {
    return lowerMaterialDocumentCached(doc, this.options.functions?.() ?? NO_FUNCTIONS, unlit === true, sceneMaterialQuality(scene));
  }

  /**
   * The identity of the generation `acquire` would build for `doc` (its plan and its textures' identities), or null
   * when the document does not lower. A holder that shares one Material per generation keys its instance by it.
   */
  generationOf(scene: Scene, doc: MaterialDocument, unlit?: boolean): string | null {
    const lowered = this.planFor(scene, doc, unlit === true);
    return lowered.ok ? this.generationHash(lowered.plan) : null;
  }

  isCompiled(
    scene: Scene,
    assetGuid: string,
    doc: MaterialDocument,
    options?: MaterialAcquireOptions,
  ): boolean {
    return this.isCompiledPlan(scene, assetGuid, this.planFor(scene, doc, options?.unlit), options);
  }

  private isCompiledPlan(scene: Scene, assetGuid: string, lowered: MaterialLowerResult, options?: MaterialAcquireOptions): boolean {
    if (!lowered.ok || scene.isDisposed) return false;
    const entries = this.entriesFor(scene);
    const key = cacheKey(assetGuid, options?.unlit, options?.instanceKey, options?.logicalSceneBuffers);
    const entry = this.pending.get(scene)?.get(key) ?? entries.get(key);
    return (
      entry !== undefined &&
      entry.hash === this.generationHash(lowered.plan) &&
      !isRetired(entry, scene)
    );
  }

  /**
   * True when acquiring the Material in `scene` needs no native work: it is compiled in `scene` already, or another
   * Scene on the Engine prepared the same generation (so its program is the Engine's) and every texture it samples is
   * uploaded and ready. Its acquisition is then a JavaScript build whose `ready` waits on nothing native, so a host
   * acquires it at once instead of queuing it for native preparation.
   */
  isPreparedOnEngine(
    scene: Scene,
    assetGuid: string,
    doc: MaterialDocument,
    options?: MaterialAcquireOptions,
  ): boolean {
    const lowered = this.planFor(scene, doc, options?.unlit);
    if (this.isCompiledPlan(scene, assetGuid, lowered, options)) return true;
    if (!lowered.ok || scene.isDisposed) return false;
    const key = preparedGenerationKey(options?.unlit === true, options?.logicalSceneBuffers, this.generationHash(lowered.plan));
    if (!preparedOnEngine.get(scene.getEngine())?.has(key)) return false;
    const textureReady = this.options.textureReady;
    return lowered.plan.textures.every((binding) => textureReady?.(binding.textureGuid, binding.read) === true);
  }

  /**
   * Compile (or reuse) the material for `assetGuid` in `scene` and take a
   * reference to it. Callers must `release` when they stop using it.
   * `ready` settles once the graph is built and its textures are admitted. Only a
   * replacement also links its program for the meshes bound to it; a first acquisition's
   * program links when its host warms or probes it, and a link failure then reaches
   * `onTextureError` and retires the generation. A plan whose compile failed (or whose
   * program, or one of its surface variants, could not link) fails again at once with the
   * same diagnostics until its hash changes.
   */
  acquire(
    scene: Scene,
    assetGuid: string,
    doc: MaterialDocument,
    options?: MaterialAcquireOptions,
  ): MaterialAcquireResult {
    return this.acquirePlan(scene, assetGuid, doc, this.planFor(scene, doc, options?.unlit === true), options);
  }

  /** The textures of one generation of `plan`. What a Masked one samples, in any domain and pass, cuts at its cutoff. */
  private textureBindings(scene: Scene, plan: MaterialBuildPlan): ReturnType<typeof materialTextureBindings> {
    const { acquireTexture, textureIdentity } = this.options;
    return materialTextureBindings(acquireTexture && ((guid, read) => {
      const lease = acquireTexture(guid, scene, read);
      return lease && plan.blendMode === "masked" && read !== "cube" ? cutoutLease(scene.getEngine(), lease) : lease;
    }), textureIdentity);
  }

  private compile(
    scene: Scene, assetGuid: string, plan: MaterialBuildPlan, name: string, resolveTexture: MaterialLibraryOptions["resolveTexture"],
    onLinkError: (diagnostics: readonly MaterialDiagnostic[]) => void, options?: MaterialAcquireOptions,
  ): ReturnType<typeof compileMaterialPlan> {
    return compileMaterialPlan(plan, {
      scene,
      name,
      particlePreview: this.options.particlePreview,
      overlay: options?.unlit === true,
      logicalSceneBuffers: options?.logicalSceneBuffers,
      resolveTexture,
      onTextureError: (diagnostic) => this.options.onTextureError?.(diagnostic, assetGuid),
      onLinkError,
      globalParameters: this.options.globalParameters,
    });
  }

  /** The shared graph of a generation for one more copy, built for the first; or why it does not build. */
  private retainGraph(
    scene: Scene, assetGuid: string, plan: MaterialBuildPlan, hash: string, name: string, options?: MaterialAcquireOptions,
  ): SharedGraph | Extract<ReturnType<typeof compileMaterialPlan>, { ok: false }> {
    const graphs = this.graphs.get(scene)!;
    const key = JSON.stringify([assetGuid, options?.unlit === true, options?.logicalSceneBuffers === true, hash]);
    const known = graphs.get(key);
    if (known && !isDisposedNodeMaterial(known.compiled.material, scene)) {
      known.users += 1;
      return known;
    }
    const textures = this.textureBindings(scene, plan);
    const linkErrors: SharedGraph["linkErrors"] = new Set();
    const withdraw = () => { if (graphs.get(key) === graph) graphs.delete(key); };
    let compiled: ReturnType<typeof compileMaterialPlan>;
    try {
      compiled = this.compile(scene, assetGuid, plan, `${name}:graph`, this.options.acquireTexture ? textures.resolve : this.options.resolveTexture,
        // The program is dead for every copy, and none may adopt it again.
        (diagnostics) => { withdraw(); for (const report of [...linkErrors]) report(diagnostics); }, options);
    } catch (error) {
      textures.dispose();
      throw error;
    }
    if (materialCompileFailed(compiled)) {
      textures.dispose();
      return compiled;
    }
    const graph: SharedGraph = { key, compiled, textures, ready: withTexturePreparations(compiled.ready, plan, textures), users: 1, linkErrors };
    void graph.ready.then((diagnostics) => { if (diagnostics.length) withdraw(); });
    graphs.set(key, graph);
    this.liveGraphs.get(scene)!.add(graph);
    return graph;
  }

  private releaseGraph(scene: Scene, graph: SharedGraph): void {
    graph.users -= 1;
    if (graph.users > 0) return;
    const graphs = this.graphs.get(scene);
    if (graphs?.get(graph.key) === graph) graphs.delete(graph.key);
    // The Scene's release disposed it already.
    if (this.liveGraphs.get(scene)?.delete(graph)) disposeGraph(graph);
  }

  /** `acquire` with the document's plan already resolved. */
  private acquirePlan(
    scene: Scene,
    assetGuid: string,
    doc: MaterialDocument,
    lowered: MaterialLowerResult,
    options?: MaterialAcquireOptions,
  ): MaterialAcquireResult {
    const unlit = options?.unlit === true;
    const failureKey = cacheKey(assetGuid, unlit, undefined, options?.logicalSceneBuffers);
    if (!lowered.ok) this.failedLevels.get(scene)?.delete(cacheKey(assetGuid, unlit, options?.instanceKey, options?.logicalSceneBuffers));
    if (!lowered.ok) {
      if (!scene.isDisposed && materialDoesNotCompile(lowered.diagnostics)) {
        this.entriesFor(scene);
        // The graph has no plan to hash; its diagnostics tell one failure from the next.
        this.fail(scene, assetGuid, doc.domain, cacheKey(assetGuid, unlit, options?.instanceKey, options?.logicalSceneBuffers), failureKey,
          JSON.stringify(lowered.diagnostics), lowered.diagnostics, options);
      }
      return { ok: false, diagnostics: lowered.diagnostics };
    }
    const denied = options?.validatePlan?.(lowered.plan);
    if (denied) return { ok: false, diagnostics: [denied] };
    // A disposed Scene no longer notifies disposal, so nothing could release it.
    if (scene.isDisposed) return { ok: false, diagnostics: [{ code: "material.compile.cancelled", message: "Material scene was disposed", severity: "error" }] };
    const key = cacheKey(assetGuid, unlit, options?.instanceKey, options?.logicalSceneBuffers);
    const entries = this.entriesFor(scene);
    const existing = entries.get(key);
    const pending = this.pending.get(scene)!;
    const waiting = pending.get(key);
    const hash = this.generationHash(lowered.plan);
    const failedLevels = this.failedLevels.get(scene)!;
    /** Another quality level of the same graph, whoever asks for it first: the values set since stay. */
    const earlier = [failedLevels.get(key)?.quality, (waiting ?? existing)?.quality].find((quality) => quality?.document === doc);
    /** Keeps what another quality level may build; the graph it was before, of an edited Material, is not tried again. */
    const failAtLevel = (written: ReadonlyMap<string, MaterialParameterValue> | undefined, heldKey = key, instanceKey = options?.instanceKey) => {
      if (followsLevel(lowered.plan, doc.domain)) failedLevels.set(heldKey, { assetGuid, instanceKey,
        quality: { document: doc, options, written: new Map(written ?? (options as MaterialResolveOptions | undefined)?.parameters ?? []) } });
      else failedLevels.delete(heldKey);
    };
    if (waiting?.hash === hash && !isRetired(waiting, scene)) {
      waiting.refCount += 1;
      return { ok: true, material: waiting.material, hash: waiting.hash, plan: lowered.plan, ready: waiting.ready };
    }
    // An unpublished generation can already be bound (resolve() returns it) and
    // its count covers every reference to this key. The generation that replaces
    // it inherits both, so a superseded build never stays on a mesh disposed.
    const supersede = (successor: CacheEntry) => {
      if (!waiting) return;
      pending.delete(key);
      rebindMaterial(scene, waiting.material, successor.material);
      waiting.dispose();
    };
    if (
      existing &&
      existing.hash === hash &&
      !isRetired(existing, scene)
    ) {
      existing.refCount = (waiting?.refCount ?? existing.refCount) + 1;
      supersede(existing);
      return { ok: true, material: existing.material, hash: existing.hash, plan: lowered.plan, ready: existing.ready };
    }
    const failures = this.failures.get(scene)!;
    const failed = failures.get(failureKey);
    if (failed?.hash === hash) {
      // A key that drew an earlier plan (another component's copy) takes the checkerboard too.
      if (materialDoesNotCompile(failed.diagnostics)) {
        this.fail(scene, assetGuid, doc.domain, key, failureKey, hash, failed.diagnostics, options);
        failAtLevel(earlier?.written);
      }
      return { ok: false, diagnostics: [...failed.diagnostics] };
    }

    const textures = this.textureBindings(scene, lowered.plan);
    let compiled: ReturnType<typeof compileMaterialPlan>;
    // Any two Materials of one graph shape and values share a GPU program (the compiler names no block after its
    // Material). Instances still compile under their root Material's name: a particle build shares its program only
    // with builds of the same name (`shareNamedProgram`).
    const programName = `material:${doc.instanceOf ?? assetGuid}${unlit ? ":unlit" : ""}`;
    const materialName = unlit ? `material:${assetGuid}:unlit` : `material:${assetGuid}`;
    let retireUnlinkable: (diagnostics: readonly MaterialDiagnostic[]) => void = () => {};
    const onLinkError = (diagnostics: readonly MaterialDiagnostic[]) => retireUnlinkable(diagnostics);
    const resolveTexture = this.options.acquireTexture ? textures.resolve : this.options.resolveTexture;
    // A private Material differs from its asset's in parameter values only: it draws a graph all of them share.
    let graph: SharedGraph | null = null;
    try {
      const shared = options?.instanceKey !== undefined && sharesMaterialGraph(lowered.plan)
        ? this.retainGraph(scene, assetGuid, lowered.plan, hash, programName, options) : null;
      if (shared && "compiled" in shared) {
        const retained = graph = shared;
        retained.linkErrors.add(onLinkError);
        compiled = copyCompiledMaterial(retained.compiled, {
          name: programName, resolveTexture, onLinkError,
          onReleased: () => { retained.linkErrors.delete(onLinkError); this.releaseGraph(scene, retained); },
        })!;
      } else compiled = shared ?? this.compile(scene, assetGuid, lowered.plan, programName, resolveTexture, onLinkError, options);
    } catch (error) {
      textures.dispose();
      throw error;
    }
    if (materialCompileFailed(compiled)) {
      textures.dispose();
      // A texture the host does not have fails every build of this generation, and where the hash carries each
      // texture's identity a texture that arrives later makes a new generation: remember the failure, so each mesh
      // that asks for the Material does not compile it again.
      const missing = this.options.textureIdentity !== undefined &&
        compiled.diagnostics.some((diagnostic) => diagnostic.code === "material.missingTexture");
      if (materialDoesNotCompile(compiled.diagnostics)) {
        noteMaterialProgramFailure(lowered.plan, compiled.diagnostics);
        this.fail(scene, assetGuid, doc.domain, key, failureKey, hash, compiled.diagnostics, options);
        failAtLevel(earlier?.written);
      } else if (missing) failures.set(failureKey, { hash, diagnostics: compiled.diagnostics });
      return { ok: false, diagnostics: compiled.diagnostics };
    }
    compiled.material.name = compiled.material.id = materialName;
    // Native sample readiness can precede asynchronous byte accounting/admission.
    // Keep the working generation until both compilation and its owned leases settle.
    let cancelPreparation = () => {};
    // The next generation's water variant, warmed for the water meshes its predecessor's variant draws, held until they
    // move to it (`publish`) or the generation retires.
    let warmedWater: AuthoredMaterialVariant | null = null;
    const releaseWarmedWater = () => {
      const held = warmedWater;
      warmedWater = null;
      void held?.release().catch((error: unknown) => console.warn(`[render] Water variant release failed: ${String(error)}`));
    };
    const prepared = graph ? graph.ready : withTexturePreparations(compiled.ready, lowered.plan, textures);
    const nativePrepared = prepared.then(async (diagnostics) => {
      if (diagnostics.length) return diagnostics;
      const parameters = await prepareParameters();
      if (parameters.length) return parameters;
      const replaced = this.fallbacksOf(scene, assetGuid, unlit, options?.instanceKey);
      const uses = (material: Material | null): boolean => material === compiled.material ||
        (material !== null && replaced.includes(material)) ||
        (existing !== undefined && material === existing.material) ||
        (material instanceof MultiMaterial && material.subMaterials.some(uses));
      try {
        // A changed graph cannot retire its predecessor before the replacement
        // compiles for its actual users, including unpublished model meshes.
        // A first acquisition has no predecessor to protect: its users are bound to
        // it already and the host compiles what it draws, in a load's warm-up or a
        // frame's readiness probe. Warming here ran before the Scene's lighting,
        // fog and transforms were final, and built variants nothing draws. A host
        // that captures right after acquiring asks for it (`warmFirstAcquisition`).
        if (existing || replaced.length || this.options.warmFirstAcquisition) for (const mesh of scene.meshes) {
          if (!(mesh instanceof Mesh) || !mesh.getTotalVertices()) continue;
          // A water mesh draws its Material's water variant (`acquireWaterVariant`): it warms the next one's.
          const water = mesh.material !== null && waterVariantBase(mesh.material) !== mesh.material && uses(waterVariantBase(mesh.material));
          if (!water && !uses(mesh.material)) continue;
          if (retired || scene.isDisposed) return [cancelledDiagnostic()];
          if (water) {
            warmedWater ??= acquireWaterVariant(compiled.material) ?? null;
            if (warmedWater) await prewarmDrawnMaterial(warmedWater.compiled.material, mesh);
          } else await prewarmDrawnMaterial(compiled.material, mesh);
        }
        if (existing && !retired && !scene.isDisposed) await this.options.warmReplacement?.(scene, compiled.material);
        return retired || scene.isDisposed ? [cancelledDiagnostic()] : [];
      } catch (error) {
        // Babylon rejects a failed compile with the shader log itself, a string.
        const rows = error instanceof Error ? [error.message] : typeof error === "string" ? shaderErrorRows(error) : [""];
        const code = error instanceof MaterialCompileStalled ? "material.compile.stalled" : "material.compile.failed";
        return rows.map((message) => ({ code, message: message || "The Material's shader failed to compile. Reopen the Material.", severity: "error" as const }));
      }
    });
    let retired = false;
    const cancelledDiagnostic = (): MaterialDiagnostic => ({ code: "material.compile.cancelled", message: "Material preparation was cancelled", severity: "error" });
    const ready = Promise.race([nativePrepared, new Promise<readonly MaterialDiagnostic[]>((resolve) => {
      cancelPreparation = () => { retired = true; resolve([cancelledDiagnostic()]); };
    })]);
    const engine = scene.getEngine();
    void ready.then((diagnostics) => {
      if (!diagnostics.length && !engine.isDisposed)
        enginePreparedSet(engine).add(preparedGenerationKey(unlit, options?.logicalSceneBuffers, hash));
    });
    const textureParameters = lowered.plan.operations.filter((operation) => isMaterialTextureParameter(operation.nodeType) && operation.source.callPath.length === 0);
    const textureReads = new Map(textureParameters.map((operation) => [String(operation.properties.name ?? "").trim(), materialTextureReads(operation)]));
    const textureDefaults = new Map(textureParameters
      .map((operation) => {
        const name = String(operation.properties.name ?? "").trim();
        return [name, compiled.getParameter(name)] as const;
      }));
    const pendingParameters = new Map<string, { textures: readonly Texture[]; guid: string; identity: string | undefined; ready: Promise<readonly MaterialDiagnostic[]>; cancel: () => void }>();
    const parameterFailures = new Map<string, readonly MaterialDiagnostic[]>();
    // A parameter replaced while its texture prepares settles its request as cancelled: the replacement's request (and
    // any later one) is awaited instead, and only the failures still current count, so replacing a texture never
    // fails the generation.
    const prepareParameters = async (): Promise<readonly MaterialDiagnostic[]> => {
      while (pendingParameters.size) await Promise.all([...pendingParameters.values()].map((request) => request.ready));
      return [...parameterFailures.values()].flat();
    };
    let preparingTextures = true;
    const pruneTextures = () => {
      // Initial overrides can replace a sample before the compiler's captured
      // texture preparations settle. Those preparations still own their input.
      if (preparingTextures) return;
      textures.prune([
        ...nodeMaterialTextures(compiled.material),
        ...[...pendingParameters.values()].flatMap((entry) => entry.textures),
      ]);
    };
    const cancelParameter = (name: string) => { pendingParameters.get(name)?.cancel(); pendingParameters.delete(name); };
    const setParameter = (name: string, value: MaterialParameterValue) => {
      const previous = compiled.getParameter(name);
      if (previous?.kind !== value.kind) return false;
      const pendingParameter = pendingParameters.get(name);
      if (value.kind === "texture" && value.textureAssetGuid && pendingParameter &&
        pendingParameter.guid === value.textureAssetGuid &&
        pendingParameter.identity === this.options.textureIdentity?.(value.textureAssetGuid)) return true;
      cancelParameter(name);
      parameterFailures.delete(name);
      if (this.options.acquireTexture && value.kind === "texture" && value.textureAssetGuid) {
        const guid = value.textureAssetGuid;
        const parameter = { ...value };
        const identity = this.options.textureIdentity?.(guid);
        const reads = textureReads.get(name) ?? ["linear" as const];
        const resolved = reads.flatMap((read) => textures.resolve(guid, read) ?? []);
        if (resolved.length < reads.length || resolved.some((texture) => texture.loadingError)) {
          parameterFailures.set(name, [textureFailure(new Error(`Material texture parameter "${name}" could not acquire ${guid}`))]);
          pruneTextures();
          return false;
        }
        const preparing = reads.flatMap((read) => textures.ready(guid, read) ?? []);
        const preparation: Promise<unknown> | undefined = preparing.length > 1 ? Promise.all(preparing) : preparing[0];
        const alreadyBound = previous.kind === "texture" && previous.textureAssetGuid === guid &&
          resolved.every((texture) => compiled.material.getActiveTextures().includes(texture));
        if (!alreadyBound && (preparation || !resolved.every((texture) => texture.isReady()))) {
          let complete!: (diagnostics: readonly MaterialDiagnostic[]) => void;
          const request = {
            textures: resolved, guid, identity,
            ready: new Promise<readonly MaterialDiagnostic[]>((resolve) => { complete = resolve; }),
            cancel: () => {},
          };
          let detach = () => {};
          const settle = (diagnostics: readonly MaterialDiagnostic[]) => {
            if (pendingParameters.get(name) !== request) return;
            pendingParameters.delete(name);
            detach();
            if (diagnostics.length) parameterFailures.set(name, diagnostics);
            complete(diagnostics);
          };
          request.cancel = () => settle([{ code: "material.compile.cancelled", message: `Material texture parameter "${name}" was cancelled`, severity: "error" }]);
          pendingParameters.set(name, request);
          const publish = () => {
            if (pendingParameters.get(name) !== request) return;
            // The completed lease belongs to the captured source generation.
            try {
              const accepted = identity === this.options.textureIdentity?.(guid) && compiled.setParameter(name, parameter);
              settle(accepted ? [] : [textureFailure(new Error(`Material texture parameter "${name}" was superseded`))]);
            } catch (error) { settle([textureFailure(error)]); }
            pruneTextures();
          };
          if (preparation) void preparation.then(publish, (error: unknown) => {
            if (pendingParameters.get(name) !== request) return;
            const diagnostic = textureFailure(error);
            settle([diagnostic]);
            pruneTextures();
            this.options.onTextureError?.(diagnostic, assetGuid);
          });
          else {
            const publishLoaded = () => { if (resolved.every((texture) => texture.isReady())) publish(); };
            const loads = resolved.map((texture) => [texture, texture.onLoadObservable.addOnce(publishLoaded)] as const);
            detach = () => { for (const [texture, loaded] of loads) texture.onLoadObservable.remove(loaded); };
          }
          pruneTextures();
          return true;
        }
      }
      const accepted = compiled.setParameter(name, value);
      // Only texture writes can change sampled textures or pending requests.
      if (value.kind === "texture") pruneTextures();
      return accepted;
    };
    const candidate: CacheEntry = {
      assetGuid,
      material: compiled.material,
      hash,
      refCount: (waiting?.refCount ?? existing?.refCount ?? 0) + 1,
      dispose: () => {
        candidate.retired = true;
        cancelPreparation(); releaseWarmedWater(); for (const request of pendingParameters.values()) request.cancel(); pendingParameters.clear();
        compiled.dispose(); textures.dispose();
      },
      setParameter,
      getParameter: compiled.getParameter,
      resetParameter: (name) => {
        const value = textureDefaults.get(name);
        if (value) return setParameter(name, value);
        cancelParameter(name);
        parameterFailures.delete(name);
        const accepted = compiled.resetParameter(name);
        pruneTextures();
        return accepted;
      },
      instanceKey: options?.instanceKey,
      ...(followsLevel(lowered.plan, doc.domain) ? { quality: { document: doc, options, written: new Map() } } : {}),
      ready,
      preparation: () => Promise.all([ready, prepareParameters()]).then((results) => results.flat()),
    };
    ownedPreparations.set(candidate.material, () => (pending.get(key) ?? candidate).preparation());
    if (existing) ownedPreparations.set(existing.material, () => (pending.get(key) ?? existing).preparation());
    failedLevels.delete(key);
    if (candidate.quality && earlier) for (const [name, value] of earlier.written) {
      setParameter(name, value);
      candidate.quality.written.set(name, value);
    }
    const publish = () => {
      if (existing) {
        // Runtime assignments can already point at the previous generation.
        rebindMaterial(scene, existing.material, candidate.material);
        existing.dispose();
      }
      // The Material compiles again: its meshes leave the checkerboard.
      for (const fallback of this.fallbacksOf(scene, assetGuid, unlit, options?.instanceKey)) rebindMaterial(scene, fallback, candidate.material);
      // Its water meshes hold the warmed water variant themselves now.
      releaseWarmedWater();
      entries.set(key, candidate);
    };
    // A first acquisition is not compiled here, so a program the Engine cannot link first surfaces when a readiness
    // probe or a draw creates its Effect, with the generation already bound. It never becomes ready, which would
    // hold every frame of the Scene. Retire it as a failed build is (`fail`). Babylon reports from inside the Effect's
    // link, so retire afterwards.
    /** Draws the generation before this one again, where there is one, and disposes this one. */
    const returnToExisting = (heldKey: string) => {
      // A predecessor retired meanwhile (an unlinkable generation, a release) has no meshes to take back.
      if (existing && entries.get(heldKey) !== candidate && !isRetired(existing, scene)) {
        existing.refCount = candidate.refCount;
        rebindMaterial(scene, candidate.material, existing.material);
      }
      candidate.dispose();
      markSceneReadinessDirty(scene, "materialLibrary");
    };
    let unlinkable = false;
    retireUnlinkable = (diagnostics) => queueMicrotask(() => {
      // An adopted instance moved to its component's key (`adoptPreparedInstance` rewrites `instanceKey`).
      const heldKey = cacheKey(assetGuid, unlit, candidate.instanceKey, options?.logicalSceneBuffers);
      const current = entries.get(heldKey) === candidate || pending.get(heldKey) === candidate;
      if (!current || unlinkable || scene.isDisposed) return;
      unlinkable = true;
      noteMaterialProgramFailure(lowered.plan, diagnostics);
      if (!this.fail(scene, assetGuid, doc.domain, heldKey, failureKey, hash, diagnostics, { ...options, instanceKey: candidate.instanceKey })) returnToExisting(heldKey);
      else failAtLevel(candidate.quality?.written, heldKey, candidate.instanceKey);
      if (!this.options.onMaterialFailure && !this.options.onTextureError)
        console.warn(`[render] Material "${assetGuid}" could not be linked: ${diagnostics.map((diagnostic) => diagnostic.message).join("\n")}`);
    });
    {
      supersede(candidate);
      pending.set(key, candidate);
      void ready.then((errors) => {
        // Disposed in place: another failure already gave its meshes the checkerboard (`fail`).
        if (unlinkable || pending.get(key) !== candidate || isRetired(candidate, scene)) return;
        if (errors.length && materialDoesNotCompile(errors)) {
          noteMaterialProgramFailure(lowered.plan, errors);
          if (this.fail(scene, assetGuid, doc.domain, key, failureKey, hash, errors, options)) { failAtLevel(candidate.quality?.written); return; }
          pending.delete(key);
          returnToExisting(key);
          return;
        }
        pending.delete(key);
        if (errors.length) {
          returnToExisting(key);
          for (const error of errors) this.options.onTextureError?.(error, assetGuid);
          return;
        }
        preparingTextures = false;
        pruneTextures();
        publish();
        forgetMaterialProgramFailure(lowered.plan);
        this.options.onMaterialReady?.(scene, assetGuid);
      });
    }
    return { ok: true, material: compiled.material, hash, plan: lowered.plan, ready };
  }

  release(
    scene: Scene,
    assetGuid: string,
    options?: MaterialAcquireOptions,
  ): void {
    const entries = this.scenes.get(scene);
    const key = cacheKey(assetGuid, options?.unlit, options?.instanceKey, options?.logicalSceneBuffers);
    const waiting = this.pending.get(scene)?.get(key);
    if (waiting) {
      waiting.refCount -= 1;
      const previous = entries?.get(key);
      if (previous) previous.refCount = waiting.refCount;
      if (waiting.refCount <= 0) {
        this.pending.get(scene)!.delete(key);
        waiting.dispose();
        previous?.dispose();
        entries?.delete(key);
        this.failedLevels.get(scene)?.delete(key);
      }
      return;
    }
    const entry = entries?.get(key);
    if (!entries) return;
    if (entry) {
      entry.refCount -= 1;
      if (entry.refCount > 0) return;
      entry.dispose();
      entries.delete(key);
    }
    this.failedLevels.get(scene)?.delete(key);
  }

  releaseScene(scene: Scene): void {
    const entries = this.scenes.get(scene);
    if (!entries) return;
    const observer = this.disposeObservers.get(scene);
    if (observer) { scene.onDisposeObservable.remove(observer); this.disposeObservers.delete(scene); }
    this.receiverSubscriptions.get(scene)?.();
    this.receiverSubscriptions.delete(scene);
    for (const entry of entries.values()) entry.dispose();
    // The copies of a checkerboard before the one they draw.
    for (const { compiled } of [...this.fallbacks.get(scene)!.values()].reverse()) compiled.dispose();
    const pending = this.pending.get(scene);
    if (pending) { for (const entry of pending.values()) entry.dispose(); pending.clear(); }
    entries.clear();
    // A pass may still hold a copy's variant, which its Scene no longer draws.
    const live = this.liveGraphs.get(scene)!;
    this.liveGraphs.delete(scene);
    this.graphs.delete(scene);
    for (const graph of live) disposeGraph(graph);
    this.scenes.delete(scene);
    this.pending.delete(scene);
    this.failures.delete(scene);
    this.failedLevels.delete(scene);
    this.fallbacks.delete(scene);
    this.tracked.delete(scene);
  }

  /**
   * What draws for `assetGuid`, without taking another reference on every mesh rebuild: its Material, or the
   * checkerboard while it does not compile (`fallbackFor`). Null, or its last usable generation, when it is unavailable
   * for another reason (a missing Texture).
   */
  resolve(
    scene: Scene,
    assetGuid: string,
    doc: MaterialDocument,
    options?: MaterialResolveOptions,
  ): NodeMaterial | null {
    let material = this.materialFor(scene, assetGuid, options);
    const lowered = this.planFor(scene, doc, options?.unlit);
    if (!material || !this.isCompiledPlan(scene, assetGuid, lowered, options)) {
      const acquired = this.acquirePlan(scene, assetGuid, doc, lowered, options);
      if (materialAvailable(acquired)) {
        if (material) this.release(scene, assetGuid, options);
        material = this.materialFor(scene, assetGuid, options) ?? acquired.material;
      } else if (materialDoesNotCompile(acquired.diagnostics)) {
        return this.fallbackFor(scene, assetGuid, doc.domain, options) ?? material;
      }
    }
    if (!material) return null;
    for (const [name, value] of options?.parameters ?? []) {
      this.setParameter(scene, assetGuid, name, value, options);
    }
    return material;
  }

  /** Retire one replaced asset, or all private materials when the owner despawns. */
  adoptPreparedInstance(scene: Scene, assetGuid: string, preparedKey: string, targetKey: string,
    material: NodeMaterial, options?: Pick<MaterialAcquireOptions, "unlit" | "logicalSceneBuffers">): { commit(): void; rollback(): void } {
    const entries = this.scenes.get(scene);
    const from = cacheKey(assetGuid, options?.unlit, preparedKey, options?.logicalSceneBuffers);
    const to = cacheKey(assetGuid, options?.unlit, targetKey, options?.logicalSceneBuffers);
    const entry = entries?.get(from);
    if (!entry || entry.material !== material || scene.isDisposed || isDisposedNodeMaterial(material, scene) || this.pending.get(scene)?.has(from))
      throw new Error("The prepared material instance is no longer available.");
    if (this.pending.get(scene)?.has(to)) throw new Error("The current material instance is still preparing another replacement.");
    const previous = entries!.get(to);
    entries!.delete(from);
    entry.instanceKey = targetKey;
    entries!.set(to, entry);
    // The caller moves native consumers synchronously before releasing their predecessor.
    let resolved = false;
    return {
      commit: () => { if (!resolved) { resolved = true; previous?.dispose(); } },
      rollback: () => {
        if (resolved) return;
        resolved = true;
        if (entries!.get(to) !== entry) throw new Error("Prepared material ownership changed during commit.");
        if (previous) entries!.set(to, previous); else entries!.delete(to);
        entry.instanceKey = preparedKey;
        entries!.set(from, entry);
      },
    };
  }

  /** Retire one replaced asset, or all private materials when the owner despawns. */
  releaseInstance(instanceKey: string, assetGuid?: string): void {
    for (const scene of this.tracked) {
      const pending = this.pending.get(scene)!;
      for (const [key, entry] of pending) {
        if (entry.instanceKey !== instanceKey || (assetGuid !== undefined && entry.assetGuid !== assetGuid)) continue;
        pending.delete(key);
        entry.dispose();
      }
      const entries = this.scenes.get(scene)!;
      for (const [key, entry] of entries) {
        if (entry.instanceKey !== instanceKey || (assetGuid !== undefined && entry.assetGuid !== assetGuid)) continue;
        entry.dispose();
        entries.delete(key);
      }
      const failed = this.failedLevels.get(scene)!;
      for (const [key, level] of failed) if (level.instanceKey === instanceKey && (assetGuid === undefined || level.assetGuid === assetGuid)) failed.delete(key);
      const fallbacks = this.fallbacks.get(scene)!;
      for (const [key, fallback] of fallbacks) {
        if (fallback.instanceKey !== instanceKey || (assetGuid !== undefined && fallback.assetGuid !== assetGuid)) continue;
        fallback.compiled.dispose();
        fallbacks.delete(key);
      }
    }
  }

  acceptsParameter(
    doc: MaterialDocument,
    name: string,
    parameter: MaterialParameterValue,
  ): boolean {
    const node = doc.nodes.find(
      (node) =>
        materialParameterKind(node.type) === parameter.kind &&
        typeof node.properties.name === "string" &&
        node.properties.name.trim() === name,
    );
    if (!node) return false;
    const cube = materialNodeTakesCubeTexture(node.type);
    if (parameter.kind !== "texture" || !this.options.textureIdentity) return validMaterialParameterValue(parameter, this.options.resolveTexture, [cube ? "cube" : undefined]);
    const guid = parameter.textureAssetGuid;
    return !guid || (this.options.textureIdentity(guid) !== undefined && (this.options.isCubeTexture?.(guid) ?? cube) === cube);
  }

  /**
   * Sets a parameter on the Material built, or being built, for `assetGuid` and the instance, without resolving
   * it: false when there is none. A component whose own Material exists takes a script's later values this way.
   */
  setParameter(
    scene: Scene,
    assetGuid: string,
    name: string,
    parameter: MaterialParameterValue,
    options?: MaterialAcquireOptions,
  ): boolean {
    const { entry, quality } = this.drawnOrFailed(scene, assetGuid, options);
    const accepted = entry?.setParameter(name, parameter) ?? false;
    // A parameter only another quality level reads, and every one while this level draws the checkerboard, keeps its
    // value for when a level draws that reads it.
    if (!quality || !(accepted || this.acceptsParameter(quality.document, name, parameter))) return accepted;
    quality.written.set(name, copyMaterialParameterValue(parameter));
    return true;
  }

  /** The build under a key that draws or will, and what another quality level builds from, also where this one failed. */
  private drawnOrFailed(scene: Scene, assetGuid: string, options?: MaterialAcquireOptions): { entry: CacheEntry | null; quality: QualitySource | undefined } {
    const key = cacheKey(assetGuid, options?.unlit, options?.instanceKey, options?.logicalSceneBuffers);
    const entry = this.pending.get(scene)?.get(key) ?? this.scenes.get(scene)?.get(key);
    return entry && !isRetired(entry, scene) ? { entry, quality: entry.quality } : { entry: null, quality: this.failedLevels.get(scene)?.get(key)?.quality };
  }

  getParameter(scene: Scene, assetGuid: string, name: string, options?: MaterialAcquireOptions): MaterialParameterValue | null {
    const { entry, quality } = this.drawnOrFailed(scene, assetGuid, options);
    return entry?.getParameter(name) ?? quality?.written.get(name) ?? null;
  }

  resetParameter(scene: Scene, assetGuid: string, name: string, options?: MaterialAcquireOptions): boolean {
    const { entry, quality } = this.drawnOrFailed(scene, assetGuid, options);
    const left = quality?.written.delete(name) === true;
    return entry?.resetParameter(name) || left;
  }

  /**
   * Drop every cached material so the next `acquire` rebuilds. Used after a
   * WebGL context restore, when NodeMaterials are still JS-alive but GPU-dead.
   */
  invalidate(): void {
    for (const scene of [...this.tracked]) this.releaseScene(scene);
  }

  /** The values the parameters of `doc` start with, at any quality level. */
  parameterDefaults(doc: MaterialDocument): Record<string, MaterialParameterValue> {
    return materialGraphParameters(doc, this.options.functions?.() ?? NO_FUNCTIONS)?.values ?? {};
  }

  /** Whether `doc` shows something else at another quality level (`sceneMaterialQuality`). */
  followsQuality(scene: Scene, doc: MaterialDocument): boolean {
    const lowered = this.planFor(scene, doc);
    return lowered.ok && lowered.plan.followsQuality;
  }

  /**
   * Builds one Material that holds a Quality Switch for the level its Scene is at now, and returns whether there was one:
   * call it again, a frame later, until there is none, so that no frame builds more than one. As with an edited graph,
   * what draws the Material keeps the generation it has until the next one is compiled for it, and the values set since
   * stay.
   */
  refreshQuality(): boolean {
    return this.nextAtQuality();
  }

  /**
   * As `refreshQuality`, all of them at once and for a load, which no frame waits for: settles once each is ready or has
   * failed, also those started before, so that what follows compiles the level in force alone.
   */
  async followQuality(): Promise<void> {
    for (;;) {
      while (this.nextAtQuality());
      if (!this.qualityBuilds.size) return;
      // The level can change meanwhile.
      await Promise.all(this.qualityBuilds);
    }
  }

  /** Builds the next one for `refreshQuality`; false when there is none. */
  private nextAtQuality(): boolean {
    for (const scene of this.tracked) {
      const build = scene.isDisposed ? null : this.refreshQualityIn(scene);
      if (!build) continue;
      this.qualityBuilds.add(build);
      const done = () => { this.qualityBuilds.delete(build); };
      void build.then(done, done);
      return true;
    }
    return false;
  }

  private refreshQualityIn(scene: Scene): Promise<unknown> | null {
    // What draws the checkerboard since another level failed: that one is known to fail, and this one may not.
    for (const [key, { assetGuid, instanceKey, quality: { document, options: own } }] of this.failedLevels.get(scene)!) {
      const options = { ...own, instanceKey }, lowered = this.planFor(scene, document, options.unlit);
      if (!lowered.ok || this.failures.get(scene)!.get(cacheKey(assetGuid, options.unlit, undefined, options.logicalSceneBuffers))?.hash === this.generationHash(lowered.plan)) continue;
      // Where it had been built before, those who hold it still do, and the new one takes their count over.
      const held = this.pending.get(scene)!.has(key) || this.scenes.get(scene)!.has(key);
      const acquired = this.acquirePlan(scene, assetGuid, document, lowered, options);
      if (!materialAvailable(acquired)) continue;
      if (held) this.release(scene, assetGuid, options);
      return acquired.ready;
    }
    for (const entry of [...this.pending.get(scene)?.values() ?? [], ...this.scenes.get(scene)?.values() ?? []]) {
      if (!entry.quality || isRetired(entry, scene)) continue;
      const { document } = entry.quality, options = { ...entry.quality.options, instanceKey: entry.instanceKey };
      const lowered = this.planFor(scene, document, options.unlit);
      if (!lowered.ok || this.isCompiledPlan(scene, entry.assetGuid, lowered, options)) continue;
      const acquired = this.acquirePlan(scene, entry.assetGuid, document, lowered, options);
      // A level whose graph does not compile draws the checkerboard, as an edit that does not; it is not built again.
      if (!materialAvailable(acquired)) continue;
      this.release(scene, entry.assetGuid, options);
      return acquired.ready;
    }
    return null;
  }

  /** Recompile changed dependencies while retaining the last usable generation. */
  markDirty(): void {
    for (const scene of this.tracked) {
      for (const entry of this.scenes.get(scene)?.values() ?? []) entry.hash = "";
      const pending = this.pending.get(scene);
      for (const [key, entry] of pending ?? []) {
        const previous = this.scenes.get(scene)?.get(key);
        if (previous) previous.refCount = entry.refCount;
        entry.dispose();
      }
      pending?.clear();
      // The next copy builds a graph with what changed; those drawing the old one keep it.
      this.graphs.get(scene)?.clear();
      // A changed dependency may let a plan that failed compile.
      this.failures.get(scene)?.clear();
    }
  }

  /**
   * Forget the plans that failed in `scene`, so the next request compiles again. The Scene does this itself when its
   * lights or shadow maps change (`onSceneReceiversChanged`): a program can fail to link for the set its receivers
   * bind and link without it, while the plan hash stays the same. Cheap, and unlike `markDirty` it touches no entry.
   */
  forgetFailures(scene: Scene): void {
    this.failures.get(scene)?.clear();
  }

  /** Cancel every unpublished generation of an asset, whatever its variant or instance key. */
  cancelPending(scene: Scene, assetGuid: string): void {
    const pending = this.pending.get(scene);
    for (const [key, entry] of pending ?? []) {
      if (entry.assetGuid !== assetGuid) continue;
      pending!.delete(key);
      const previous = this.scenes.get(scene)?.get(key);
      if (previous) previous.refCount = entry.refCount;
      entry.dispose();
    }
  }

  materialFor(
    scene: Scene,
    assetGuid: string,
    options?: MaterialAcquireOptions,
  ): NodeMaterial | null {
    const key = cacheKey(assetGuid, options?.unlit, options?.instanceKey, options?.logicalSceneBuffers);
    const entry = this.scenes.get(scene)?.get(key) ?? this.pending.get(scene)?.get(key);
    if (!entry) return null;
    if (isRetired(entry, scene)) return null;
    return entry.material;
  }

  dispose(): void {
    this.invalidate();
  }
}
