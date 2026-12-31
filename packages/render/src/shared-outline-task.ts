// Its FrameGraph work needs Babylon's engine extensions on any Engine, including one a caller made without createEngine.
import "./babylon-registrations";
import type { Camera } from "@babylonjs/core/Cameras/camera";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { Constants } from "@babylonjs/core/Engines/constants";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import { EffectWrapper } from "@babylonjs/core/Materials/effectRenderer";
import { ShaderLanguage } from "@babylonjs/core/Materials/shaderLanguage";
import { Color4 } from "@babylonjs/core/Maths/math.color";
import { Matrix } from "@babylonjs/core/Maths/math.vector";
import { FrameGraphTask } from "@babylonjs/core/FrameGraph/frameGraphTask";
import type { FrameGraph } from "@babylonjs/core/FrameGraph/frameGraph";
import type { FrameGraphRenderContext } from "@babylonjs/core/FrameGraph/frameGraphRenderContext";
import type { Effect } from "@babylonjs/core/Materials/effect";
import type { FrameGraphTextureHandle } from "@babylonjs/core/FrameGraph/frameGraphTypes";
import type { FrameGraphRenderPass } from "@babylonjs/core/FrameGraph/Passes/renderPass";
import {
  availableManagedRenderBytes, beginManagedRenderAllocation, releaseManagedRenderLeaseAfterDisposal,
  type ManagedRenderLease,
} from "./managed-render-resources";
import { isTwoDViewCamera } from "./ortho-depth-fit";
import type { RenderTargetShortfall } from "./render-target-shortfall";
import { managedRenderTextureResource } from "./render-target-resource-cost";
import { retireOwnedEffect, type OwnedEffectRetirement } from "./owned-effect-retirement";
import {
  SHARED_OUTLINE_GROUPS, SharedOutlineView,
  type SharedOutlineGroup,
} from "./shared-outline";
import {
  registerSharedOutlineShaders, SHARED_OUTLINE_COMPOSE_SHADER, SHARED_OUTLINE_DEPTH_SEED_SHADER, SHARED_OUTLINE_TILES_SHADER,
} from "./shared-outline-shaders";
import { SHARED_OUTLINE_STROKE_SAMPLERS, SHARED_OUTLINE_STROKE_UNIFORMS, SHARED_OUTLINE_TILE, strokeTileReach } from "./shared-outline-stroke";
import { outsideReadinessProbeScope } from "./readiness-scope";
import { SharedOutlineMaskRenderer } from "./shared-outline-mask";
import { EffectCompileFailure } from "./effect-compile-failure";
import { discardPassDepth } from "./framegraph-logical-buffers";
import { LightNeutralObjectRendererTask } from "./light-neutral-tasks";

/**
 * A group's mask, whose one render pass clears its identities and depth as it starts, then takes the scene's depth where
 * the mask is seeded: passes of their own before it would each store both targets for the next to load.
 */
class OutlineMaskTask extends LightNeutralObjectRendererTask {
  /** What the pass draws before its meshes, set as it records. */
  start: ((context: FrameGraphRenderContext) => void) | undefined;
  protected override _prepareRendering(context: FrameGraphRenderContext, depthEnabled: boolean) {
    this.start?.(context);
    return super._prepareRendering(context, depthEnabled);
  }
}

type MaskRecord = {
  group: SharedOutlineGroup;
  mask: FrameGraphTextureHandle;
  depth: FrameGraphTextureHandle;
  objects: OutlineMaskTask;
  renderer: SharedOutlineMaskRenderer;
  drawPass?: FrameGraphRenderPass;
  /** Meshes whose programs were last probed ready, while the group stayed active: the group's list itself when it was all of it. */
  probed?: readonly AbstractMesh[];
  /** The list an inactive group holds. */
  inactive: AbstractMesh[];
};

/** What a mask holds where no outlined mesh shows. */
const NO_IDENTITY = new Color4(0, 0, 0, 0);

export interface SharedOutlineTaskOptions {
  /**
   * Another pass composites the stroke (a Display Color pass, as its last stage): the task records its mask passes
   * only, with no composition pass and no composition Effect, and that pass declares `strokeTextures`, sets their
   * sampling (`setStrokeSampling`) and binds the stroke (`bindStroke`) with the shared stroke include
   * (`shared-outline-stroke.ts`). The pass must run after this task, at `targetTexture`'s size.
   */
  externalCompose?: boolean;
  /**
   * The only groups the task draws; every group when omitted. Pixel Art gives a view two tasks: one with the groups its
   * picture's lines come from, whose masks hold the picture's samples, and one with an editor's selection, composed at
   * the output's size.
   */
  groups?: readonly SharedOutlineGroup[];
}

const outlineTiles = (width: number, height: number) => ({ width: Math.ceil(width / SHARED_OUTLINE_TILE), height: Math.ceil(height / SHARED_OUTLINE_TILE) });

/**
 * What an outline task of this size and so many groups takes of graphics memory: RGBA8 ID + depth32 per group at most
 * (the through and selection groups may share one depth), with no hidden MSAA/mipmap allocation, and the RGBA8 blocks.
 */
export function sharedOutlineTargetBytes(width: number, height: number, groups: number): number {
  const tiles = outlineTiles(width, height);
  return width * height * 8 * groups + tiles.width * tiles.height * 4;
}

/** Shared outline masks and composition with a bounded per-view pass budget. */
export class FrameGraphSharedOutlineTask extends FrameGraphTask {
  camera!: Camera;
  /**
   * The image the strokes land on; its size is the masks' and the stroke's pixels. The task blends onto it, unless the
   * composition is external (`externalCompose`): it is then a texture of the composing pass's size, which the task only
   * measures.
   */
  targetTexture!: FrameGraphTextureHandle;
  /**
   * The view's scene depth as its object pass left it, single-sample (resolved where the pass is multisampled). With
   * it, and when it is the target's size, the strict mask starts from a copy of it and its pass draws the outlined
   * meshes and only the occluders that depth lacks (`writesSceneDepth`), instead of every occluder again. Set it before
   * the task records: the copy's program compiles from then on, and never in a task without it (an editor viewport's).
   */
  get sceneDepthTexture(): FrameGraphTextureHandle | undefined { return this.sceneDepth; }
  set sceneDepthTexture(texture: FrameGraphTextureHandle | undefined) {
    this.sceneDepth = texture;
    if (texture !== undefined) this.seed ??= new EffectWrapper({
      name: `${this.name} Depth Seed`, engine: this._frameGraph.engine, useShaderStore: true,
      fragmentShader: SHARED_OUTLINE_DEPTH_SEED_SHADER,
      uniformNames: ["sampleSpread"], samplerNames: ["sceneDepth"],
      shaderLanguage: ShaderLanguage.GLSL,
      onError: this.compileFailure.for(`${this.name} Depth Seed`),
    });
  }
  private sceneDepth: FrameGraphTextureHandle | undefined;
  /** `targetTexture` with the strokes blended on; never resolved when the composition is external. */
  readonly outputTexture: FrameGraphTextureHandle;
  readonly view: SharedOutlineView;
  /** Whether another pass composites the stroke (`SharedOutlineTaskOptions.externalCompose`). */
  readonly externalCompose: boolean;
  /**
   * The groups this task draws, fixed as it is built: those active then, and those its view keeps
   * (`SharedOutlineView.keepGroups`). Any other group's targets and passes are never created (the selection group never
   * is in Play, which has no selection). A group that activates later needs a new graph (`coversActiveGroups`); one that
   * deactivates keeps its targets, its passes disabled, until the graph is
   * built again, so outlines a script toggles each tick rebuild the graph at most once per group. Emptied where the
   * ledger has no room for their targets (`shortfall`).
   */
  groups: readonly SharedOutlineGroup[];
  /** Set as the task records without room for its targets: it draws nothing until the graph is built again. */
  shortfall: RenderTargetShortfall | undefined;
  /** The groups the task may draw (`SharedOutlineTaskOptions.groups`). */
  private readonly allowed: readonly SharedOutlineGroup[];
  private readonly masks: MaskRecord[] = [];
  /** The composition's own Effect; none when the composition is external. */
  private readonly compose: EffectWrapper | undefined;
  /** Copies the scene's depth into the strict mask's; made with `sceneDepthTexture`. */
  private seed: EffectWrapper | undefined;
  /**
   * Marks the blocks of the masks with a silhouette in or beside them (`SHARED_OUTLINE_TILES_SHADER`), which the stroke
   * reads first. Made once something is outlined, or a rehearsal asks: a view that only keeps a group's targets compiles
   * nothing for them before its first frame.
   */
  private tile: EffectWrapper | undefined;
  /** The program the pass that composes externally draws the stroke with, where it draws without one while nothing is outlined. */
  strokeProgram: { isReady(): boolean } | undefined;
  private tiles: FrameGraphTextureHandle | undefined;
  private tilePass: FrameGraphRenderPass | undefined;
  /** Whether the strict mask is seeded from `sceneDepthTexture` (decided as the task records). */
  private seeded = false;
  /** Set once the compose or a mask shader fails to compile. */
  readonly compileFailure = new EffectCompileFailure();
  private readonly inverseProjection = Matrix.Identity();
  /** Each group's `SharedOutlineView.strokeArea` in pixels, as `strokeAreas` takes them. */
  private readonly areas: number[] = SHARED_OUTLINE_GROUPS.flatMap(() => [0, 0, 0, 0]);
  private composePass: FrameGraphRenderPass | undefined;
  /** The masks, their marked blocks and the strict group's depth, which the stroke samples; set as the task records. */
  private strokeInputs: FrameGraphTextureHandle[] = [];
  private strictDepth: FrameGraphTextureHandle | undefined;
  /** Whether this frame's masks can hold a stroke (`sync`); false keeps every group's stroke unread. */
  private strokesDrawn = false;
  /** The composition's pass this frame draws for its program's first draw alone (`SharedOutlineView.rehearsePasses`). */
  private rehearsing: "tiles" | "stroke" | undefined;
  private tilesRehearsed = false;
  private lease: ManagedRenderLease | undefined;
  private width = 0;
  private height = 0;
  private committed = false;
  private disposed = false;
  private readonly retirements: OwnedEffectRetirement[] = [];
  private released: Promise<void> | undefined;
  private resolveGraphRelease!: () => void;
  private readonly graphReleased = new Promise<void>((resolve) => { this.resolveGraphRelease = resolve; });

  constructor(name: string, graph: FrameGraph, view: SharedOutlineView, options: SharedOutlineTaskOptions = {}) {
    super(name, graph);
    if (view.scene !== graph.scene || view.isDisposed) throw new Error("Shared outline view does not belong to the live graph Scene.");
    this.view = view;
    this.externalCompose = options.externalCompose ?? false;
    this.allowed = options.groups ?? SHARED_OUTLINE_GROUPS;
    this.groups = this.allowed.filter((group) => view.plansGroup(group));
    this.outputTexture = graph.textureManager.createDanglingHandle();
    registerSharedOutlineShaders();
    this.compose = this.externalCompose ? undefined : new EffectWrapper({
      name: `${name} Compose`, engine: graph.engine, useShaderStore: true,
      fragmentShader: SHARED_OUTLINE_COMPOSE_SHADER,
      uniformNames: [...SHARED_OUTLINE_STROKE_UNIFORMS],
      samplerNames: [...SHARED_OUTLINE_STROKE_SAMPLERS],
      shaderLanguage: ShaderLanguage.GLSL,
      onError: this.compileFailure.for(`${name} Compose`),
    });
    if (view.active) this.makeTile();
    view.rehearseAgain();
    this.onBeforeTaskExecute.add(() => { this.view.owner.releaseDepartedIdentities(); this.sync(true); });
  }
  private makeTile(): EffectWrapper {
    return this.tile ??= new EffectWrapper({
      name: `${this.name} Tiles`, engine: this._frameGraph.engine, useShaderStore: true,
      fragmentShader: SHARED_OUTLINE_TILES_SHADER,
      uniformNames: ["screenSize", "activeGroups", "tileReach", "strokeAreas"], samplerNames: SHARED_OUTLINE_GROUPS.map((group) => `${group}Mask`),
      shaderLanguage: ShaderLanguage.GLSL,
      onError: this.compileFailure.for(`${this.name} Tiles`),
    });
  }
  /** Whether the programs that compose the masks are ready; every one is asked, so each starts its own compilation. */
  private composeReady(): boolean {
    const tile = !this.masks.length || this.makeTile().isReady(), stroke = this.strokeProgram?.isReady() ?? true;
    return (this.compose?.isReady() ?? true) && tile && stroke;
  }
  /** Whether this frame's composition draws, for its strokes or as a rehearsal: an external one then draws with its `strokeProgram`. */
  get composes(): boolean { return this.view.active || this.rehearsing === "stroke"; }
  /** Whether every group the view plans has its targets here; when not, the graph must be built again. */
  coversActiveGroups(): boolean {
    return this.shortfall !== undefined || this.allowed.every((group) => this.groups.includes(group) || !this.view.plansGroup(group));
  }
  /** Whether `group` has its targets here and is active this frame. */
  private drawsGroup(group: SharedOutlineGroup): boolean { return this.view.active && this.groups.includes(group) && this.view.groupActive(group); }
  /** Whether the strict mask's pass runs seeded from the scene's depth this frame. */
  private get seeds(): boolean { return this.seeded && this.drawsGroup("strict"); }
  /** The render passes: the compose (unless external), each active group's mask, and the masks' blocks. */
  get drawingPassCount(): number {
    if (!this.view.active) return 0;
    const groups = this.groups.filter((group) => this.drawsGroup(group)).length;
    return (this.externalCompose ? 0 : 1) + groups + (this.masks.length ? 1 : 0);
  }
  /** The copies of the scene's depth those passes draw: one where the strict mask is seeded from it. */
  get depthCopies(): number { return this.seeds ? 1 : 0; }
  /**
   * Whether a stroke can show this frame: the view is active and a mask can hold an identity (`sync`). An external
   * composition reads no mask in a frame without one (`bindStroke` sets every group inactive).
   */
  get strokesShow(): boolean { return this.view.active && this.strokesDrawn; }
  /** The textures the stroke samples, for the composing pass's dependencies: each group's mask, their blocks and the strict depth. */
  get strokeTextures(): readonly FrameGraphTextureHandle[] { return this.strokeInputs; }
  /**
   * Nearest sampling for the masks and the depth the stroke reads (it decodes identities and compares depths texel by
   * texel), and filtered for their blocks, whose one read mixes the four nearest.
   */
  setStrokeSampling(context: FrameGraphRenderContext): void {
    for (const handle of this.strokeInputs)
      context.setTextureSamplingMode(handle, handle === this.tiles ? Texture.BILINEAR_SAMPLINGMODE : Texture.NEAREST_SAMPLINGMODE);
  }
  /** Tiles across and down: whole blocks over every pixel. */
  private get tileSize(): { width: number; height: number } {
    return outlineTiles(this.width, this.height);
  }
  /** What the stroke and the blocks both read of the groups: which draw this frame, and where their strokes can be. */
  private bindGroups(effect: Effect): void {
    const drawn = this.strokesShow;
    effect.setFloat2("screenSize", this.width, this.height);
    effect.setFloat3("activeGroups", ...SHARED_OUTLINE_GROUPS.map((group) => drawn && this.drawsGroup(group) ? 1 : 0) as [number, number, number]);
    SHARED_OUTLINE_GROUPS.forEach((group, index) => {
      const { minX, maxX, minY, maxY } = this.view.strokeArea(group);
      this.areas.splice(index * 4, 4, (minX * 0.5 + 0.5) * this.width, (minY * 0.5 + 0.5) * this.height,
        (maxX * 0.5 + 0.5) * this.width, (maxY * 0.5 + 0.5) * this.height);
    });
    effect.setArray4("strokeAreas", this.areas);
  }
  /**
   * Binds this frame's stroke uniforms and samplers on `effect`, which includes the shared stroke. A group without
   * targets, or every group in a frame where no stroke can show, reads as inactive, so its samplers are never read; each
   * still takes a texture that is never a render target (its own style table), since WebGL rejects a draw whose
   * program's samplers could read the target it draws into.
   */
  bindStroke(context: FrameGraphRenderContext, effect: Effect): void {
    this.bindGroups(effect);
    effect.setFloat2("tableSize", this.view.tableWidth, this.view.tableHeight);
    effect.setFloat("maximumWidth", this.view.maximumWidth);
    effect.setFloat3("maximumWidths", ...SHARED_OUTLINE_GROUPS.map((group) => this.view.maximumWidthForGroup(group)) as [number, number, number]);
    // A 2D view's camera stands wherever its depth fits, so its distance fades nothing, as it makes no fog.
    effect.setFloat("distanceFadeEnabled", this.view.distanceFadeEnabled && !isTwoDViewCamera(this.camera) ? 1 : 0);
    effect.setFloat("reverseDepth", this._frameGraph.engine.useReverseDepthBuffer ? 1 : 0);
    this.camera.getProjectionMatrix().invertToRef(this.inverseProjection);
    effect.setMatrix("inverseProjection", this.inverseProjection);
    effect.setFloat2("depthRange", 2, -1);
    const { width, height } = this.tileSize;
    effect.setFloat2("tilePixels", width * SHARED_OUTLINE_TILE, height * SHARED_OUTLINE_TILE);
    if (this.tiles !== undefined) context.bindTextureHandle(effect, "strokeTiles", this.tiles);
    else effect.setTexture("strokeTiles", this.view.styleTexture("strict"));
    for (const group of SHARED_OUTLINE_GROUPS) {
      const style = this.view.styleTexture(group);
      const record = this.masks.find((entry) => entry.group === group);
      if (record) context.bindTextureHandle(effect, `${group}Mask`, record.mask);
      else effect.setTexture(`${group}Mask`, style);
      effect.setTexture(`${group}Style`, style);
    }
    if (this.strictDepth !== undefined) context.bindTextureHandle(effect, "strictDepth", this.strictDepth);
    else effect.setTexture("strictDepth", this.view.styleTexture("strict"));
  }
  override getClassName(): string { return "FrameGraphSharedOutlineTask"; }

  override record(): void {
    if (this.targetTexture === undefined || !this.camera) throw new Error("Shared outline task needs targetTexture and camera.");
    const graph = this._frameGraph;
    const textures = graph.textureManager;
    const size = textures.getTextureDescription(this.targetTexture).size;
    this.width = size.width; this.height = size.height;
    if (!this.externalCompose) textures.resolveDanglingHandle(this.outputTexture, this.targetTexture);
    const sceneDepth = this.sceneDepthTexture;
    const depthSize = sceneDepth === undefined ? undefined : textures.getTextureDescription(sceneDepth).size;
    // A scene depth of another size (an authored chain at its own resolution) is not this mask's pixels.
    this.seeded = depthSize?.width === this.width && depthSize.height === this.height;
    if (!this.masks.length && this.groups.length) {
      const tiles = this.tileSize;
      const bytes = sharedOutlineTargetBytes(this.width, this.height, this.groups.length);
      this.lease = beginManagedRenderAllocation(graph.engine, bytes);
      if (!this.lease) {
        this.shortfall = { features: ["outlines"], bytes, free: availableManagedRenderBytes(graph.engine) };
        this.groups = [];
        this.view.endRehearsal();
      }
      for (const group of this.groups) {
        const create = (suffix: string, format: number, type: number) => textures.createRenderTargetTexture(`${this.name} ${group} ${suffix}`, {
          size: { width: this.width, height: this.height }, sizeIsPercentage: false,
          options: { createMipMaps: false, samples: 1, formats: [format], types: [type], useSRGBBuffers: [false] },
        });
        const mask = create("Identity", Constants.TEXTUREFORMAT_RGBA, Constants.TEXTURETYPE_UNSIGNED_BYTE);
        const depth = create("Depth", Constants.TEXTUREFORMAT_DEPTH32_FLOAT, Constants.TEXTURETYPE_FLOAT);
        // Mask draws use pass-owned programs or authored outlineMask variants with
        // no lighting, so the pass skips Babylon's per-pass light flag toggles.
        const objects = new OutlineMaskTask(`${this.name} ${group} Mask`, graph, graph.scene, { doNotChangeAspectRatio: false });
        objects.targetTexture = mask; objects.depthTexture = depth;
        // One list per group for the task's lifetime: `sync` swaps only its meshes.
        const inactive: AbstractMesh[] = [];
        objects.camera = this.camera; objects.objectList = { meshes: inactive, particleSystems: [] };
        objects.disableImageProcessing = true;
        objects.renderParticles = false; objects.renderSprites = false;
        objects.enableBoundingBoxRendering = false; objects.enableOutlineRendering = false;
        objects.depthTest = true; objects.depthWrite = true;
        this.view.owner.registerRenderPass(objects.objectRenderer.renderPassId);
        const record: MaskRecord = { group, mask, depth, objects, inactive,
          renderer: new SharedOutlineMaskRenderer(objects.objectRenderer, this.view, group, this.compileFailure) };
        // The stroke compares depths only of the strict group: nothing reads another's after its pass, which clears it.
        if (group !== "strict") objects.objectRenderer.onFinishRenderingObservable.add(() => {
          if (record.drawPass) discardPassDepth(graph.engine, record.drawPass);
        });
        this.masks.push(record);
      }
      if (this.lease) this.tiles = textures.createRenderTargetTexture(`${this.name} Tiles`, {
        size: tiles, sizeIsPercentage: false,
        options: { createMipMaps: false, samples: 1, formats: [Constants.TEXTUREFORMAT_RGBA], types: [Constants.TEXTURETYPE_UNSIGNED_BYTE], useSRGBBuffers: [false] },
      });
    }
    this.sync();
    const layout = graph.engine.buildTextureLayout([true]);
    for (const record of this.masks) {
      const seed = record.group === "strict" && this.seeded ? sceneDepth : undefined;
      record.drawPass = record.objects.record(true);
      record.objects.start = (context) => {
        // A clear honours the depth write mask, which the passes before this one may leave off.
        graph.engine.setDepthWrite(true);
        context.clearAttachments(NO_IDENTITY, layout, true, true, false);
        if (seed !== undefined) this.drawSeed(context, seed);
      };
      if (seed !== undefined) record.drawPass.addDependencies(seed);
      record.renderer.overSceneDepth = seed !== undefined;
    }
    // Every drawn group's mask, but only the strict group's depth: the others end with their own mask pass, so the
    // graph's allocator gives the through and selection passes one depth target in turn.
    this.strictDepth = this.masks.find((record) => record.group === "strict")?.depth;
    if (this.tiles !== undefined) this.recordTiles(this.tiles);
    this.strokeInputs = [...this.masks.map((record) => record.mask), this.tiles, this.strictDepth].filter((handle) => handle !== undefined);
    if (!this.externalCompose) this.recordCompose();
    this.sync();
  }
  /** The masks' blocks: one small draw over all of them. */
  private recordTiles(target: FrameGraphTextureHandle): void {
    const pass = this._frameGraph.addRenderPass(`${this.name} Tiles`), masks = this.masks.map((record) => record.mask);
    this.tilePass = pass;
    pass.setRenderTarget(target);
    pass.addDependencies(masks);
    pass.setInitializeFunc((context) => { for (const mask of masks) context.setTextureSamplingMode(mask, Texture.NEAREST_SAMPLINGMODE); });
    pass.setExecuteFunc((context) => {
      const tile = this.makeTile(), effect = tile.effect;
      context.applyFullScreenEffect(tile.drawWrapper, () => {
        effect.setFloat2("scale", 1, 1);
        this.bindGroups(effect);
        effect.setFloat3("tileReach", ...SHARED_OUTLINE_GROUPS.map((group) => strokeTileReach(this.view.maximumWidthForGroup(group))) as [number, number, number]);
        for (const group of SHARED_OUTLINE_GROUPS) {
          const record = this.masks.find((entry) => entry.group === group);
          if (record) context.bindTextureHandle(effect, `${group}Mask`, record.mask);
          else effect.setTexture(`${group}Mask`, this.view.styleTexture(group));
        }
      });
    });
  }
  /** The composition's own pass: the stroke blended onto the target (`ALPHA_COMBINE`). */
  private recordCompose(): void {
    const pass = this._frameGraph.addRenderPass(`${this.name} Compose`);
    this.composePass = pass;
    pass.setRenderTarget(this.outputTexture);
    pass.addDependencies(this.strokeInputs);
    pass.setInitializeFunc((context) => this.setStrokeSampling(context));
    pass.setExecuteFunc((context) => {
      if (!this.composes) return;
      const compose = this.compose!;
      context.applyFullScreenEffect(compose.drawWrapper, () => {
        // FrameGraph binds the DrawWrapper directly, so EffectWrapper's
        // onApply default for the native postprocess vertex shader does not run.
        compose.effect.setFloat2("scale", 1, 1);
        this.bindStroke(context, compose.effect);
      }, undefined, false, false, false, false, Constants.ALPHA_COMBINE);
    });
  }
  /** The strict mask's depth, cleared, takes the scene's: one full-screen draw in place of every occluder that depth holds. */
  private drawSeed(context: FrameGraphRenderContext, sceneDepth: FrameGraphTextureHandle): void {
    const engine = this._frameGraph.engine, seed = this.seed!, effect = seed.effect;
    const samples = this._frameGraph.textureManager.getTextureDescription(sceneDepth).options.samples ?? 1, spread = samples > 1 ? 1 : 0;
    context.setTextureSamplingMode(sceneDepth, Texture.NEAREST_SAMPLINGMODE);
    context.applyFullScreenEffect(seed.drawWrapper, () => {
      // The context turns depth writes off for a full-screen draw; this one exists to write depth, whatever it holds.
      engine.setDepthWrite(true);
      engine.setDepthFunction(Constants.ALWAYS);
      effect.setFloat2("scale", 1, 1);
      effect.setFloat3("sampleSpread", spread / this.width, spread / this.height, engine.useReverseDepthBuffer ? 1 : 0);
      context.bindTextureHandle(effect, "sceneDepth", sceneDepth);
    }, undefined, true, false, true);
  }
  /**
   * `cull` narrows each group's members to those that can show this frame, and
   * the strict occluders to those that can affect them; readiness keeps the
   * full lists so a mesh's program is ready before it comes into view. A frame
   * drawn without view culling (`skipFrustumClipping`: Play's starting-state
   * draw) draws the full lists, so each program has its first draw there
   * rather than when its mesh comes into view.
   *
   * A narrowed frame in which no group can show a stroke (no stroked strict member can show, and the through and
   * selection groups have no member in view) draws none of the task's passes: every mask would hold no identity, and the
   * composition of masks without identities blends nothing onto the image (`strokes`). An external composition reads
   * every group as inactive in such a frame (`strokesShow`), so it fetches none of the masks left from an earlier frame.
   */
  private sync(cull = false): void {
    if (this.disposed) return;
    this.view.prepare();
    const narrow = cull && !this.view.scene.skipFrustumClipping;
    if (!narrow) this.view.strokesAnywhere();
    let strokes = !narrow;
    for (const record of this.masks) {
      const active = this.view.active && this.view.groupActive(record.group);
      record.objects.camera = this.camera;
      // An inactive group's pass is disabled and never probed, so it keeps one empty list.
      const overSceneDepth = record.group === "strict" && this.seeded;
      const meshes = !active ? record.inactive : !narrow ? this.view.meshesForGroup(record.group, overSceneDepth)
        : record.group === "strict" ? this.view.strictOccludersFor(this.camera, this.width, this.height, overSceneDepth)
        : this.view.membersFor(record.group, this.camera, this.width, this.height);
      // The through and selection lists hold only stroked members; the strict one also its identity streams' sources and
      // instances, and occluders, so its cull says whether a stroked member shows.
      if (active && !strokes) strokes = record.group === "strict" ? this.view.strictStrokesShow : meshes.length > 0;
      const list = record.objects.objectList;
      if (list.meshes !== meshes) list.meshes = meshes;
      record.renderer.prune(active);
    }
    const drawn = this.view.active && strokes;
    if (cull) {
      const asked = this.view.rehearsalAsked && this.masks.some((record) => this.view.keepsGroup(record.group));
      this.rehearsing = asked && !drawn && this.composeReady() && this.view.rehearsalDraws
        ? this.tilesRehearsed ? "stroke" : "tiles" : undefined;
      if (this.rehearsing !== undefined) { this.tilesRehearsed = true; this.view.noteRehearsalDraw(); }
      if (asked && (drawn || this.rehearsing === "stroke")) this.view.endRehearsal();
    }
    this.strokesDrawn = strokes;
    for (const record of this.masks) {
      const disabled = !drawn || !this.view.groupActive(record.group);
      if (record.drawPass) record.drawPass.disabled = disabled;
    }
    // A rehearsal binds every group inactive (`strokesShow`), so its composition blends nothing onto the image.
    if (this.tilePass) this.tilePass.disabled = !drawn && this.rehearsing !== "tiles";
    if (this.composePass) this.composePass.disabled = !drawn && this.rehearsing !== "stroke";
  }
  override isReady(): boolean { return this.probe(false); }
  /**
   * Readiness after only outline membership or style changed. Only a group's
   * meshes that its last ready probe did not cover are probed: the others'
   * programs cannot have changed, since any scene or material change reaches the
   * owner as a full probe. A selection change or a spawn thus costs the new
   * meshes, and a despawn none.
   */
  isReadyAfterOutlineChange(): boolean { return this.probe(true); }
  /** Each mask probes its meshes ahead of its scan again: after a readiness invalidation. */
  forgetCompilesAhead(): void { for (const record of this.masks) record.renderer.forgetCompilesAhead(); }
  private probe(onlyNew: boolean): boolean {
    if (this.disposed) return false;
    this.sync();
    if (!this.view.active) {
      // A group that is outlined again is probed anew: any Material may have changed meanwhile.
      for (const record of this.masks) record.probed = undefined;
      return true;
    }
    // Probe every group even after a failure, so each starts its own compilation.
    let ready = this.composeReady();
    if (this.seeds && !this.seed!.isReady()) ready = false;
    for (const record of this.masks) {
      if (!this.view.groupActive(record.group)) { record.probed = undefined; continue; }
      const list = record.objects.objectList, meshes = list.meshes!;
      if (onlyNew && record.probed === meshes) continue;
      if (onlyNew && record.probed) {
        const probed = new Set(record.probed);
        list.meshes = meshes.filter((mesh) => !probed.has(mesh));
      }
      const groupReady = list.meshes!.length === 0 || record.objects.isReady();
      list.meshes = meshes;
      if (groupReady) {
        record.renderer.forgetCompilesAhead();
        // A probe of the whole graph limited to some meshes passes the others unasked: those stay to be probed.
        const limited = !onlyNew && meshes.some((mesh) => outsideReadinessProbeScope(mesh)), covered = new Set(limited ? record.probed : []);
        record.probed = limited ? meshes.filter((mesh) => covered.has(mesh) || !outsideReadinessProbeScope(mesh)) : meshes;
      } else { ready = false; if (!onlyNew) record.probed = undefined; }
    }
    return ready;
  }
  reconcileResources(): void {
    if (this.committed || !this.lease) return;
    const resources = this.masks.flatMap((record) => [
      managedRenderTextureResource(this._frameGraph.textureManager.getTextureFromHandle(record.mask)!, "postprocess", { samples: 1, allocatedMipLevels: 1 }),
      managedRenderTextureResource(this._frameGraph.textureManager.getTextureFromHandle(record.depth)!, "depth", { samples: 1, allocatedMipLevels: 1 }),
    ]);
    if (this.tiles !== undefined)
      resources.push(managedRenderTextureResource(this._frameGraph.textureManager.getTextureFromHandle(this.tiles)!, "postprocess", { samples: 1, allocatedMipLevels: 1 }));
    this.lease.commit(resources); this.committed = true;
  }
  override dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const record of this.masks) {
      record.renderer.dispose();
      this.view.owner.retireRenderPass(record.objects.objectRenderer.renderPassId);
      record.objects.dispose();
    }
    const compose = this.compose;
    if (compose) this.retirements.push(retireOwnedEffect(compose.effect, () => compose.dispose()));
    for (const wrapper of [this.seed, this.tile]) if (wrapper) this.retirements.push(retireOwnedEffect(wrapper.effect, () => wrapper.dispose()));
    super.dispose();
  }
  async whenDisposed(): Promise<void> { await Promise.all([
    ...this.retirements.map((entry) => entry.completion), ...this.masks.map((record) => record.renderer.whenDisposed()),
  ]); }
  /** The graph has freed the targets (cleared or disposed): their room is the replacement's. */
  releaseTargets(): void { this.lease?.release(); }
  whenReleased(): Promise<void> {
    this.released ??= this.graphReleased.then(async () => {
      await Promise.all(this.retirements.map((entry) => entry.released));
      await Promise.all(this.masks.map((record) => record.renderer.whenReleased()));
      if (this.lease) await releaseManagedRenderLeaseAfterDisposal(this._frameGraph.engine, this.lease);
    });
    return this.released;
  }
  releaseAfterGraphDisposal(): Promise<void> {
    if (!this.disposed) throw new Error("Dispose shared outline tasks before releasing graph resources.");
    this.resolveGraphRelease(); return this.whenReleased();
  }
}
