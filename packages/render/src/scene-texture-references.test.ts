import { afterEach, describe, expect, it } from "vitest";
import { Constants } from "@babylonjs/core/Engines/constants";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { RawTexture } from "@babylonjs/core/Materials/Textures/rawTexture";
import { RenderTargetTexture } from "@babylonjs/core/Materials/Textures/renderTargetTexture";
import { Scene } from "@babylonjs/core/scene";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { adaptNullEngineFrameGraph } from "./framegraph-test-fixtures";
import { areaLightLtcTexture, retainAreaLightLookup } from "./area-light-resources";
import { internalTexturesHeldByScene } from "./scene-texture-references";
import { ownSceneFrameGraph, releaseSceneFrameGraph } from "./scene-frame-graphs";
import { FrameGraph } from "@babylonjs/core/FrameGraph/frameGraph";
import { FrameGraphClearTextureTask } from "@babylonjs/core/FrameGraph/Tasks/Texture/clearTextureTask";

describe("internalTexturesHeldByScene", () => {
  const engines: NullEngine[] = [];
  afterEach(() => {
    while (engines.length > 0) engines.pop()?.dispose();
  });

  const pixel = (owner: Scene | NullEngine) => RawTexture.CreateRGBATexture(new Uint8Array(4), 1, 1, owner);

  it("holds what the Scene registers, what its Materials sample and its environment, whichever of them built it", () => {
    const engine = new NullEngine();
    engines.push(engine);
    const scene = new Scene(engine);
    // The ResourceCache builds assets on the Engine, so only the Material or the environment reaches the Scene.
    const registered = pixel(scene);
    const sampled = pixel(engine);
    new StandardMaterial("sampler", scene).diffuseTexture = sampled;
    const environment = pixel(engine);
    scene.environmentTexture = environment;
    const brdf = pixel(engine);
    scene.environmentBRDFTexture = brdf;
    // Neither another Scene's texture nor an unreferenced one belongs to it.
    pixel(new Scene(engine));
    pixel(engine);

    expect(internalTexturesHeldByScene(scene)).toEqual(
      new Set([registered, sampled, environment, brdf].map((texture) => texture.getInternalTexture())),
    );
  });

  it("holds the Engine's shared area-light lookup while the Scene retains it, and not after it releases it", () => {
    const engine = new NullEngine();
    engines.push(engine);
    const scene = new Scene(engine);
    const other = new Scene(engine);
    const releaseOther = retainAreaLightLookup(other);
    const release = retainAreaLightLookup(scene);
    const tables = [scene._ltcTextures!.LTC1, scene._ltcTextures!.LTC2, areaLightLtcTexture(scene)!].map((texture) => texture.getInternalTexture()!);

    // A Scene that keeps the lookup another Scene released still holds it.
    releaseOther();
    expect(internalTexturesHeldByScene(other)).toEqual(new Set());
    expect(internalTexturesHeldByScene(scene)).toEqual(new Set(tables));
    release();
    expect(internalTexturesHeldByScene(scene)).toEqual(new Set());
  });

  it("holds a render target's depth/stencil texture with its colour texture", () => {
    const engine = adaptNullEngineFrameGraph(new NullEngine());
    engines.push(engine);
    const scene = new Scene(engine);
    const target = new RenderTargetTexture("target", 4, scene);
    const depth = target.renderTarget!.createDepthStencilTexture(0, false, false, 1, Constants.TEXTUREFORMAT_DEPTH24);
    // A second Scene's target is not this Scene's, depth attachment included.
    const other = new RenderTargetTexture("other", 4, new Scene(engine));
    const otherDepth = other.renderTarget!.createDepthStencilTexture(0, false, false, 1, Constants.TEXTUREFORMAT_DEPTH24);

    const held = internalTexturesHeldByScene(scene);
    expect(held).toEqual(new Set([target.getInternalTexture(), depth]));
    expect(held).not.toContain(otherDepth);
  });

  it("holds the targets its frame graphs allocated, until the graph is disposed", async () => {
    const engine = adaptNullEngineFrameGraph(new NullEngine());
    engines.push(engine);
    const scene = new Scene(engine);
    const graph = new FrameGraph(scene);
    const handle = graph.textureManager.createRenderTargetTexture("Colour", {
      size: { width: 8, height: 4 }, sizeIsPercentage: false,
      options: { createMipMaps: false, samples: 1, types: [Constants.TEXTURETYPE_UNSIGNED_BYTE], formats: [Constants.TEXTUREFORMAT_RGBA], useSRGBBuffers: [false] },
    });
    const clear = new FrameGraphClearTextureTask("Clear", graph);
    clear.targetTexture = handle;
    graph.addTask(clear);
    await graph.buildAsync();
    const target = graph.textureManager.getTextureFromHandle(handle)!;
    expect(target).toBeTruthy();
    // Another Scene's graph targets are not this Scene's.
    expect(internalTexturesHeldByScene(new Scene(engine))).not.toContain(target);
    expect(internalTexturesHeldByScene(scene)).toContain(target);
    graph.dispose();
    expect(internalTexturesHeldByScene(scene)).not.toContain(target);
  });

  it("holds the targets of a frame graph the renderer owns outside scene.frameGraphs, until it releases it", async () => {
    const engine = adaptNullEngineFrameGraph(new NullEngine());
    engines.push(engine);
    const scene = new Scene(engine);
    const graph = new FrameGraph(scene);
    ownSceneFrameGraph(scene, graph);
    expect(scene.frameGraphs).not.toContain(graph);
    const handle = graph.textureManager.createRenderTargetTexture("Colour", {
      size: { width: 8, height: 4 }, sizeIsPercentage: false,
      options: { createMipMaps: false, samples: 1, types: [Constants.TEXTURETYPE_UNSIGNED_BYTE], formats: [Constants.TEXTUREFORMAT_RGBA], useSRGBBuffers: [false] },
    });
    const clear = new FrameGraphClearTextureTask("Clear", graph);
    clear.targetTexture = handle;
    graph.addTask(clear);
    await graph.buildAsync();
    const target = graph.textureManager.getTextureFromHandle(handle)!;
    expect(internalTexturesHeldByScene(scene)).toContain(target);
    releaseSceneFrameGraph(scene, graph);
    graph.dispose();
    expect(internalTexturesHeldByScene(scene)).not.toContain(target);
  });
});
