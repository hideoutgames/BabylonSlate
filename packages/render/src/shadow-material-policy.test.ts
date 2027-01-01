import { afterEach, describe, expect, it, vi } from "vitest";
import { BakedVertexAnimationManager } from "@babylonjs/core/BakedVertexAnimation/bakedVertexAnimationManager";
import { Material } from "@babylonjs/core/Materials/material";
import { MaterialPluginBase } from "@babylonjs/core/Materials/materialPluginBase";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { MorphTargetManager } from "@babylonjs/core/Morph/morphTargetManager";
import { NodeMaterial } from "@babylonjs/core/Materials/Node/nodeMaterial";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { ShadowDepthWrapper } from "@babylonjs/core/Materials/shadowDepthWrapper";
import { Skeleton } from "@babylonjs/core/Bones/skeleton";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Scene } from "@babylonjs/core/scene";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import {
  createDefaultMaterialDocument,
  createDefaultMaterialFunctionDocument,
  lowerMaterialDocument,
  newCustomGlslProperties,
  type MaterialDocument,
  type MaterialFunctionDocument,
} from "@haptic/shader-graph";
import { compileMaterialPlan, ensureAuthoredShadowDepthWrapper } from "./material-compiler";
import { ensureLatticeShadowAdapter, releaseLatticeShadowAdapter, setLatticeBinding } from "./lattice-deformer-binding";
import { ensureNativeLatticeShadowDepthWrapper, releaseNativeLatticeShadowDepthWrapper } from "./native-lattice-shadow";
import { canCacheShadowMaterial, canCacheShadowMaterialFor, hasStockVertexStage } from "./shadow-material-policy";
import { unlitMaterial } from "./unlit-material";
import { OverlayPaintOrder, configureOverlayPaintOrder } from "./overlay-paint-order";
import { TextureQualityPlugin } from "./texture-quality";
import { ResourceCache } from "./resource-cache";

const engines: NullEngine[] = [];
afterEach(() => {
  while (engines.length) engines.pop()!.dispose();
});
function fixture() {
  const engine = new NullEngine();
  engines.push(engine);
  const scene = new Scene(engine);
  const mesh = MeshBuilder.CreateBox("caster", {}, scene);
  return { scene, mesh };
}

function nativeMaterial<T extends PBRMaterial | StandardMaterial>(
  material: T,
): T {
  // The renderer registers this plugin on every native material, even after a test
  // disposed the last Engine. Without it the trusted-plugin cases below are vacuous.
  expect(material.pluginManager?.getPlugin("HapticTextureQuality")).toBeInstanceOf(
    TextureQualityPlugin,
  );
  return material;
}

async function compiledMaterial(
  scene: Scene,
  document: MaterialDocument,
  functions: Record<string, MaterialFunctionDocument> = {},
) {
  const lowered = lowerMaterialDocument(document, { functions });
  if (!lowered.ok) throw new Error(JSON.stringify(lowered.diagnostics));
  const result = compileMaterialPlan(lowered.plan, { scene, name: "compiled" });
  if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
  expect(await result.ready).toEqual([]);
  return result.material;
}

describe("shadow material cache policy", () => {
  it.each(["pbr", "standard"] as const)(
    "admits an opaque native %s caster but stops caching alpha coverage",
    (kind) => {
      const { scene, mesh } = fixture();
      const material = nativeMaterial(
        kind === "pbr"
          ? new PBRMaterial("opaque", scene)
          : new StandardMaterial("opaque", scene),
      );
      mesh.material = material;
      expect(canCacheShadowMaterial(material, mesh)).toBe(true);
      material.alpha = 0.5;
      expect(canCacheShadowMaterial(material, mesh)).toBe(false);
      material.alpha = 1;
      material.transparencyMode = Material.MATERIAL_ALPHATEST;
      expect(canCacheShadowMaterial(material, mesh)).toBe(false);
    },
  );

  it("rejects untrusted materials, plugins, bind hooks and shadow wrappers", () => {
    const { scene, mesh } = fixture();
    const node = new NodeMaterial("untrusted", scene);
    node.metadata = { boundsPadding: 0 };
    expect(canCacheShadowMaterial(node, mesh)).toBe(false);
    class CustomPBR extends PBRMaterial {}
    expect(canCacheShadowMaterial(new CustomPBR("custom", scene), mesh)).toBe(
      false,
    );
    const material = new PBRMaterial("native", scene);
    material.customShaderNameResolve = () => "custom";
    expect(canCacheShadowMaterial(material, mesh)).toBe(false);
    const hooked = new StandardMaterial("hooked", scene);
    hooked.onBindObservable.add(() => {});
    expect(canCacheShadowMaterial(hooked, mesh)).toBe(false);
    const plugged = new PBRMaterial("plugged", scene);
    new MaterialPluginBase(
      plugged,
      "unknown-vertex-plugin",
      200,
      {},
      true,
      true,
    );
    expect(canCacheShadowMaterial(plugged, mesh)).toBe(false);
    const wrapped = new PBRMaterial("wrapped", scene);
    wrapped.shadowDepthWrapper = new ShadowDepthWrapper(wrapped, scene);
    expect(canCacheShadowMaterial(wrapped, mesh)).toBe(false);
    const padded = new PBRMaterial("deforming-bounds", scene);
    padded.metadata = { boundsPadding: 2 };
    expect(canCacheShadowMaterial(padded, mesh)).toBe(false);
  });

  it.each(["skeleton", "morph", "baked", "render-hook"] as const)(
    "keeps %s deformation on live shadow refresh, for the mesh and its instances",
    (kind) => {
      const { scene, mesh } = fixture();
      const material = new PBRMaterial("native", scene);
      // An instance draws its source's geometry at its own pose: both cache until the source deforms.
      const instance = mesh.createInstance("instance");
      expect([canCacheShadowMaterial(material, mesh), canCacheShadowMaterial(material, instance)]).toEqual([true, true]);
      if (kind === "skeleton")
        mesh.skeleton = new Skeleton("rig", "rig", scene);
      if (kind === "morph")
        mesh.morphTargetManager = new MorphTargetManager(scene);
      if (kind === "baked")
        mesh.bakedVertexAnimationManager = new BakedVertexAnimationManager(
          scene,
        );
      if (kind === "render-hook") mesh.onBeforeRenderObservable.add(() => {});
      expect([canCacheShadowMaterial(material, mesh), canCacheShadowMaterial(material, instance)]).toEqual([false, false]);
    },
  );

  it("admits only a trusted opaque compiler result and revokes an out-of-band rebuild", async () => {
    const { scene, mesh } = fixture();
    const material = await compiledMaterial(
      scene,
      createDefaultMaterialDocument(),
    );
    mesh.material = material;
    expect(canCacheShadowMaterial(material, mesh)).toBe(true);
    const rebuilt = new Promise<void>((resolve) =>
      material.onBuildObservable.addOnce(() => resolve()),
    );
    material.build();
    await rebuilt;
    expect(canCacheShadowMaterial(material, mesh)).toBe(false);
    // A masked default (nothing wired into Alpha Clip or Opacity) is a static cutout, drawn by its own depth wrapper.
    const masked = createDefaultMaterialDocument();
    masked.blendMode = "masked";
    const cutout = await compiledMaterial(scene, masked);
    expect([cutout.shadowDepthWrapper !== null, canCacheShadowMaterial(cutout, mesh)]).toEqual([true, true]);
  });

  describe("cutouts", () => {
    /** A Masked Surface whose Alpha Clip is `source`'s `pin`, with the extra nodes the source reads. */
    function cutoutDocument(source: MaterialDocument["nodes"][number], pin: string, extra: MaterialDocument["nodes"] = [], edges: MaterialDocument["edges"] = []): MaterialDocument {
      const document = createDefaultMaterialDocument();
      document.blendMode = "masked";
      document.nodes.push(source, ...extra);
      document.edges.push(...edges, { id: "to-clip", sourceNodeId: source.id, sourcePinId: pin, targetNodeId: "output", targetPinId: "alphaClip" });
      return document;
    }
    const node = (id: string, type: string, properties: Record<string, unknown> = {}) => ({ id, type, position: { x: 0, y: 0 }, properties });

    it.each([
      ["a parameter", cutoutDocument(node("cut", "param.float", { name: "Cut", value: [0.7] }), "out"), true],
      ["arithmetic on the mesh's UV", cutoutDocument(node("split", "vector.split"), "x", [node("uv", "input.uv")],
        [{ id: "uv-split", sourceNodeId: "uv", sourcePinId: "uv", targetNodeId: "split", targetPinId: "value" }]), true],
      ["Time", cutoutDocument(node("time", "input.time"), "time"), false],
      ["a Panner, which reads the game's clock when its Time is unwired", cutoutDocument(node("split", "vector.split"), "x", [node("pan", "texture.panner")],
        [{ id: "pan-split", sourceNodeId: "pan", sourcePinId: "out", targetNodeId: "split", targetPinId: "value" }]), false],
      ["World Position", cutoutDocument(node("world", "input.worldPosition"), "position"), false],
      ["a place told in the world", cutoutDocument(node("place", "space.transformPosition"), "out"), false],
      ["a Per Instance parameter", cutoutDocument(node("cut", "param.float", { name: "Cut", value: [0.7], perInstance: true }), "out"), false],
    ] as const)("caches a cutout built from %s only when nothing it reads changes unobserved", async (_name, document, cacheable) => {
      const { scene, mesh } = fixture();
      const material = await compiledMaterial(scene, document);
      mesh.material = material;
      expect(material.shadowDepthWrapper).not.toBeNull();
      expect(canCacheShadowMaterial(material, mesh)).toBe(cacheable);
    });

    it("caches a cutout that reads the size of an asset's texture, and none of a texture whose size can change in place", async () => {
      const { scene, mesh } = fixture();
      const asset = new ResourceCache().acquireTexture("mask", scene.getEngine(), new Uint8Array([1, 2, 3])).resource as Texture;
      // Hard squares of the texture's own pixels: a fraction of UV times Size.
      const lowered = lowerMaterialDocument(cutoutDocument(node("split", "vector.split"), "x", [node("map", "param.texture", { name: "Map", textureGuid: "mask" }), node("size", "texture.size"), node("uv", "input.uv"), node("scaled", "math.multiply"), node("within", "math.fract")],
        [["map", "out", "size", "texture"], ["uv", "uv", "scaled", "a"], ["size", "size", "scaled", "b"], ["scaled", "out", "within", "value"], ["within", "out", "split", "value"]]
          .map(([sourceNodeId, sourcePinId, targetNodeId, targetPinId], index) => ({ id: `e${index}`, sourceNodeId, sourcePinId, targetNodeId, targetPinId } as MaterialDocument["edges"][number]))));
      if (!lowered.ok) throw new Error(JSON.stringify(lowered.diagnostics));
      for (const [bound, cacheable] of [[asset, true], [new Texture(null, scene), false]] as const) {
        const result = compileMaterialPlan(lowered.plan, { scene, name: "sized cutout", resolveTexture: () => bound });
        if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
        await result.ready;
        mesh.material = result.material;
        expect(canCacheShadowMaterial(result.material, mesh)).toBe(cacheable);
        result.dispose();
      }
    });

    it("caches a static cutout's texture only while it samples an asset's texture, and stops for a faded mesh", async () => {
      const { scene, mesh } = fixture();
      const cache = new ResourceCache();
      const asset = cache.acquireTexture("mask", scene.getEngine(), new Uint8Array([1, 2, 3])).resource as Texture;
      // A capture's or a dynamic texture's texels change in place, unseen.
      const capture = new Texture(null, scene);
      let bound: Texture = asset;
      const lowered = lowerMaterialDocument(cutoutDocument(node("sample", "texture.sample", { textureGuid: "mask" }), "a"));
      if (!lowered.ok) throw new Error(JSON.stringify(lowered.diagnostics));
      const result = compileMaterialPlan(lowered.plan, { scene, name: "textured cutout", resolveTexture: () => bound });
      if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
      await result.ready;
      mesh.material = result.material;
      expect(canCacheShadowMaterial(result.material, mesh)).toBe(true);
      mesh.visibility = 0.5;
      expect(canCacheShadowMaterial(result.material, mesh)).toBe(false);
      mesh.visibility = 1;
      result.dispose();
      bound = capture;
      const live = compileMaterialPlan(lowered.plan, { scene, name: "captured cutout", resolveTexture: () => bound });
      if (!live.ok) throw new Error(JSON.stringify(live.diagnostics));
      await live.ready;
      expect(canCacheShadowMaterial(live.material, mesh)).toBe(false);
      live.dispose();
    });
  });

  it("keeps a compiler result cacheable after the compiler rebuilds it for a texture that loaded", async () => {
    const { scene, mesh } = fixture();
    const document = createDefaultMaterialDocument();
    document.nodes.push({ id: "mask", type: "texture.sample", position: { x: 0, y: 0 }, properties: { textureGuid: "mask" } });
    document.edges.push({ id: "mask-emission", sourceNodeId: "mask", sourcePinId: "rgb", targetNodeId: "output", targetPinId: "emissive" });
    const texture = new Texture(null, scene);
    const loaded = vi.spyOn(texture, "isReady").mockReturnValue(false);
    const lowered = lowerMaterialDocument(document);
    if (!lowered.ok) throw new Error(JSON.stringify(lowered.diagnostics));
    const result = compileMaterialPlan(lowered.plan, { scene, name: "textured", resolveTexture: () => texture });
    if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
    expect(await result.ready).toEqual([]);
    const material = result.material;
    expect(canCacheShadowMaterial(material, mesh)).toBe(true);
    const built = material.buildId;
    loaded.mockReturnValue(true);
    const rebuilt = new Promise<void>((resolve) => material.onBuildObservable.addOnce(() => resolve()));
    texture.onLoadObservable.notifyObservers(texture);
    await rebuilt;
    // The same plan and code: the rebuild keeps its program, and its vertex stage is still the stock transform.
    expect(material.buildId).toBe(built);
    expect(canCacheShadowMaterial(material, mesh)).toBe(true);
    result.dispose();
  });

  it("caches meshes without a cage while a cage's lattice wrapper is on their shared material", async () => {
    const { scene, mesh } = fixture();
    const caged = MeshBuilder.CreateBox("caged", {}, scene);
    let widened = false;
    const cage = { active: true, revision: () => 0, widens: () => widened, bindEffect: () => {}, bindBuffer: () => {} };
    setLatticeBinding(caged, cage);
    const native = new StandardMaterial("native", scene);
    const compiled = await compiledMaterial(scene, createDefaultMaterialDocument());
    expect(ensureNativeLatticeShadowDepthWrapper(native)).toBe(true);
    expect(ensureLatticeShadowAdapter(compiled)).toBe(true);
    for (const material of [native, compiled]) {
      expect(material.shadowDepthWrapper).not.toBeNull();
      // The wrapper draws a mesh without an active cage as its own geometry; the caged one deforms past its bounds
      // until its cage widens them, after which the refresh tracks the cage like any other caster state.
      widened = false;
      expect([canCacheShadowMaterial(material, mesh), canCacheShadowMaterial(material, caged)]).toEqual([true, false]);
      widened = true;
      expect([canCacheShadowMaterial(material, mesh), canCacheShadowMaterial(material, caged)]).toEqual([true, true]);
    }
    // An instance drawn in a caged source's batch draws with that cage: it caches only under the same cage.
    const instance = caged.createInstance("caged instance");
    expect(canCacheShadowMaterial(native, instance)).toBe(false);
    setLatticeBinding(instance, cage);
    expect(canCacheShadowMaterial(native, instance)).toBe(true);
    setLatticeBinding(instance);
    widened = false;
    // A deformation that keeps the compiler's wrapper for every mesh is no longer the cage's alone.
    ensureAuthoredShadowDepthWrapper(compiled);
    expect(canCacheShadowMaterial(compiled, mesh)).toBe(false);
    releaseLatticeShadowAdapter(compiled);
    await releaseNativeLatticeShadowDepthWrapper(native);
    setLatticeBinding(caged);
  });

  it("rejects nested-function vertex displacement even with zero bounds padding", async () => {
    const { scene, mesh } = fixture();
    const fn = createDefaultMaterialFunctionDocument("Offset");
    const document = createDefaultMaterialDocument();
    document.boundsPadding = 0;
    document.nodes.push({
      id: "offset",
      type: "function.call",
      position: { x: 0, y: 0 },
      properties: { functionGuid: "offset-function" },
    });
    document.edges.push(
      {
        id: "to-offset",
        sourceNodeId: "baseColor",
        sourcePinId: "out",
        targetNodeId: "offset",
        targetPinId: "in_value",
      },
      {
        id: "offset-to-vertex",
        sourceNodeId: "offset",
        sourcePinId: "out_value",
        targetNodeId: "output",
        targetPinId: "worldPositionOffset",
      },
    );
    const material = await compiledMaterial(scene, document, {
      "offset-function": fn,
    });
    expect(material.metadata).toMatchObject({ boundsPadding: 0 });
    expect(canCacheShadowMaterial(material, mesh)).toBe(false);
  });

  it("does not certify custom GLSL even in an opaque fragment graph", async () => {
    const { scene, mesh } = fixture();
    const document = createDefaultMaterialDocument();
    document.nodes.push({
      id: "glsl",
      type: "custom.glsl",
      position: { x: 0, y: 0 },
      properties: newCustomGlslProperties(),
    });
    document.edges = document.edges.filter(
      (edge) => edge.id !== "e-color-output",
    );
    document.edges.push(
      {
        id: "color-to-glsl",
        sourceNodeId: "baseColor",
        sourcePinId: "out",
        targetNodeId: "glsl",
        targetPinId: "a",
      },
      {
        id: "glsl-to-output",
        sourceNodeId: "glsl",
        sourcePinId: "out",
        targetNodeId: "output",
        targetPinId: "baseColor",
      },
    );
    expect(
      canCacheShadowMaterial(await compiledMaterial(scene, document), mesh),
    ).toBe(false);
  });

  it("asks the unlit Material about a caster without a real mesh, beside a Scene Layer's paint order", async () => {
    // The Feature Test main scene once failed to load: the unlit Material asked the stand-in mesh for its Scene.
    const { scene, mesh } = fixture();
    configureOverlayPaintOrder(scene, new OverlayPaintOrder(), 1);
    const material = unlitMaterial(scene, { textured: false, backFaceCulling: true, fog: true, role: "world" });
    mesh.material = material;
    // Registered as a cacheable stock vertex stage once its build finishes, so the gate reaches its alpha questions.
    await vi.waitFor(() => expect(hasStockVertexStage(material)).toBe(true));
    for (const vertexAlpha of [false, true]) expect(() => canCacheShadowMaterialFor(material, vertexAlpha)).not.toThrow();
    expect(canCacheShadowMaterialFor(material, false)).toBe(canCacheShadowMaterial(material, mesh));
  });
});
