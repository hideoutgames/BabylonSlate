---
node: assetRegistry.folderHasAssets
---

# Folder Has Assets

Returns true when a folder holds at least one packaged asset.

## Inputs

| Pin | Type |
| --- | --- |
| Folder | String |
| Recursive | Boolean |

## Outputs

| Pin | Type |
| --- | --- |
| Has Assets | Boolean |

## Notes

- **Recursive** is on by default, so assets in subfolders count.
- In Play and in an exported game, only packaged assets count. A folder typed on the node is packaged automatically; a folder built while the game runs is not, so add it to **Always Package Folders** ([what the game contains](../../publishing/index.md#what-the-game-contains)).
