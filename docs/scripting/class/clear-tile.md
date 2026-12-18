---
node: tilemap.clearTile
---

# Clear Tile

Empties one cell of an actor's Tilemap while the game runs.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| In | Exec |  |
| Target | TilemapComponent Reference | The Tilemap component, or a Tilemap actor. |
| Layer | String | The layer's name, as the Tilemap asset's Layers list shows it. Empty is the first layer. |
| X | Integer | The cell's column. |
| Y | Integer | The cell's row, counting up. |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Out | Exec |  |
| Success | Boolean | False for a cell outside a bounded map and the problems below. True for a cell that was already empty. |

## Notes

- The cell disappears from the next frame, with its collision and 2D light shadows. Neighbouring autotiles keep their tiles.
- Changes belong to this actor for the session only. The Tilemap asset and the Scene are never changed, other actors drawing the same Tilemap keep their tiles, an actor made again (Play started again, or its Scene streamed out and back in) starts from the painted tiles, and Save Games do not keep them.
- A **Layer** name the map does not have clears nothing, with the same warning.
- A **Target** actor without a Tilemap component changes nothing: Play warns once for each node and actor, naming the actor, in the **Output Log** and the **Preview Session Report**. An empty **Target** logs an error.
