import type { NodeMaterial } from "@babylonjs/core/Materials/Node/nodeMaterial";
import type { Observer } from "@babylonjs/core/Misc/observable";
import type { BaseTexture } from "@babylonjs/core/Materials/Textures/baseTexture";
import { FrameGraphTask } from "@babylonjs/core/FrameGraph/frameGraphTask";
import type { FrameGraph } from "@babylonjs/core/FrameGraph/frameGraph";
import type { FrameGraphTextureHandle } from "@babylonjs/core/FrameGraph/frameGraphTypes";
import type { FrameGraphRenderContext } from "@babylonjs/core/FrameGraph/frameGraphRenderContext";
import type { MaterialParameterValue } from "@haptic/bridge";
import { copyMaterialParameterValue, normalizeMaterialParameterOverrides } from "@haptic/core";
import {
  isMaterialParameterNode,
  type MaterialBuildPlan,
  type MaterialDiagnostic,
  type MaterialDocument,
} from "@haptic/shader-graph";
import { materialUnavailable, type MaterialLibrary } from "./material-library";
import { nodeMaterialTexturesSampleReady } from "./material-compiler";
import { Constants } from "@babylonjs/core/Engines/constants";
import { OwnedPostProcess } from "./owned-post-process";
import { fragmentDiscards } from "./full-target-clear";
import { LOGICAL_SCENE_SAMPLERS, type LogicalSceneBuffer } from "./logical-scene-texture-block";
import { POST_PROCESS_MATERIAL_MISSING_CODE, postProcessMaterialMissingMessage, type PostProcessStackDiagnostic } from "./post-process-material";

interface AuthoredPostProcessOptions {
  /** Caller-owned normalized view depth and encoded world normal, shared across entries. */
  logicalBuffers?: Partial<Record<LogicalSceneBuffer, FrameGraphTextureHandle>>;
  frameGraph: FrameGraph;
  library: MaterialLibrary;
  materialGuid: string;
  document: MaterialDocument | null;
  enabled?: boolean;
  parameters?: Record<string, MaterialParameterValue>;
  sourceTexture: FrameGraphTextureHandle;
  /** Unscaled scene color determines pass resolution, independent of order. */
  sceneColorTexture: FrameGraphTextureHandle;
  resolutionScale?: number;
  onDiagnostic?: (diagnostic: PostProcessStackDiagnostic) => void;
}

/**
 * Whether `block`'s program must decode its picture's colors, as Babylon's texture blocks choose it: a picture in an sRGB
 * format is decoded by the GPU, a Render Target Texture or a plain upload by the shader.
 */
function decodesInShader(block: { texture?: BaseTexture | null; convertToLinearSpace?: boolean }): boolean {
  return block.convertToLinearSpace === true && block.texture?.gammaSpace === true;
}

let nextInstance = 0;

/**
 * One authored post-process stack entry as a frame graph task; the scene
 * post-process graph chains one per enabled entry, in stack order. It does not
 * attach a camera pass or select a renderer. The task owns its material
 * instance; the graph owns all output textures.
 */
export class AuthoredPostProcessTask extends FrameGraphTask {
  readonly outputTexture: FrameGraphTextureHandle;
  private readonly instanceKey = `framegraph-post-process:${nextInstance++}`;
  private postProcess: OwnedPostProcess | null = null;
  private material: NodeMaterial | null = null;
  /** `decodesInShader` of each texture block when the pass's program was made. */
  private decoding: boolean[] = [];
  private buildObserver: Observer<NodeMaterial> | null = null;
  private acquired = false;
  private disposed = false;
  private failed = false;
  private generation = 0;
  private outputWidth = 0;
  private outputHeight = 0;
  private pending: Promise<void>;
  private document: MaterialDocument | null;
  private readonly options: AuthoredPostProcessOptions;
  private readonly parameters = new Map<string, MaterialParameterValue>();
  private readonly authoredParameters: Record<string, MaterialParameterValue>;
  private readonly requiredBuffers = new Set<LogicalSceneBuffer>();
  private readonly ownedPasses = new Set<OwnedPostProcess>();
  private readonly pendingWork = new Set<Promise<void>>();
  private readonly cleanupErrors = new Set<unknown>();
  private readonly pendingReleases = new Set<Promise<void>>();
  private readonly releaseErrors = new Set<unknown>();
  private resolveRelease!: () => void;
  private rejectRelease!: (error: unknown) => void;
  private readonly release = new Promise<void>((resolve, reject) => {
    this.resolveRelease = resolve;
    this.rejectRelease = reject;
  });
  private resolveDisposal!: () => void;
  private rejectDisposal!: (error: unknown) => void;
  private readonly disposal = new Promise<void>((resolve, reject) => {
    this.resolveDisposal = resolve;
    this.rejectDisposal = reject;
  });
  private get acquireOptions() { return { instanceKey: `${this.instanceKey}:${this.generation}`, logicalSceneBuffers: true }; }

  constructor(name: string, options: AuthoredPostProcessOptions) {
    super(name, options.frameGraph);
    void this.disposal.catch(() => {});
    void this.release.catch(() => {});
    this.options = { ...options,
      logicalBuffers: options.logicalBuffers ? { ...options.logicalBuffers } : undefined };
    this.document = options.document;
    super.disabled = options.enabled === false;
    this.outputTexture =
      options.frameGraph.textureManager.createDanglingHandle();
    this.authoredParameters = normalizeMaterialParameterOverrides(options.parameters);
    for (const [name, value] of Object.entries(this.authoredParameters))
      this.parameters.set(name, value);
    this.pending = this.replaceDocument(options.document);
  }

  override initAsync(): Promise<void> {
    return this.pending;
  }

  override get disabled(): boolean {
    return super.disabled;
  }

  override set disabled(value: boolean) {
    if (value === super.disabled) return;
    super.disabled = value;
    if (this.disposed) return;
    // Disabling detaches this generation. Pending native Effects retire safely.
    // A re-enabled pass compiles again with its replayable authored overrides.
    this.pending = this.replaceDocument(this.document);
  }

  /** Replace a graph/function revision without changing logical output handles. */
  replaceDocument(document: MaterialDocument | null): Promise<void> {
    if (this.disposed) return Promise.resolve();
    this.document = document;
    this.releaseMaterial();
    const generation = ++this.generation;
    this.failed = false;
    this.pending = this.disabled
      ? Promise.resolve()
      : this.prepare(document, generation);
    this.trackCleanup(this.pending);
    this.trackRelease(this.pending);
    return this.pending;
  }

  setParameter(name: string, value: MaterialParameterValue): boolean {
    if (
      this.disposed ||
      !this.document ||
      !this.options.library.acceptsParameter(this.document, name, value)
    )
      return false;
    if (
      this.acquired &&
      !this.options.library.setParameter(
        this._frameGraph.scene,
        this.options.materialGuid,
        name,
        value,
        this.acquireOptions,
      )
    )
      return false;
    this.parameters.set(name, copyMaterialParameterValue(value));
    return true;
  }

  getParameter(name: string): MaterialParameterValue | null {
    if (this.disposed) return null;
    if (this.acquired) return this.options.library.getParameter(
      this._frameGraph.scene, this.options.materialGuid, name, this.acquireOptions,
    );
    const value = this.parameters.get(name);
    return value ? copyMaterialParameterValue(value) : null;
  }

  resetParameter(name: string): boolean {
    if (this.disposed || !this.document?.nodes.some((node) =>
      isMaterialParameterNode(node.type) &&
      typeof node.properties.name === "string" && node.properties.name.trim() === name)) return false;
    const authored = this.authoredParameters[name];
    if (authored && this.setParameter(name, authored)) return true;
    if (this.acquired && !this.options.library.resetParameter(
      this._frameGraph.scene, this.options.materialGuid, name, this.acquireOptions,
    )) return false;
    this.parameters.delete(name);
    return true;
  }

  /** Compiled, enabled effect currently eligible to process scene color. */
  get isActive(): boolean {
    return !this.disposed && !this.disabled && !this.failed && this.isReady() && !this.failed;
  }

  override isReady(): boolean {
    if (this.disposed || this.disabled || this.failed) return true;
    for (const block of this.material?.getTextureBlocks() ?? []) {
      if (block.texture?.loadingError) {
        this.fail(
          "A Texture of a Post-Process Material failed to load, so the pass is skipped. Reimport it, or choose another Texture.",
        );
        return true;
      }
    }
    const effect = this.postProcess?.getEffect();
    const error = effect?.getCompilationError();
    if (error) {
      this.fail(error);
      return true;
    }
    if (!this.material || !this.postProcess || !nodeMaterialTexturesSampleReady(this.material)) return false;
    if (!this.decodesPictures(this.material)) this.createPostProcess(this.material);
    return this.postProcess.isReady();
  }

  /**
   * Whether the pass's program decodes each picture as it needs now. Its defines are its own, which marking the Material
   * dirty does not reach: a picture of another kind, set on a Texture Parameter or known once it has loaded, needs
   * another program.
   */
  private decodesPictures(material: NodeMaterial): boolean {
    const blocks = material.getTextureBlocks();
    // A graph that builds again makes its pass when it is done (`buildObserver`).
    if (blocks.length !== this.decoding.length) return true;
    for (let index = 0; index < blocks.length; index++) if (decodesInShader(blocks[index]!) !== this.decoding[index]) return false;
    return true;
  }

  override record(skipCreationOfDisabledPasses = false): void {
    const manager = this._frameGraph.textureManager;
    const creation = manager.getTextureCreationOptions(
      this.options.sceneColorTexture,
    );
    const size = manager.getTextureAbsoluteDimensions(creation);
    const scale = Math.min(1, Math.max(0.1, this.options.resolutionScale ?? 1));
    creation.size = {
      width: Math.max(1, Math.round(size.width * scale)),
      height: Math.max(1, Math.round(size.height * scale)),
    };
    // Every build and resize re-records; execution reuses this absolute size.
    this.outputWidth = creation.size.width;
    this.outputHeight = creation.size.height;
    creation.sizeIsPercentage = false;
    creation.options.samples = 1;
    manager.resolveDanglingHandle(
      this.outputTexture,
      undefined,
      this.name,
      creation,
    );
    const pass = this._frameGraph.addRenderPass(this.name);
    pass.addDependencies(this.options.sourceTexture);
    // The supplied set is stable for this task's lifetime. A hot replacement
    // or re-enabled entry may start reading any of these already-owned handles
    // without rebuilding the graph, so retain them before native aliasing runs.
    for (const handle of Object.values(this.options.logicalBuffers ?? {}))
      if (handle !== undefined) pass.addDependencies(handle);
    pass.setRenderTarget(this.outputTexture);
    pass.setExecuteFunc((context) => this.executePostProcess(context));
    if (!skipCreationOfDisabledPasses) {
      const disabled = this._frameGraph.addRenderPass(
        `${this.name}_disabled`,
        true,
      );
      disabled.addDependencies(this.options.sourceTexture);
      disabled.setRenderTarget(this.outputTexture);
      disabled.setExecuteFunc((context) =>
        context.copyTexture(this.options.sourceTexture),
      );
    }
  }

  /**
   * Whether this frame's pass writes every pixel and channel of its output (`full-target-clear.ts`): the copy that
   * stands in for an unready or failed effect always does; the authored effect does unless it blends or may discard
   * (a Custom GLSL node can).
   */
  coversOutput(): boolean {
    const postProcess = this.postProcess;
    if (!this.isReady() || this.failed || !postProcess) return true;
    return postProcess.alphaMode === Constants.ALPHA_DISABLE && !fragmentDiscards(postProcess.getEffect());
  }

  private executePostProcess(context: FrameGraphRenderContext): void {
    const postProcess = this.postProcess;
    if (!this.isReady() || this.failed || !postProcess) {
      context.copyTexture(this.options.sourceTexture);
      return;
    }
    postProcess.width = this.outputWidth;
    postProcess.height = this.outputHeight;
    let bindingError: unknown;
    let bindingFailed = false;
    const applied = context.applyFullScreenEffect(
      postProcess.drawWrapper,
      () => {
        // Babylon's full-screen helper restores Engine state after this callback,
        // but not when it throws. Catch here, then overwrite this output below.
        try {
          const effect = postProcess.apply();
          if (!effect)
            throw new Error("Post-process effect became unavailable");
          context.bindTextureHandle(
            effect,
            "textureSampler",
            this.options.sourceTexture,
          );
          for (const resource of this.requiredBuffers)
            context.bindTextureHandle(effect, LOGICAL_SCENE_SAMPLERS[resource], this.options.logicalBuffers![resource]!);
        } catch (error) {
          bindingFailed = true;
          bindingError = error;
        }
      },
    );
    if (bindingFailed) this.fail(String(bindingError));
    if (!applied || this.failed)
      context.copyTexture(this.options.sourceTexture);
  }

  private async prepare(
    document: MaterialDocument | null,
    generation: number,
  ): Promise<void> {
    if (!document || document.domain !== "postProcess") {
      if (document) this.fail("A post-process pass's Material is not a Post-Process Material, so the pass is skipped. Choose a Material whose Domain is Post-Process.", { code: "material.framegraph.domain" });
      else this.fail(postProcessMaterialMissingMessage(), { code: POST_PROCESS_MATERIAL_MISSING_CODE });
      return;
    }
    try {
      const compiled = this.options.library.acquire(
        this._frameGraph.scene,
        this.options.materialGuid,
        document,
        {
          ...this.acquireOptions,
          validatePlan: (plan) => unsupportedLogicalBuffers(plan, this.options.logicalBuffers),
        },
      );
      if (materialUnavailable(compiled)) {
        this.fail(
          compiled.diagnostics[0]?.message ?? "Material compilation failed",
          compiled.diagnostics[0],
        );
        return;
      }
      this.acquired = true;
      for (const resource of ["sceneDepth", "sceneNormal"] as const)
        if (compiled.plan.bufferRequirements[resource]) this.requiredBuffers.add(resource);
      this.material = compiled.material;
      const diagnostics = await compiled.ready;
      if (this.disposed || this.generation !== generation) return;
      if (diagnostics.length) {
        this.fail(diagnostics[0]!.message, diagnostics[0]);
        return;
      }
      for (const [name, value] of this.parameters) {
        if (!this.setParameter(name, value))
          this.options.onDiagnostic?.({ materialGuid: this.options.materialGuid, code: "material.parameter",
            message: `Post-Process Material parameter "${name}" does not exist or has another type, so it keeps its default. Choose another parameter, or change its value.` });
      }
      this.createPostProcess(compiled.material);
      this.buildObserver = compiled.material.onBuildObservable.add(() => {
        if (!this.disposed && this.generation === generation)
          this.createPostProcess(compiled.material);
      });
    } catch (error) {
      if (!this.disposed && this.generation === generation)
        this.fail(String(error));
    }
  }

  private createPostProcess(material: NodeMaterial): void {
    this.failed = false;
    this.retirePass(this.postProcess);
    this.postProcess = new OwnedPostProcess(this.name, "", {
      engine: this._frameGraph.engine,
      blockCompilation: true,
      shaderLanguage: material.shaderLanguage,
    });
    this.postProcess.externalTextureSamplerBinding = true;
    this.ownedPasses.add(this.postProcess);
    this.decoding = material.getTextureBlocks().map(decodesInShader);
    material.createEffectForPostProcess(this.postProcess);
  }

  private fail(message: string, diagnostic?: Pick<MaterialDiagnostic, "code" | "nodeId">): void {
    if (this.failed || this.disposed) return;
    this.failed = true;
    this.options.onDiagnostic?.({
      message,
      code: diagnostic?.code ?? "material.framegraph",
      nodeId: diagnostic?.nodeId,
      materialGuid: this.options.materialGuid,
    });
  }

  private releaseMaterial(): void {
    this.requiredBuffers.clear();
    if (this.buildObserver)
      this.material?.onBuildObservable.remove(this.buildObserver);
    this.buildObserver = null;
    this.retirePass(this.postProcess);
    this.postProcess = null;
    this.material = null;
    const passes = [...this.ownedPasses];
    this.ownedPasses.clear();
    if (this.acquired) {
      this.acquired = false;
      // A replacement uses a distinct library key: a late old release must not
      // decrement the replacement or let library publication dispose this owner.
      const acquireOptions = this.acquireOptions;
      const release = () => this.options.library.release(
        this._frameGraph.scene,
        this.options.materialGuid,
        acquireOptions,
      );
      let released: Promise<void>;
      if (passes.every((pass) => pass.isReleased)) {
        try { release(); released = Promise.resolve(); }
        catch (error) { released = Promise.reject(error); }
      } else {
        released = Promise.all(passes.map((pass) => pass.whenReleased())).then(release);
      }
      // Even if a deadline reports uncertain cleanup, retain the library owner
      // until actual release. Do not leave its later failure unobserved.
      void released.catch(() => {});
      this.trackRelease(released);
      const cleanup = Promise.all(passes.map((pass) => pass.whenDisposed())).then(() => released);
      void cleanup.catch(() => {});
      this.trackCleanup(cleanup);
    }
  }

  private trackCleanup(work: Promise<void>): void {
    this.pendingWork.add(work);
    void work.then(
      () => { this.pendingWork.delete(work); },
      (error) => { this.pendingWork.delete(work); this.cleanupErrors.add(error); },
    );
  }

  private trackRelease(work: Promise<void>): void {
    this.pendingReleases.add(work);
    void work.then(
      () => { this.pendingReleases.delete(work); },
      (error) => { this.pendingReleases.delete(work); this.releaseErrors.add(error); },
    );
  }

  private retirePass(pass: OwnedPostProcess | null): void {
    if (!pass) return;
    pass.dispose();
    this.trackCleanup(pass.whenDisposed());
    if (pass.isReleased) this.ownedPasses.delete(pass);
    else void pass.whenReleased().then(() => this.ownedPasses.delete(pass), () => {});
  }

  /** CPU/native ownership only; a managed GPU lease drains separately afterward. */
  whenDisposed(): Promise<void> { return this.disposal; }
  /** Actual native/material release; resolving this permits host Scene disposal. */
  whenReleased(): Promise<void> { return this.release; }

  override dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    try { this.releaseMaterial(); } catch (error) { this.cleanupErrors.add(error); this.releaseErrors.add(error); }
    this.generation++;
    try { super.dispose(); } catch (error) { this.cleanupErrors.add(error); this.releaseErrors.add(error); }
    void Promise.allSettled(this.pendingWork).then(() => {
      if (this.cleanupErrors.size) this.rejectDisposal(new AggregateError(this.cleanupErrors, "Authored post-process cleanup failed"));
      else this.resolveDisposal();
    });
    void Promise.allSettled(this.pendingReleases).then(() => {
      if (this.releaseErrors.size) this.rejectRelease(new AggregateError(this.releaseErrors, "Authored post-process release failed"));
      else this.resolveRelease();
    });
  }
}

function unsupportedLogicalBuffers(
  plan: MaterialBuildPlan,
  buffers?: AuthoredPostProcessOptions["logicalBuffers"],
): MaterialDiagnostic | undefined {
  const resource = plan.bufferRequirements.sceneDepth && buffers?.sceneDepth === undefined
    ? "sceneDepth"
    : plan.bufferRequirements.sceneNormal && buffers?.sceneNormal === undefined
      ? "sceneNormal"
      : null;
  if (!resource) return undefined;
  return {
    severity: "error",
    code: "material.framegraph.buffer",
    message: `The authored FrameGraph adapter requires a shared ${resource === "sceneDepth" ? "Scene Depth" : "Scene Normal"} buffer`,
    nodeId: plan.operations.find(
      (operation) => operation.nodeType === `input.${resource}`,
    )?.id,
  };
}
