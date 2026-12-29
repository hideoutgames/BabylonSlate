import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import { Constants } from "@babylonjs/core/Engines/constants";
import type { Light } from "@babylonjs/core/Lights/light";
import { LightConstants } from "@babylonjs/core/Lights/lightConstants";
import type { ShadowGenerator } from "@babylonjs/core/Lights/Shadows/shadowGenerator";
import type { SubMesh } from "@babylonjs/core/Meshes/subMesh";

type Generator = ShadowGenerator & {
  _light: Light;
  _textureType: number;
  _isReadyCustomDefines(defines: string[], subMesh: SubMesh, useInstances: boolean): void;
};

const lightTypes = new Map<string, string>();

/** A light class's `SM_LIGHTTYPE` define. */
function lightType(name: string): string {
  let define = lightTypes.get(name);
  if (!define) lightTypes.set(name, define = `#define SM_LIGHTTYPE_${name.toUpperCase()}`);
  return define;
}

/**
 * The defines of a caster's depth program, Babylon 9.40's own (`ShadowGenerator._prepareShadowDefines`), in its order.
 * Every caster asks for them in every map each frame, and Babylon puts each line together from its name and value anew;
 * these are the same lines, each kept once, so comparing them with a program's compares the strings themselves.
 */
function prepareShadowDefines(this: Generator, subMesh: SubMesh, useInstances: boolean, defines: string[], isTransparent: boolean): string[] {
  const light = this.getLight();
  defines.push(lightType(this._light.getClassName()));
  defines.push(this._textureType !== Constants.TEXTURETYPE_UNSIGNED_BYTE ? "#define SM_FLOAT 1" : "#define SM_FLOAT 0");
  defines.push(this.useExponentialShadowMap || this.useBlurExponentialShadowMap ? "#define SM_ESM 1" : "#define SM_ESM 0");
  defines.push(this.usePercentageCloserFiltering || this.useContactHardeningShadow ? "#define SM_DEPTHTEXTURE 1" : "#define SM_DEPTHTEXTURE 0");
  const mesh = subMesh.getMesh();
  defines.push(this.normalBias && mesh.isVerticesDataPresent(VertexBuffer.NormalKind) ? "#define SM_NORMALBIAS 1" : "#define SM_NORMALBIAS 0");
  defines.push(light.getTypeID() === LightConstants.LIGHTTYPEID_DIRECTIONALLIGHT ? "#define SM_DIRECTIONINLIGHTDATA 1" : "#define SM_DIRECTIONINLIGHTDATA 0");
  defines.push((this._light as unknown as { needCube(): boolean }).needCube() ? "#define SM_USEDISTANCE 1" : "#define SM_USEDISTANCE 0");
  defines.push(this.enableSoftTransparentShadow && isTransparent ? "#define SM_SOFTTRANSPARENTSHADOW 1" : "#define SM_SOFTTRANSPARENTSHADOW 0");
  this._isReadyCustomDefines(defines, subMesh, useInstances);
  return defines;
}

/** Has `generator` ask for its casters' defines through `prepareShadowDefines`. */
export function keepShadowDefines(generator: ShadowGenerator): void {
  if (typeof (generator as unknown as { _prepareShadowDefines?: unknown })._prepareShadowDefines !== "function")
    throw new Error("Babylon 9.40 ShadowGenerator._prepareShadowDefines not found");
  Object.defineProperty(generator, "_prepareShadowDefines", { value: prepareShadowDefines, configurable: true, writable: true });
}
