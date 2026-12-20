---
node: tilemap.tileToWorld
---

# Tile to World

Returns the world location of a Tilemap cell's centre.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| Target | TilemapComponent Reference | The Tilemap component, or a Tilemap actor. |
| X | Integer | The cell's column. |
| Y | Integer | The cell's row, counting up. |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Location | Vector3 | The cell's centre in the world. |
| In Bounds | Boolean | False when the cell lies outside a bounded map; Location is still its centre. |

## Notes

- Follows the actor's and the component's location, rotation and scale, the map's tile size and an unbounded map's **Pivot**.
- [World to Tile](world-to-tile.md) does the opposite.
- A **Target** actor without a Tilemap component gives 0, 0, 0 and false: Play warns once for each node and actor, naming the actor, in the **Output Log** and the **Preview Session Report**. An empty **Target** logs an error.
