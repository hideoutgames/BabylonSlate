import { describe, expect, it } from "vitest";
import { leaveOutUnusedBabylonModules } from "./vite-unused-babylon-modules";

const babylon = (path: string) => `/repo/node_modules/.pnpm/@babylonjs+core@9.40.0/node_modules/@babylonjs/core/${path}`;
const loaders = (path: string) => `/repo/node_modules/.pnpm/@babylonjs+loaders@9.40.0/node_modules/@babylonjs/loaders/${path}`;

type Hooks = {
  resolveDynamicImport(this: { resolve(source: string): Promise<{ id: string } | null> }, source: unknown, importer?: string): Promise<string | null>;
  load(id: string): string | null;
};

/** The id a lazy import of `id` resolves to, and the source that id loads as. */
async function lazyImport(id: string | null, options?: { game?: boolean }) {
  const plugin = leaveOutUnusedBabylonModules(options) as unknown as Hooks;
  const resolved = await plugin.resolveDynamicImport.call({ resolve: async () => (id ? { id } : null) }, "./specifier", babylon("Materials/effect.js"));
  return { resolved, source: resolved === null ? null : plugin.load(resolved) };
}

describe("leaveOutUnusedBabylonModules", () => {
  it.each([
    // WebGPU only.
    ...["ShadersWGSL/default.vertex.js", "ShadersWGSL/ShadersInclude/helperFunctions.js", "Engines/webgpuEngine.js",
      "Engines/thinWebGPUEngine.js", "Engines/WebGPU/webgpuCacheRenderPipeline.js", "Meshes/WebGPU/webgpuDataBuffer.js",
      "Particles/computeShaderParticleSystem.js"].map(babylon),
    // glTF materials, which no Model loads.
    babylon("Materials/PBR/openpbrMaterial.pure.js"), loaders("glTF/2.0/openpbrMaterialLoadingAdapter.js"),
    loaders("glTF/2.0/pbrMaterialLoadingAdapter.js"),
  ])("loads a lazy import of %s as an empty module", async (id) => {
    for (const options of [undefined, { game: true }]) {
      const { resolved, source } = await lazyImport(id, options);
      expect(resolved).not.toBeNull();
      expect(source).toBe("export {};");
    }
  });

  const gameOnly = ["basis", "exr", "hdr", "ies", "tga"].map((name) => babylon(`Materials/Textures/Loaders/${name}TextureLoader.js`));

  it.each(gameOnly)("loads a lazy import of %s as an empty module in a game build only", async (id) => {
    const { resolved, source } = await lazyImport(id, { game: true });
    expect(resolved).not.toBeNull();
    expect(source).toBe("export {};");
    expect(await lazyImport(id)).toEqual({ resolved: null, source: null });
  });

  it.each([
    babylon("Shaders/default.vertex.js"), babylon("Engines/engine.js"), babylon("Particles/gpuParticleSystem.js"),
    babylon("Materials/PBR/pbrMaterial.pure.js"), babylon("Materials/Textures/Loaders/ddsTextureLoader.js"),
    babylon("Materials/Textures/Loaders/envTextureLoader.js"), babylon("Materials/Textures/Loaders/ktxTextureLoader.js"),
    loaders("glTF/2.0/glTFLoaderAnimation.pure.js"), "/repo/packages/render/src/create-engine.ts", null,
  ])("leaves a lazy import of %s to the other resolvers", async (id) => {
    expect(await lazyImport(id)).toEqual({ resolved: null, source: null });
    expect(await lazyImport(id, { game: true })).toEqual({ resolved: null, source: null });
  });

  it("leaves every other module's source alone", () => {
    expect((leaveOutUnusedBabylonModules() as unknown as Hooks).load(babylon("Shaders/default.vertex.js"))).toBeNull();
  });
});
