import { normalizeWaterDefinition, type CollisionTriangleMesh } from "@haptic/core";
import { parseAnimGraphDocument } from "@haptic/anim-graph";
import { parseBehaviourTreeDocument, parseBlackboardDocument } from "@haptic/behaviour-tree";
import { normalizeModelPayload, normalizeTilemapPayload, normalizeTilesetPayload, parseSpriteAnimationPayload, parseSpritePayload } from "@haptic/assets";
import type { ControlMessage, CookedCollisionMeshEntry } from "@haptic/bridge";
import type { RuntimeDriver } from "./driver";

/**
 * Registers a content control's assets with a runtime, in the game worker and in process alike; false for any other
 * control. Scripts and the navigation mesh are not among them: they load over time, which the boot waits for.
 */
export function applyRuntimeContentControl(runtime: RuntimeDriver, control: ControlMessage): boolean {
  switch (control.type) {
    case "loadSceneContent": runtime.registerSceneContent(control); return true;
    case "loadAnimGraphs":
      for (const entry of control.graphs) { const document = parseAnimGraphDocument(entry.document); if (document) runtime.registerAnimGraph(entry.guid, document); }
      return true;
    case "loadBehaviourTrees":
      for (const entry of control.trees) { const document = parseBehaviourTreeDocument(entry.document); if (document) runtime.registerBehaviourTree(entry.guid, document); }
      for (const entry of control.blackboards ?? []) { const document = parseBlackboardDocument(entry.document); if (document) runtime.registerBlackboard(entry.guid, document); }
      return true;
    case "loadWater": runtime.registerWaterContent(new Map(control.waters.map(entry => [entry.guid, normalizeWaterDefinition(entry.document)]))); return true;
    case "loadText2DLayoutFonts": runtime.addText2DLayoutFonts(control.fonts); return true;
    case "loadText2DGlyphs": runtime.addText2DGlyphs(control.table); return true;
    case "loadTilemaps":
      runtime.registerTileContent({ tilemaps: new Map(control.tilemaps.map(entry => [entry.guid, normalizeTilemapPayload(entry.document)])), tilesets: new Map(control.tilesets.map(entry => [entry.guid, normalizeTilesetPayload(entry.document)])), pixelsPerUnit: control.pixelsPerUnit });
      return true;
    case "loadSprites":
      runtime.registerSpriteContent({ sprites: new Map(control.sprites.flatMap(entry =>
        entry.document && typeof entry.document === "object" ? [[entry.guid, parseSpritePayload(entry.document)] as const] : [])), spriteAnimations: new Map(control.spriteAnimations.map(entry => [entry.guid, parseSpriteAnimationPayload(entry.document)])), pixelsPerUnit: control.pixelsPerUnit });
      return true;
    case "loadModels":
      runtime.registerModelContent({ models: new Map(control.models.map(entry => [entry.guid, normalizeModelPayload(entry.document)])), complexMeshes: cookedCollisionMeshMap(control.complexMeshes) });
      return true;
    case "loadComplexCollision": runtime.registerComplexCollisionMeshes(cookedCollisionMeshMap(control.meshes), control.unavailable); return true;
    case "loadModelTriangles": runtime.receiveModelTriangles(control.assetGuid, control.mesh); return true;
    default: return false;
  }
}

/** Apply the same prepared source controls in worker and in-process hosts. */
export async function applyRuntimeSourceControl(runtime: RuntimeDriver, control: ControlMessage): Promise<boolean> {
  switch (control.type) {
    case "loadScripts":
      if (control.replace) await runtime.replaceScriptSources(control.scripts, control.retain);
      else await runtime.loadScripts(control.scripts);
      for (const entry of control.spawn ?? []) runtime.spawnScriptedActor(entry);
      return true;
    case "loadNavMesh": await runtime.loadNavMesh(control.bytes ? new Uint8Array(control.bytes) : undefined); return true;
    default: return applyRuntimeContentControl(runtime, control);
  }
}

/** Index cooked collision entries by Model guid without copying their typed arrays. */
function cookedCollisionMeshMap(entries: readonly CookedCollisionMeshEntry[] | undefined): Map<string, CollisionTriangleMesh> {
  return new Map((entries ?? []).map(entry => [entry.guid, { positions: entry.positions, indices: entry.indices }]));
}
