import type { SerializedComponent } from "@haptic/core";
import { PREFAB_ROOT_ID } from "./prefab-preview";
import { singleComponentDiagnostics } from "./single-component-diagnostics";
import { diagnostic, type Diagnostic } from "@haptic/scripting";
import { modelSimpleColliderCount, normalizeModelPayload, type AssetRegistry } from "@haptic/assets";
import {
  physicsActorsDiagnostics,
  type PhysicsActorLike,
  type PhysicsDiagnosticsContext,
} from "@haptic/physics";

/** Document kinds whose unsaved content decides a Model's simple collision shapes. */
export const MODEL_DOCUMENT_KINDS = ["model"] as const;

/**
 * Simple collision shape count of a Model by asset GUID, from its open (possibly unsaved)
 * document before its saved header. Anything that is not a known Model answers undefined,
 * so a missing asset is never reported as a Model without shapes.
 */
export function modelSimpleColliderCounter(
  registry: Pick<AssetRegistry, "getByGuid"> | null | undefined,
  openModels: readonly { ref: { path: string }; content: unknown }[] = [],
): (assetGuid: string) => number | undefined {
  return (assetGuid) => {
    const asset = registry?.getByGuid(assetGuid);
    if (!asset || asset.placeholder || asset.header.type !== "Model") return undefined;
    const open = openModels.find((doc) => doc.ref.path === asset.path);
    return open ? normalizeModelPayload(open.content).simpleColliders.length : modelSimpleColliderCount(asset.header.payload ?? {});
  };
}

/** The name of a 2D Animation Graph by asset GUID; undefined for a 3D one, a missing asset and every other kind. */
export function spriteGraphNamer(registry: Pick<AssetRegistry, "getByGuid"> | null | undefined): (assetGuid: string) => string | undefined {
  return (assetGuid) => {
    const asset = registry?.getByGuid(assetGuid);
    return asset && !asset.placeholder && asset.header.type === "AnimationGraph2D" ? asset.header.name : undefined;
  };
}

/** A 2D Animation Graph draws in place of its actor's Sprite, so one beside a Sprite component with no Sprite draws nothing. */
function spriteGraphDiagnostics(
  actors: readonly (PhysicsActorLike & { name?: string })[],
  { assetGuid, graphId, spriteGraphName }: { assetGuid: string; graphId: string; spriteGraphName: (assetGuid: string) => string | undefined },
): Diagnostic[] {
  return actors.flatMap((actor) => {
    const sprites = actor.components.filter((component) => component.classId === "SpriteComponent");
    if (sprites.length === 0 || sprites.some((component) => component.properties?.assetGuid)) return [];
    const graph = actor.components.map((component) => component.classId === "AnimationGraphComponent" && typeof component.properties?.graphGuid === "string"
      ? spriteGraphName(component.properties.graphGuid) : undefined).find((name) => name !== undefined);
    if (graph === undefined) return [];
    return [diagnostic({
      severity: "warning",
      code: "anim.spriteMissing",
      message: `Animation Graph "${graph}" shows nothing on ${actor.name ?? "this Class"}: its Sprite component has no Sprite. Choose one; the graph's Sprite Animations then draw in its place.`,
      assetGuid,
      graphId,
      actorId: actor.id,
      componentId: sprites[0]!.id,
    })];
  });
}

/**
 * Pairing warnings for a Class's prefab: its whole lineage's components (`merged`) decide them, so an inherited Rigid
 * Body counts, and only those about a component of its own (`own`) are its rows; an ancestor reports the rest.
 */
export function classPhysicsDiagnostics(
  own: readonly SerializedComponent[] | undefined,
  merged: readonly SerializedComponent[],
  options: Parameters<typeof physicsPairingDiagnostics>[1],
): Diagnostic[] {
  const ids = new Set(own?.map((component) => component.id));
  return physicsPairingDiagnostics([{ id: PREFAB_ROOT_ID, components: [...merged] }], options)
    .filter((row) => ids.has(row.componentId ?? ""));
}

/**
 * Warnings about components of `actors` that need each other, as Compiler Results rows: physics, and with
 * `spriteGraphName` a 2D Animation Graph with no Sprite to draw on, and a component an actor uses only the first of. Pass `physicsWorld` for a Scene; a Class
 * prefab can be placed in either world, so it omits it and the 2D Mesh collision check is skipped.
 */
export function physicsPairingDiagnostics(
  actors: readonly (PhysicsActorLike & { name?: string })[],
  options: { assetGuid: string; graphId: string; spriteGraphName?: (assetGuid: string) => string | undefined } & PhysicsDiagnosticsContext,
): Diagnostic[] {
  const { assetGuid, graphId, spriteGraphName, ...context } = options;
  const sprites = spriteGraphName ? spriteGraphDiagnostics(actors, { assetGuid, graphId, spriteGraphName }) : [];
  return [...physicsActorsDiagnostics(actors, context).map((warning) =>
    diagnostic({
      severity: warning.severity,
      code: warning.code,
      message: warning.message,
      assetGuid,
      graphId,
      actorId: warning.actorId,
      componentId: warning.componentId,
    }),
  ), ...sprites, ...singleComponentDiagnostics(actors, { assetGuid, graphId })];
}
