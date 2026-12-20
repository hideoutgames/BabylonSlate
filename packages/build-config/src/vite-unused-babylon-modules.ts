import type { Plugin } from "vite";

const BABYLON = String.raw`node_modules[\\/]@babylonjs[\\/]`;

/**
 * Babylon modules that Babylon imports lazily and that no Haptic Engine ever runs:
 * - its WebGPU engine, its caches and extensions, and every WGSL shader: Haptic creates WebGL2 Engines only;
 * - the glTF loader's material implementations (OpenPBR, and the loading adapters for OpenPBR and PBR): the loader
 *   imports them only for a file loaded with its materials, and every Model loads with `skipMaterials`
 *   (`loadModelContainer` in `packages/render/src/model-container.ts` is the only glTF load).
 */
const UNUSED_BABYLON_MODULE = new RegExp(
  `${BABYLON}(?:${[
    String.raw`core[\\/]ShadersWGSL[\\/]`,
    String.raw`core[\\/]Engines[\\/](?:WebGPU[\\/]|webgpuEngine|thinWebGPUEngine)`,
    String.raw`core[\\/]Meshes[\\/]WebGPU[\\/]`,
    String.raw`core[\\/]Particles[\\/]computeShaderParticleSystem`,
    String.raw`core[\\/]Materials[\\/]PBR[\\/]openpbrMaterial\.pure\.js`,
    String.raw`loaders[\\/]glTF[\\/]2\.0[\\/](?:openpbr|pbr)MaterialLoadingAdapter\.js`,
  ].join("|")})`,
);

const EMPTY_MODULE = "\0haptic:unused-babylon-module";

export function isUnusedBabylonModule(id: string): boolean {
  return UNUSED_BABYLON_MODULE.test(id);
}

/**
 * Resolves Babylon's lazy imports of modules no Haptic Engine runs (`isUnusedBabylonModule`) to an empty module, so
 * neither the editor nor an exported game ships them. A module some other module imports statically is left alone: it
 * is part of the code that runs.
 */
export function leaveOutUnusedBabylonModules(): Plugin {
  return {
    name: "unused-babylon-modules",
    async resolveDynamicImport(source, importer) {
      if (typeof source !== "string") return null;
      const resolved = await this.resolve(source, importer);
      return resolved && isUnusedBabylonModule(resolved.id) ? EMPTY_MODULE : null;
    },
    resolveId(id) {
      return id === EMPTY_MODULE ? id : null;
    },
    load(id) {
      return id === EMPTY_MODULE ? "export {};" : null;
    },
  };
}
