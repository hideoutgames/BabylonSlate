---
node: assetRegistry.getAssetByPath
---

# Get Asset By Path

Looks up an asset by its full storage path and returns its details.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| Path | String | The full storage path, such as assets/Weapons/Rifle.class.hasset. Matching is case sensitive. |

## Outputs

| Pin | Type |
| --- | --- |
| Asset Data | AssetData |
| Found | Boolean |

## Notes

- **Found** is false when no packaged asset has that path. A **Path** typed on the node is packaged automatically; a path built while the game runs needs its folder in **Always Package Folders** ([what the game contains](../../publishing/index.md#what-the-game-contains)).
- Use **Break Asset Data** to read the name, folder, type and Class.
- **Path** is the full storage path, such as `assets/Weapons/Rifle.class.hasset`. **Compiler Results** warns when a path typed on the node names no asset and suggests the right spelling.
