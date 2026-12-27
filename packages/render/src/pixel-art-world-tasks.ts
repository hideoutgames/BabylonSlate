import { Buffer } from "@babylonjs/core/Buffers/buffer";
import { Camera } from "@babylonjs/core/Cameras/camera";
import { Constants } from "@babylonjs/core/Engines/constants";
import type { Engine } from "@babylonjs/core/Engines/engine";
import type { FrameGraph } from "@babylonjs/core/FrameGraph/frameGraph";
import type { FrameGraphTextureHandle } from "@babylonjs/core/FrameGraph/frameGraphTypes";
import type { FrameGraphRenderPass } from "@babylonjs/core/FrameGraph/Passes/renderPass";
import { FrameGraphPostProcessTask } from "@babylonjs/core/FrameGraph/Tasks/PostProcesses/postProcessTask";
import type { Effect } from "@babylonjs/core/Materials/effect";
import { EffectWrapper } from "@babylonjs/core/Materials/effectRenderer";
import { ShaderLanguage } from "@babylonjs/core/Materials/shaderLanguage";
import { Color4 } from "@babylonjs/core/Maths/math.color";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Viewport } from "@babylonjs/core/Maths/math.viewport";
import type { PixelArtGrid } from "@haptic/core";
import type { EffectCompileFailure } from "./effect-compile-failure";
import { PIXEL_ART_OBJECT_FLOATS, PixelArtObjects } from "./pixel-art-objects";
import { bindPixelArtDepthTolerance, type PixelArtTargets } from "./pixel-art-tasks";
import { PIXEL_ART_ANCHOR_SHADER, PIXEL_ART_CUBE_PIXELS, PIXEL_ART_OBJECTS_SHADER, PIXEL_ART_SLIDE_SHADER, registerPixelArtWorldShaders } from "./pixel-art-world-shaders";
import { settlesBetweenFrames } from "./repeated-frames";

const OBJECT_ATTRIBUTES = ["objectX", "objectY", "objectZ", "objectPoint", "objectLast"] as const;
const WHOLE = new Viewport(0, 0, 1, 1);
const NO_OBJECT = new Color4(0, 0, 0, -1);
/** The cubes repeat after this many units, a power of two as their sizes are, so the shader's 32 bits hold the camera's place anywhere. */
const CUBE_PERIOD = 2 ** 20;
/** Keeps the cubes' sides off the round heights that floors lie at. */
const CUBE_OFFSET = new Vector3(1234.567, 317.31, 771.93);
/** The share of a block a nearer surface keeps a pixel with; it takes one with half, or a little more where few samples say so coarsely. */
const KEEP = 0.2;

const within = (value: number) => value - Math.floor(value / CUBE_PERIOD) * CUBE_PERIOD;

function wrapper(graph: FrameGraph, name: string, failure: EffectCompileFailure, shader: string, uniforms: string[], samplers: string[], defines: string, vertex?: { shader: string; attributes: readonly string[] }): EffectWrapper {
  registerPixelArtWorldShaders();
  return new EffectWrapper({
    name, engine: graph.engine, useShaderStore: true, useAsPostProcess: true, fragmentShader: shader, shaderLanguage: ShaderLanguage.GLSL,
    ...(vertex ? { vertexShader: vertex.shader, attributeNames: [...vertex.attributes] } : {}), uniforms, samplers, defines, onError: failure.for(name),
  });
}

/**
 * Where each game pixel's square goes (`PIXEL_ART_ANCHOR_SHADER`), for a picture fixed to the world. First the objects
 * of the view (`PixelArtObjects`), all boxes in one draw, tell the pixels that show them which grid is theirs. Then the
 * anchors, kept for the next frame by a copy as the picture's memory is: like it, they settle in an unchanged view.
 */
export class FrameGraphPixelArtAnchorTask extends FrameGraphPostProcessTask {
  depthTexture!: FrameGraphTextureHandle;
  camera!: Camera;
  private readonly grid: PixelArtGrid;
  private readonly targets: PixelArtTargets;
  private readonly boxes: EffectWrapper;
  private readonly objects: PixelArtObjects;
  private buffer: Buffer | undefined;
  private array: WebGLVertexArrayObject | undefined;
  private capacity = 0;
  private drawn = false;
  /** The camera's view without its place, its projection and its place, of this frame and the last. */
  private readonly now = { turn: new Matrix(), projection: new Matrix(), eye: new Vector3() };
  private readonly last = { turn: new Matrix(), projection: new Matrix(), eye: new Vector3() };
  private readonly fromWorld = new Matrix();
  private readonly toWorld = new Matrix();
  private still = false;

  constructor(name: string, graph: FrameGraph, grid: PixelArtGrid, failure: EffectCompileFailure, targets: PixelArtTargets) {
    const samples = `#define PIXEL_ART_SAMPLES ${grid.samples}\n`;
    super(name, graph, wrapper(graph, name, failure, PIXEL_ART_ANCHOR_SHADER,
      ["toPrevious", "toWorld", "fromWorld", "eye", "patchSize", "gridSize", "depthTolerance", "history", "hold"], ["depthSampler", "objectSampler"], samples));
    this.boxes = wrapper(graph, `${name} Objects`, failure, PIXEL_ART_OBJECTS_SHADER,
      ["fromBase", "fromBaseLast", "toBase", "gridSize", "eye", "orthographic", "depthTolerance"], ["depthSampler"], samples,
      { shader: PIXEL_ART_OBJECTS_SHADER, attributes: OBJECT_ATTRIBUTES });
    this.objects = new PixelArtObjects(graph.scene);
    this.grid = grid;
    this.targets = targets;
    this.sourceSamplingMode = Constants.TEXTURE_NEAREST_SAMPLINGMODE;
    this.depthTest = false;
  }

  override getClassName(): string { return "FrameGraphPixelArtAnchorTask"; }

  override isReady(): boolean { return super.isReady() && this.boxes.isReady(); }

  override record(): FrameGraphRenderPass {
    if (this.depthTexture === undefined || !this.camera) throw new Error(`FrameGraphPixelArtAnchorTask "${this.name}": depthTexture and camera are required`);
    const graph = this._frameGraph, textures = graph.textureManager, { world } = this.targets;
    if (!world) throw new Error(`FrameGraphPixelArtAnchorTask "${this.name}": the view's targets hold no anchors`);
    const objects = textures.importTexture(`${this.name} Objects`, world.objects.texture!);
    const last = textures.importTexture(`${this.name} Last`, world.lastAnchors.texture!);
    settlesBetweenFrames(world.lastAnchors.texture!);
    this.recordObjects(objects);
    this.sourceTexture = last;
    this.targetTexture = textures.importTexture(`${this.name} Now`, world.anchors.texture!);
    const pass = super.record(true, (context) => {
      context.setTextureSamplingMode(this.depthTexture, Constants.TEXTURE_NEAREST_SAMPLINGMODE);
      context.setTextureSamplingMode(objects, Constants.TEXTURE_NEAREST_SAMPLINGMODE);
    }, (context) => {
      const effect = this._postProcessDrawWrapper.effect!;
      context.bindTextureHandle(effect, "depthSampler", this.depthTexture);
      context.bindTextureHandle(effect, "objectSampler", objects);
      this.bindAnchors();
    });
    pass.addDependencies([this.depthTexture, objects]);
    const keep = graph.addRenderPass(`${this.name} Memory`);
    keep.addDependencies(this.outputTexture);
    keep.setRenderTarget(last);
    keep.setExecuteFunc((context) => {
      context.setTextureSamplingMode(this.outputTexture, Constants.TEXTURE_NEAREST_SAMPLINGMODE);
      context.copyTexture(this.outputTexture);
    });
    return pass;
  }

  override dispose(): void {
    this.objects.dispose();
    this.releaseRows();
    this.boxes.dispose();
    super.dispose();
  }

  private recordObjects(target: FrameGraphTextureHandle): void {
    const graph = this._frameGraph, engine = graph.engine;
    const depth = graph.textureManager.createRenderTargetTexture(`${this.name} Objects Depth`, {
      size: { width: this.grid.width, height: this.grid.height }, sizeIsPercentage: false,
      options: { createMipMaps: false, types: [Constants.TEXTURETYPE_UNSIGNED_SHORT], formats: [Constants.TEXTUREFORMAT_DEPTH16], samples: 1, useSRGBBuffers: [false] },
    });
    const pass = graph.addRenderPass(`${this.name} Objects`);
    pass.addDependencies(this.depthTexture);
    pass.setRenderTarget(target);
    pass.setRenderTargetDepth(depth);
    pass.setExecuteFunc((context) => {
      this.readCamera();
      const { objects } = this;
      objects.update(this.camera);
      if (!objects.count) return;
      context.setTextureSamplingMode(this.depthTexture, Constants.TEXTURE_NEAREST_SAMPLINGMODE);
      const reverse = engine.useReverseDepthBuffer;
      context.clear(NO_OBJECT, true, true, false);
      // The last pass may have left its own.
      context.setViewport(WHOLE);
      const effect = this.boxes.drawWrapper.effect!;
      this.uploadRows(effect);
      engine.enableEffect(this.boxes.drawWrapper);
      engine.setState(false);
      engine.setAlphaMode(Constants.ALPHA_DISABLE);
      engine.setDepthBuffer(true);
      engine.setDepthWrite(true);
      engine.setDepthFunction(reverse ? Constants.GEQUAL : Constants.LEQUAL);
      context.bindTextureHandle(effect, "depthSampler", this.depthTexture);
      const { base } = objects, { now, last } = this;
      const fromBase = Matrix.Translation(base.x - now.eye.x, base.y - now.eye.y, base.z - now.eye.z).multiply(now.turn).multiply(now.projection);
      effect.setMatrix("fromBase", fromBase);
      effect.setMatrix("toBase", Matrix.Invert(fromBase));
      effect.setMatrix("fromBaseLast", Matrix.Translation(base.x - last.eye.x, base.y - last.eye.y, base.z - last.eye.z).multiply(last.turn).multiply(last.projection));
      effect.setFloat2("gridSize", this.grid.width, this.grid.height);
      effect.setFloat4("eye", now.eye.x - base.x, now.eye.y - base.y, now.eye.z - base.z, this.pixelSize());
      effect.setFloat("orthographic", this.camera.mode === Camera.ORTHOGRAPHIC_CAMERA ? 1 : 0);
      bindPixelArtDepthTolerance(effect, this.camera, this.grid, reverse);
      // An array of its own: the rows' step of one an instance stays out of every other draw.
      (engine as Engine).bindVertexArrayObject(this.array!, null);
      engine.drawArraysType(Constants.MATERIAL_TriangleFillMode, 0, 36, objects.count);
      engine.setDepthBuffer(false);
      context.restoreDefaultFramebuffer();
    });
  }

  /** A game pixel's size in the world, at distance 1 through a perspective lens. */
  private pixelSize(): number {
    const { camera } = this;
    return (camera.mode === Camera.ORTHOGRAPHIC_CAMERA ? Math.abs((camera.orthoTop ?? 1) - (camera.orthoBottom ?? -1)) : 2 * Math.tan(camera.fov / 2)) / this.grid.height;
  }

  private readCamera(): void {
    const { now, last, camera } = this;
    last.turn.copyFrom(now.turn); last.projection.copyFrom(now.projection); last.eye.copyFrom(now.eye);
    now.turn.copyFrom(camera.getViewMatrix()).setTranslationFromFloats(0, 0, 0);
    now.projection.copyFrom(camera.getProjectionMatrix());
    now.eye.copyFrom(camera.globalPosition);
    if (!this.drawn) { last.turn.copyFrom(now.turn); last.projection.copyFrom(now.projection); last.eye.copyFrom(now.eye); }
    this.still = now.turn.equals(last.turn) && now.projection.equals(last.projection) && now.eye.equals(last.eye);
    now.turn.multiplyToRef(now.projection, this.fromWorld);
    this.fromWorld.invertToRef(this.toWorld);
  }

  private uploadRows(effect: Effect): void {
    const { objects } = this, [from, to] = objects.takeWritten(), capacity = objects.rows.length / PIXEL_ART_OBJECT_FLOATS;
    if (!this.buffer || this.capacity !== capacity) {
      this.releaseRows();
      const engine = this._frameGraph.engine as Engine;
      const buffer = this.buffer = new Buffer(engine, objects.rows, true, PIXEL_ART_OBJECT_FLOATS, false, true);
      const attributes = Object.fromEntries(OBJECT_ATTRIBUTES.map((name, index) => [name, buffer.createVertexBuffer(name, index * 4, 4)]));
      this.array = engine.recordVertexArrayObject(attributes, null, effect);
      this.capacity = capacity;
    } else if (from < to) {
      this.buffer.updateDirectly(objects.rows.subarray(from * PIXEL_ART_OBJECT_FLOATS, to * PIXEL_ART_OBJECT_FLOATS), from * PIXEL_ART_OBJECT_FLOATS, to - from);
    }
  }

  private releaseRows(): void {
    if (this.array) (this._frameGraph.engine as Engine).releaseVertexArrayObject(this.array);
    this.buffer?.dispose();
    this.array = this.buffer = undefined;
  }

  private bindAnchors(): void {
    const effect = this._postProcessDrawWrapper.effect!, { now, last, camera } = this;
    // What moved between the frames is small beside where the camera stands.
    effect.setMatrix("toPrevious", this.toWorld.multiply(Matrix.Translation(now.eye.x - last.eye.x, now.eye.y - last.eye.y, now.eye.z - last.eye.z)).multiply(last.turn).multiply(last.projection));
    effect.setMatrix("fromWorld", this.fromWorld);
    effect.setMatrix("toWorld", this.toWorld);
    effect.setFloat3("eye", within(now.eye.x + CUBE_OFFSET.x), within(now.eye.y + CUBE_OFFSET.y), within(now.eye.z + CUBE_OFFSET.z));
    effect.setFloat3("patchSize", this.pixelSize(), PIXEL_ART_CUBE_PIXELS, camera.mode === Camera.ORTHOGRAPHIC_CAMERA ? 1 : 0);
    effect.setFloat2("gridSize", this.grid.width, this.grid.height);
    effect.setFloat3("history", this.drawn ? 1 : 0, this.still ? 1 : 0, this.objects.count ? 1 : 0);
    effect.setFloat2("hold", KEEP, this.grid.samples >= 4 ? 0.5 : 0.6);
    bindPixelArtDepthTolerance(effect, camera, this.grid, this._frameGraph.engine.useReverseDepthBuffer);
    this.drawn = true;
  }
}

/** The picture onto the view's output with every square where its anchor is (`PIXEL_ART_SLIDE_SHADER`), alpha 1. */
export class FrameGraphPixelArtSlideTask extends FrameGraphPostProcessTask {
  anchorTexture!: FrameGraphTextureHandle;
  private readonly grid: PixelArtGrid;

  constructor(name: string, graph: FrameGraph, grid: PixelArtGrid, failure: EffectCompileFailure, lines: boolean) {
    super(name, graph, wrapper(graph, name, failure, PIXEL_ART_SLIDE_SHADER, ["grid", "reverseDepth"], ["anchorSampler"], lines ? "#define PIXEL_ART_LINES\n" : ""));
    this.grid = grid;
    this.sourceSamplingMode = Constants.TEXTURE_NEAREST_SAMPLINGMODE;
    this.depthTest = false;
  }

  override getClassName(): string { return "FrameGraphPixelArtSlideTask"; }

  override record(): FrameGraphRenderPass {
    const pass = super.record(true, undefined, (context) => {
      const effect = this._postProcessDrawWrapper.effect!;
      effect.setFloat4("grid", this.grid.width, this.grid.height, this.grid.pixel, this._outputHeight);
      effect.setFloat("reverseDepth", this._frameGraph.engine.useReverseDepthBuffer ? 1 : 0);
      context.bindTextureHandle(effect, "anchorSampler", this.anchorTexture);
    });
    pass.addDependencies(this.anchorTexture);
    return pass;
  }
}
