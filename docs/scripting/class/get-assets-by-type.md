---
node: assetRegistry.getAssetsByType
---

# Get Assets By Type

Lists the assets of one type, sorted by path.

## Inputs

| Pin | Type |
| --- | --- |
| Type | AssetType |
| Folder | String |
| Recursive | Boolean |

## Outputs

| Pin | Type |
| --- | --- |
| Assets | Array of AssetData |

## Notes

- **Folder** limits the search; empty searches every folder.
- **Recursive** is on by default, so subfolders are included.
- In Play and in an exported game, only packaged assets are listed. A folder typed on the node is packaged automatically; a folder built while the game runs is not, so add it to **Always Package Folders** ([what the game contains](../../publishing/index.md#what-the-game-contains)).
- **Folder** is a full storage path that starts with its root, such as `assets/Weapons` or `plugins/<plugin>/assets/Props`, and matches case exactly. **Compiler Results** warns when a folder typed on the node does not exist and suggests the right spelling.
