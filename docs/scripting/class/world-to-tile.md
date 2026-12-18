---
node: tilemap.worldToTile
---

# World To Tile

Returns the Tilemap cell under a world location.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| Target | TilemapComponent Reference | The Tilemap component, or a Tilemap actor. |
| Location | Vector3 | A world location. |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| X | Integer | The cell's column. |
| Y | Integer | The cell's row. |
| In Bounds | Boolean | False when the cell lies outside a bounded map; X and Y are still the cell. |

## Notes

- Follows the actor's and the component's location, rotation and scale, the map's tile size and an unbounded map's **Pivot**. The location is read flat onto the map, so its depth does not matter.
- A layer's parallax moves only what the camera sees, so cells are the same on every layer.
- [Tile To World](tile-to-world.md) does the opposite.
- A **Target** actor without a Tilemap component gives 0, 0 and false: Play warns once for each node and actor, naming the actor, in the **Output Log** and the **Preview Session Report**. An empty **Target** logs an error.
