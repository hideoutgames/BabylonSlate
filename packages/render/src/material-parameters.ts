import { instanceParameterOf, instanceParameterValue, setInstanceParameterValue } from "./instance-parameters";
import { InputBlock } from "@babylonjs/core/Materials/Node/Blocks/Input/inputBlock";
import type { NodeMaterial } from "@babylonjs/core/Materials/Node/nodeMaterial";
import { RawTexture } from "@babylonjs/core/Materials/Textures/rawTexture";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import type { Material } from "@babylonjs/core/Materials/material";
import { Color4 } from "@babylonjs/core/Maths/math.color";
import { Vector2, Vector3, Vector4 } from "@babylonjs/core/Maths/math.vector";
import type { MaterialParameterValue } from "@haptic/bridge";
import { copyMaterialParameterValue } from "@haptic/core";
import { isMaterialTextureParameter, materialParameterKind, materialTextureReads, type MaterialBuildPlan, type MaterialOperation, type MaterialTextureRead } from "@haptic/shader-graph";
import type { BlockRealization } from "./material-block-registry";
import { whiteCube } from "./engine-shared-textures";
import { isDisposedGpuTexture } from "./gpu-resource-live";
import { MaterialRecordReadBlock, type MaterialRecordValue } from "./material-record";
import { markSceneReadinessDirty } from "./scene-readiness-signal";

/** Reject invalid writes before replacing a component's replayable value. */
export function validMaterialParameterValue(
  parameter: MaterialParameterValue,
  resolveTexture?: (guid: string, read?: MaterialTextureRead) => Texture | null,
  /** The ways it is read: a cube's is `cube`, as a Cube Texture Parameter takes, and a picture's any other. */
  reads: readonly (MaterialTextureRead | undefined)[] = [undefined],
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
      const { textureAssetGuid } = parameter;
      return reads.every((read) => {
        const texture = resolveTexture?.(textureAssetGuid, read);
        return !!texture && texture.isCube === (read === "cube") && !isDisposedGpuTexture(texture) && !texture.loadingError;
      });
    }
  }
}

type ValueParameter = Exclude<MaterialParameterValue, { kind: "texture" }>;

/** A scalar, vector or colour parameter's value as its block holds it. */
function blockValue(parameter: ValueParameter): MaterialRecordValue {
  switch (parameter.kind) {
    case "float": return parameter.value;
    case "vec2": return new Vector2(...parameter.value);
    case "vec3": return new Vector3(...parameter.value);
    case "vec4": return new Vector4(...parameter.value);
    case "color": return new Color4(...parameter.value);
  }
}

/** Whether a block holding `current` already draws `parameter`. */
function sameValue(current: MaterialRecordValue, parameter: ValueParameter): boolean {
  if (typeof current === "number" || parameter.kind === "float") return current === parameter.value;
  const [x, y, z, w] = parameter.value;
  switch (parameter.kind) {
    case "vec2": return current instanceof Vector2 && current.x === x && current.y === y;
    case "vec3": return current instanceof Vector3 && current.x === x && current.y === y && current.z === z;
    case "vec4": return current instanceof Vector4 && current.x === x && current.y === y && current.z === z && current.w === w;
    case "color": return current instanceof Color4 && current.r === x && current.g === y && current.b === z && current.a === w;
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

/** Where one Material keeps its parameters' values: the blocks of its own graph, or a copy's own (`copyCompiledMaterial`). */
export interface MaterialParameterStore {
  /** A scalar, vector or colour parameter's value; undefined when nothing holds one. */
  read(operation: MaterialOperation): MaterialRecordValue | undefined;
  /** Gives the parameter's holder `value`, which the next bind uploads. */
  write(operation: MaterialOperation, value: MaterialRecordValue): void;
  /** What a Texture Parameter samples from, one for each way it is read (`materialTextureReads`). */
  textures(operation: MaterialOperation): readonly { texture: Texture | null }[];
}

/** The parameters of a Material whose graph is its own: record slots (`MaterialRecordReadBlock`), uniforms and samplers. */
export function graphParameterStore(realized: ReadonlyMap<string, BlockRealization>): MaterialParameterStore {
  const holder = (operation: MaterialOperation) => {
    const block: unknown = realized.get(operation.id)?.blocks[0];
    return block instanceof InputBlock || block instanceof MaterialRecordReadBlock ? block : null;
  };
  return {
    read: (operation) => holder(operation)?.value as MaterialRecordValue | undefined,
    write: (operation, value) => {
      const block = holder(operation);
      if (block) block.value = value;
    },
    textures: (operation) => realized.get(operation.id)?.textureSources ?? [],
  };
}

/** Bind authored parameter names to what `store` keeps and to every sample of a Texture Parameter. */
export function createMaterialParameterBindings(
  plan: MaterialBuildPlan,
  store: MaterialParameterStore,
  material: NodeMaterial,
  resolveTexture?: (guid: string, read?: MaterialTextureRead) => Texture | null,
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
  for (const [name, operation] of parameters) {
    const held = store.read(operation);
    // A per-instance parameter's attribute block holds no value: the Material's is recorded with it.
    const perInstance = instanceParameterValue(material, name);
    if (perInstance) {
      defaults.set(name, perInstance);
    } else if (isMaterialTextureParameter(operation.nodeType)) {
      defaults.set(name, { kind: "texture", textureAssetGuid:
        typeof operation.properties.textureGuid === "string" ? operation.properties.textureGuid : null });
    } else if (typeof held === "number" && operation.nodeType === "param.float") {
      defaults.set(name, { kind: "float", value: held });
    } else if (held instanceof Vector2) {
      defaults.set(name, { kind: "vec2", value: [held.x, held.y] });
    } else if (held instanceof Vector3) {
      defaults.set(name, { kind: "vec3", value: [held.x, held.y, held.z] });
    } else if (held instanceof Vector4) {
      defaults.set(name, { kind: "vec4", value: [held.x, held.y, held.z, held.w] });
    } else if (held instanceof Color4) {
      defaults.set(name, { kind: "color", value: [held.r, held.g, held.b, held.a] });
    }
  }
  const values = new Map([...defaults].map(([name, value]) => [name, copy(value)]));
  let emptyTexture: RawTexture | null = null;
  /** What samples `emptyTexture`. */
  const blank = new Set<{ texture: Texture | null }>();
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
      undefined,
      undefined,
      // One program with a color picture. White is white either way.
      true,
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
      const reads = operation ? materialTextureReads(operation) : [];
      if (
        !operation ||
        materialParameterKind(operation.nodeType) !== parameter.kind ||
        !validMaterialParameterValue(parameter, resolveTexture, reads)
      )
        return false;
      if (parameter.kind === "texture") {
        const guid = parameter.textureAssetGuid;
        const blocks = store.textures(operation);
        if (!blocks.length) return false;
        const textures = reads.map((read) => guid ? (resolveTexture?.(guid, read) ?? null) : read === "cube" ? whiteCube(material.getScene().getEngine()) as Texture : whiteTexture());
        if (blocks.every((block, index) => block.texture === textures[index])) { values.set(name, copy(parameter)); return true; }
        textureObservers.get(name)?.();
        textureObservers.delete(name);
        const loading: (() => void)[] = [];
        for (const [index, block] of blocks.entries()) {
          const texture = textures[index] ?? null;
          block.texture = texture;
          if (texture !== null && texture === emptyTexture) blank.add(block);
          else blank.delete(block);
          if (!texture || texture === emptyTexture || texture.isReady()) continue;
          const observer = texture.onLoadObservable.addOnce(() => dirty(true));
          loading.push(() => texture.onLoadObservable.remove(observer));
        }
        if (loading.length) textureObservers.set(name, () => { for (const stop of loading) stop(); });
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
      const current = store.read(operation);
      if (current === undefined) return false;
      // Resolve replays every stored value; an unchanged uniform must not
      // reset readiness for every mesh using this material.
      if (!sameValue(current, parameter)) {
        store.write(operation, blockValue(parameter));
        dirty();
      }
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
        for (const block of blank) if (block.texture === emptyTexture) block.texture = null;
        blank.clear();
        emptyTexture.dispose();
        emptyTexture = null;
      }
    },
  };
  return bindings;
}
