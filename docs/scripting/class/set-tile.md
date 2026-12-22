---
node: tilemap.setTile
---

# Set Tile

Places one tile on a cell of an actor's Tilemap while the game runs.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| In | Exec |  |
| Target | TilemapComponent Reference | The Tilemap component, or a Tilemap actor. |
| Layer | String | The layer's name, as the Tilemap asset's Layers list shows it. Empty is the first layer. |
| X | Int | The cell's column. |
| Y | Int | The cell's row, counting up. |
| Tileset | Tileset Asset | One of the Tilesets the Tilemap uses. With none chosen, **Compiler Results** shows a warning. A Tileset that is None when the node runs changes nothing, leaves **Success** false and is reported once in the **Output Log**. To empty a cell, use [Clear Tile](clear-tile.md). |
| Tile ID | Int | The tile's number in that Tileset, counting from 1. 0 empties the cell. Defaults to 1. |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Out | Exec |  |
| Success | Bool | False when nothing was written: a cell outside a bounded map, a Tile ID the Tileset does not have, or the problems below. |

## Notes

- The tile draws from the next frame, and its collision and 2D light shadows change with it: a solid tile placed blocks, one removed stops blocking.
- Write as many tiles at once as you need, such as from a loop: they show together, and the map is rebuilt once.
- It writes exactly the tile given. Autotile terrains are not resolved again, so neighbouring tiles keep theirs.
- Changes belong to this actor and Tilemap for the session only: another Tilemap set on the component shows its own tiles. The Tilemap asset and the Scene are never changed, other actors drawing the same Tilemap keep their tiles, an actor made again (Play started again, or its Scene streamed out and back in) starts from the painted tiles, and Save Games do not keep them.
- A **Tileset** the Tilemap does not use writes nothing, and Play warns once for each node and actor.
- A **Layer** name the map does not have writes nothing, with the same warning.
- A **Target** actor without a Tilemap component changes nothing: Play warns once for each node and actor, naming the actor, in the **Output Log** and the **Preview Session Report**. An empty **Target** logs an error.
