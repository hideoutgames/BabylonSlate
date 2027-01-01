import type { Camera } from "@babylonjs/core/Cameras/camera";
import type { Scene } from "@babylonjs/core/scene";
import { normalizeScenePostProcessStack } from "@haptic/core";
import type { MaterialParameterValue } from "@haptic/bridge";
import type { MaterialDocument } from "@haptic/shader-graph";
import type { MaterialLibrary } from "./material-library";

/** The diagnostic code of a post-process pass whose Material document the renderer does not have. */
export const POST_PROCESS_MATERIAL_MISSING_CODE = "material.framegraph.missing";

/**
 * The message for `POST_PROCESS_MATERIAL_MISSING_CODE`: `name` is the Material's asset name when the host knows it
 * (the renderer has only its guid, which a message never shows), and the hint gives the usual cause, a Soft
 * reference nothing loaded.
 */
export function postProcessMaterialMissingMessage(name?: string): string {
  return `${name ? `Post-Process Material "${name}"` : "A Post-Process Material"} is missing: it was not loaded, or the game does not include it. ` +
    "A Material a script sets from a Soft variable loads first; set the variable to Hard (Load With Owner), " +
    "or load it with Load Asset (Async), to have it ready at once.";
}

/**
 * A post-process diagnostic's message for the Output Log: a missing Material named by `nameOf` (the host's asset
 * catalog) when it knows the asset, else the message as the renderer wrote it.
 */
export function postProcessDiagnosticMessage(
  diagnostic: Pick<PostProcessStackDiagnostic, "code" | "message" | "materialGuid">,
  nameOf: (guid: string) => string | undefined,
): string {
  if (diagnostic.code !== POST_PROCESS_MATERIAL_MISSING_CODE || !diagnostic.materialGuid) return diagnostic.message;
  const name = nameOf(diagnostic.materialGuid)?.trim();
  return name ? postProcessMaterialMissingMessage(name) : diagnostic.message;
}

/** One authored entry of a scene's ordered post-process chain. */
export interface PostProcessStackEntry {
  id?: string;
  materialGuid: string;
  enabled: boolean;
  order: number;
  scalable?: boolean;
  parameters?: Record<string, MaterialParameterValue>;
}

/** Scene documents omit `order`; normalize fills it from array index. */
export type PostProcessStackInput = {
  id?: string;
  materialGuid: string;
  enabled?: boolean;
  order?: number;
  scalable?: boolean;
  parameters?: Record<string, MaterialParameterValue>;
};

export function normalizePostProcessStack(
  value: unknown,
): PostProcessStackEntry[] {
  if (!Array.isArray(value)) return [];
  const entries = value
    .flatMap((entry, index) => {
      if (!entry || typeof entry !== "object") return [];
      const record = entry as Record<string, unknown>;
      const materialGuid = record.materialGuid;
      if (typeof materialGuid !== "string" || materialGuid === "") return [];
      return [
        {
          id: record.id,
          parameters: record.parameters,
          materialGuid,
          ...(record.scalable === true ? { scalable: true } : {}),
          enabled: record.enabled !== false,
          order:
            typeof record.order === "number" && Number.isFinite(record.order)
              ? record.order
              : index,
        },
      ];
    });
  // The Scene normalizer keeps the first entry for each id and drops an entry
  // without one, so its results pair with these entries by id.
  const identities = new Map(normalizeScenePostProcessStack(entries).map((entry) => [entry.id, entry]));
  return entries.flatMap((entry) => {
    const identity = typeof entry.id === "string" ? identities.get(entry.id) : undefined;
    if (!identity) return [];
    identities.delete(identity.id);
    return [{ ...entry, parameters: identity.parameters, id: identity.id }];
  }).sort((a, b) => a.order - b.order);
}

export interface AttachedPostProcessStack {
  /** Updates only this live entry's instance, without recompiling its asset. */
  setParameter: (entryId: string, name: string, value: MaterialParameterValue) => boolean;
  getParameter: (entryId: string, name: string) => MaterialParameterValue | null;
  resetParameter: (entryId: string, name: string) => boolean;
  /** Has the passes' Materials follow the Scene's quality level; false where the stack has to be attached anew for it. */
  refreshMaterials: () => boolean;
  dispose: () => void;
  /** Bounded cleanup/reporting; rejection never grants permission to release sources. */
  whenDisposed: () => Promise<void>;
  /** Actual CPU/native reference release, independent of a GPU drain boundary. */
  whenReleased: () => Promise<void>;
}

export interface PostProcessStackDiagnostic {
  message: string;
  nodeId?: string;
  materialGuid?: string;
  code?: string;
}

export interface AttachPostProcessStackOptions {
  scene: Scene;
  resolutionScale?: number;
  camera: Camera;
  library: MaterialLibrary;
  stack: readonly PostProcessStackEntry[];
  documentFor: (materialGuid: string) => MaterialDocument | null;
  onDiagnostic?: (diagnostic: PostProcessStackDiagnostic) => void;
}
