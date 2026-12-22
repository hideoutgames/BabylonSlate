import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { CommandMessage } from "@haptic/bridge";
import { setTiles } from "@haptic/assets";
import { applyTilemapAlbedoTextures, spritePixelsPerUnit } from "./mesh-assets";
import { stampOverlayPick } from "./snapshot-assign-mesh";
import type { SnapshotSceneBinding } from "./snapshot-binding";
import { playVisualComponentsOf, pendingVisualReplacement, visualAssignmentOf } from "./snapshot-component-commands";
import { reapplyPlayVisualVisibility } from "./snapshot-visibility";
import { applyPlayVisualSorting, playTilemapOf, tilemapCopyKey } from "./snapshot-visual-factory";
import { patchTilemapMeshes, worldTileSize } from "./tilemap-mesh";

/**
 * Set Tile in Play: the component's copy takes the cells, and its live (and prepared) chunk meshes rebuild only the
 * chunks those cells are in, in the frame that applies the command, bound to their atlas, lit, sorted, hidden and hit by
 * taps as before.
 */
export function applyTilemapCellsCommand(binding: SnapshotSceneBinding, command: Extract<CommandMessage, { type: "setTilemapCells" }>): void {
  const previous = playTilemapOf(binding, command.slotId, command.componentId, command.assetGuid);
  if (!previous) return;
  let next = previous;
  for (const write of command.writes) next = setTiles(next, write.layerId, [{ x: write.x, y: write.y, id: write.gid }]);
  let copies = binding.tilemapCopies.get(command.slotId);
  if (!copies) binding.tilemapCopies.set(command.slotId, copies = new Map());
  copies.set(tilemapCopyKey(command.componentId, command.assetGuid), next);
  const part = binding.meshParts.get(command.slotId)?.find((candidate) => candidate.componentId === command.componentId);
  // Another Tilemap assigned since keeps the meshes: these cells wait in the copy.
  if (next === previous || (part ? part.meshAssetGuid : binding.meshAssetGuids.get(command.slotId)) !== command.assetGuid) return;
  const live = binding.meshes.get(command.slotId);
  const prepared = pendingVisualReplacement(binding, command.slotId);
  const layerSpace = binding.isOverlaySlot?.(command.slotId) === true;
  const size = worldTileSize(next, spritePixelsPerUnit(undefined, binding, layerSpace));
  const shadingMode = part?.shadingMode ?? binding.meshSorting.get(command.slotId)?.shadingMode ?? "2d";
  for (const root of prepared && prepared !== live ? [live, prepared] : [live]) {
    if (!root || root.isDisposed()) continue;
    const mesh: Mesh = playVisualComponentsOf(root)?.get(command.componentId) ?? root;
    const made = patchTilemapMeshes(mesh.getScene(), mesh, previous, next, binding.tilesets ?? new Map(), size.width, size.height);
    if (made && made.length > 0) {
      applyTilemapAlbedoTextures(mesh, mesh.getScene(), binding, made, shadingMode);
      applyPlayVisualSorting(root, command.slotId, binding);
      reapplyPlayVisualVisibility(binding, root);
      // Only a Scene Layer's assignment says how taps hit it.
      const assignment = visualAssignmentOf(binding, command.slotId);
      if (assignment?.hitTest) stampOverlayPick(root, assignment);
    }
  }
}
