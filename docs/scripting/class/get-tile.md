---
node: tilemap.getTile
---

# Get Tile

Returns the tile on one cell of a Tilemap layer.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| Target | TilemapComponent Reference | The Tilemap component, or a Tilemap actor. |
| Layer | String | The layer's name, as the Tilemap asset's Layers list shows it. Empty is the first layer. |
| X | Integer | The cell's column. |
| Y | Integer | The cell's row, counting up. |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Tileset | Tileset Asset | The Tileset the tile comes from; empty for an empty cell. |
| Tile ID | Integer | The tile's number in its Tileset, counting from 1 at the image's top left, row by row; 0 for an empty cell. |
| Has Tile | Boolean | True when the cell holds a tile. |

## Notes

- It reads this actor's tiles, including what [Set Tile](set-tile.md) and [Clear Tile](clear-tile.md) changed.
- A cell outside a bounded map reads empty.
- A **Layer** name the map does not have reads empty, with the same warning.
- A **Target** actor without a Tilemap component reads empty: Play warns once for each node and actor, naming the actor, in the **Output Log** and the **Preview Session Report**. An empty **Target** logs an error.
