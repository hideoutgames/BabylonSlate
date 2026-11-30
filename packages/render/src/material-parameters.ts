import { instanceParameterOf, instanceParameterValue, setInstanceParameterValue } from "./instance-parameters";
import { TextureBlock } from "@babylonjs/core/Materials/Node/Blocks/Dual/textureBlock";
import { InputBlock } from "@babylonjs/core/Materials/Node/Blocks/Input/inputBlock";
import type { NodeMaterial } from "@babylonjs/core/Materials/Node/nodeMaterial";
import { RawTexture } from "@babylonjs/core/Materials/Textures/rawTexture";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import type { Material } from "@babylonjs/core/Materials/material";
import { Color4 } from "@babylonjs/core/Maths/math.color";
import { Vector2, Vector3, Vector4 } from "@babylonjs/core/Maths/math.vector";
import type { MaterialParameterValue } from "@haptic/bridge";
import { copyMaterialParameterValue } from "@haptic/core";
import type { MaterialBuildPlan } from "@haptic/shader-graph";
import type { BlockRealization } from "./material-block-registry";
import { isDisposedGpuTexture } from "./gpu-resource-live";
import { MaterialRecordReadBlock } from "./material-record";
import { markSceneReadinessDirty } from "./scene-readiness-signal";

/** Reject invalid writes before replacing a component's replayable value. */
export function validMaterialParameterValue(
  parameter: MaterialParameterValue,
  resolveTexture?: (guid: string) => Texture | null,
): boolean {
  switch (parameter.kind) {
    case "float":
      return Number.isFinite(parameter.value);
    case "vec2":
      return parameter.value.length === 2 && parameter.value.every(Number.isFinite);
    case "vec3":
      return parameter.value.length === 3 && parameter.value.every(Number.isFinite);
    case "vec4":
    case "color":
      return (
        parameter.value.length === 4 && parameter.value.every(Number.isFinite)
      );
    case "texture": {
      if (!parameter.textureAssetGuid) return true;
      const texture = resolveTexture?.(parameter.textureAssetGuid);
      return (
        !!texture && !texture.isCube && !isDisposedGpuTexture(texture) && !texture.loadingError
      );
    }
  }
}

/** Per compiled Material: how many times a parameter value, texture or deferred texture load has changed it. */
const parameterRevisions = new WeakMap<NodeMaterial, number>();

/**
 * The parameter revision of a Material compiled from a plan (`createMaterialParameterBindings`), or undefined for any
 * other Material. It counts every applied value change, texture assignment and deferred texture load, so a reader that
 * caches what the Material draws can tell an unchanged Material from an edited one.
 */
export function materialParameterRevision(material: Material): number | undefined {
  return parameterRevisions.get(material as NodeMaterial);
}

/** The white 1×1 textures an unassigned Texture Parameter samples: written once when made, never again. */
const placeholderTextures = new WeakSet<Texture>();

/** Whether `texture` is the white placeholder an unassigned Texture Parameter samples. */
export function isParameterPlaceholderTexture(texture: unknown): boolean {
  return placeholderTextures.has(texture as Texture);
}

/** Bind authored parameter names to uniforms and to every sample of a Texture Parameter. */
export function createMaterialParameterBindings(
  plan: MaterialBuildPlan,
  realized: ReadonlyMap<string, BlockRealization>,
  material: NodeMaterial,
  resolveTexture?: (guid: string) => Texture | null,
) {
  const parameters = new Map(
    plan.operations
      .filter(
        (operation) =>
          operation.nodeType.startsWith("param.") &&
          operation.source.callPath.length === 0,
      )
      .map((operation) => [
        String(operation.properties.name ?? "").trim(),
        operation,
      ]),
  );
  const textureObservers = new Map<string, () => void>();
  const copy = copyMaterialParameterValue;
  const defaults = new Map<string, MaterialParameterValue>();
  /** The block holding a parameter's value: a record slot (`MaterialRecordReadBlock`) or a uniform. */
  const valueBlock = (block: unknown) => block instanceof InputBlock || block instanceof MaterialRecordReadBlock ? block : null;
  for (const [name, operation] of parameters) {
    const block = valueBlock(realized.get(operation.id)?.blocks[0]);
    // A per-instance parameter's attribute block holds no value: the Material's is recorded with it.
    const perInstance = instanceParameterValue(material, name);
    if (perInstance) {
      defaults.set(name, perInstance);
    } else if (operation.nodeType === "param.texture") {
      defaults.set(name, { kind: "texture", textureAssetGuid:
        typeof operation.properties.textureGuid === "string" ? operation.properties.textureGuid : null });
    } else if (block && operation.nodeType === "param.float") {
      defaults.set(name, { kind: "float", value: block.value as number });
    } else if (block && block.value instanceof Vector2) {
      defaults.set(name, { kind: "vec2", value: [block.value.x, block.value.y] });
    } else if (block && block.value instanceof Vector3) {
      defaults.set(name, { kind: "vec3", value: [block.value.x, block.value.y, block.value.z] });
    } else if (block && block.value instanceof Vector4) {
      defaults.set(name, { kind: "vec4", value: [block.value.x, block.value.y, block.value.z, block.value.w] });
    } else if (block && block.value instanceof Color4) {
      const color = block.value;
      defaults.set(name, { kind: "color", value: [color.r, color.g, color.b, color.a] });
    }
  }
  const values = new Map([...defaults].map(([name, value]) => [name, copy(value)]));
  let emptyTexture: RawTexture | null = null;
  let disposed = false;

  const whiteTexture = (): RawTexture => {
    if (emptyTexture) return emptyTexture;
    emptyTexture = RawTexture.CreateRGBATexture(
      new Uint8Array([255, 255, 255, 255]),
      1,
      1,
      material.getScene(),
      false,
      false,
      Texture.NEAREST_SAMPLINGMODE,
    );
    placeholderTextures.add(emptyTexture);
    return emptyTexture;
  };

  parameterRevisions.set(material, 0);
  const dirty = (textures = false): void => {
    if (disposed) return;
    parameterRevisions.set(material, (parameterRevisions.get(material) ?? 0) + 1);
    const scene = material.getScene();
    if (!textures) {
      // A value is a uniform: the next bind uploads it once the Scene forgets which Material it bound
      // last, also for a frozen Play Material. Nothing about the shader changes, so no submesh is marked
      // dirty: `markDirty` walks every mesh of the Scene, and a script may write a parameter every tick.
      scene.resetCachedMaterial();
      return;
    }
    // A new texture assignment or its deferred load changes material defines
    // and readiness; reopen the cached strict probe.
    markSceneReadinessDirty(scene, "materialParameters");
    const blocked = scene.blockMaterialDirtyMechanism;
    scene.blockMaterialDirtyMechanism = false;
    try {
      material.markDirty(true);
      scene.resetCachedMaterial();
    } finally {
      scene.blockMaterialDirtyMechanism = blocked;
    }
  };

  const bindings = {
    getParameter(name: string): MaterialParameterValue | null {
      const value = !disposed && values.get(name);
      return value ? copy(value) : null;
    },
    resetParameter(name: string): boolean {
      const value = defaults.get(name);
      return !!value && bindings.setParameter(name, value);
    },
    setParameter(name: string, parameter: MaterialParameterValue): boolean {
      if (disposed) return false;
      const operation = parameters.get(name);
      if (
        !operation ||
        operation.nodeType !== `param.${parameter.kind}` ||
        !validMaterialParameterValue(parameter, resolveTexture)
      )
        return false;
      if (parameter.kind === "texture") {
        const texture = parameter.textureAssetGuid
          ? (resolveTexture?.(parameter.textureAssetGuid) ?? null)
          : whiteTexture();
        const block = realized.get(operation.id)?.outputs.out?.ownerBlock as
          { texture?: Texture | null } | undefined;
        if (!block) return false;
        if (block.texture === texture) { values.set(name, copy(parameter)); return true; }
        block.texture = texture;
        textureObservers.get(name)?.();
        textureObservers.delete(name);
        if (texture && texture !== emptyTexture && !texture.isReady()) {
          const observer = texture.onLoadObservable.addOnce(() => dirty(true));
          textureObservers.set(name, () =>
            texture.onLoadObservable.remove(observer),
          );
        }
        dirty(true);
        values.set(name, copy(parameter));
        return true;
      }
      if (instanceParameterOf(material, name)) {
        // Every mesh the Material draws without a value of its own draws this one; no uniform or Effect changes.
        if (!setInstanceParameterValue(material, name, parameter)) return false;
        values.set(name, copy(parameter));
        parameterRevisions.set(material, (parameterRevisions.get(material) ?? 0) + 1);
        return true;
      }
      const block = valueBlock(realized.get(operation.id)?.blocks[0]);
      if (!block) return false;
      // Resolve replays every stored value; an unchanged uniform must not
      // reset readiness for every mesh using this material.
      const current: unknown = block.value;
      if (parameter.kind === "float") {
        if (current === parameter.value) { values.set(name, copy(parameter)); return true; }
        block.value = parameter.value;
      } else if (parameter.kind === "vec2") {
        const [x, y] = parameter.value;
        if (current instanceof Vector2 && current.x === x && current.y === y) {
          values.set(name, copy(parameter));
          return true;
        }
        block.value = new Vector2(x, y);
      } else if (parameter.kind === "vec3") {
        const [x, y, z] = parameter.value;
        if (current instanceof Vector3 && current.x === x && current.y === y && current.z === z) {
          values.set(name, copy(parameter));
          return true;
        }
        block.value = new Vector3(x, y, z);
      } else if (parameter.kind === "vec4") {
        const [x, y, z, w] = parameter.value;
        if (current instanceof Vector4 && current.x === x && current.y === y && current.z === z && current.w === w) {
          values.set(name, copy(parameter));
          return true;
        }
        block.value = new Vector4(x, y, z, w);
      } else {
        const [r, g, b, a] = parameter.value;
        if (current instanceof Color4 && current.r === r && current.g === g && current.b === b && current.a === a) {
          values.set(name, copy(parameter));
          return true;
        }
        block.value = new Color4(r, g, b, a);
      }
      dirty();
      values.set(name, copy(parameter));
      return true;
    },
    dispose(): void {
      disposed = true;
      values.clear();
      defaults.clear();
      for (const remove of textureObservers.values()) remove();
      textureObservers.clear();
      if (emptyTexture) {
        for (const realization of realized.values()) {
          for (const block of realization.blocks) {
            // ImageSourceBlock owns the texture behind connected sample getters.
            if (block instanceof TextureBlock && block.hasImageSource) continue;
            const textured = block as { texture?: Texture | null };
            if (textured.texture === emptyTexture) textured.texture = null;
          }
        }
        emptyTexture.dispose();
        emptyTexture = null;
      }
    },
  };
  return bindings;
}
