import { assetSourceHeader } from "./installed-asset";
import { environmentTextureContainer } from "./environment-texture";

/** The loaded Textures a script can set on a Material's Texture Parameter, and the cubes it can set on a Cube Texture Parameter, as a session's load takes them. */
export function materialParameterTextures(
  textures: ReadonlyMap<string, Uint8Array | Blob> = new Map(),
  renderTargetTextures: ReadonlyMap<string, unknown> = new Map(),
): { materialTextureAssetGuids: string[]; materialCubeTextureAssetGuids: string[] } {
  const pictures = new Set<string>(), cubes: string[] = [];
  for (const [guid, source] of textures) {
    const header = assetSourceHeader(source);
    if (header && environmentTextureContainer(header)) cubes.push(guid);
    else pictures.add(guid);
  }
  for (const guid of renderTargetTextures.keys()) pictures.add(guid);
  return { materialTextureAssetGuids: [...pictures], materialCubeTextureAssetGuids: cubes };
}
