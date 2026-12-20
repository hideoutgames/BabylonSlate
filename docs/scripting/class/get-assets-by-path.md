---
node: assetRegistry.getAssetsByPath
---

# Get Assets by Path

Lists the assets in a folder, sorted by path.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| Folder | String | A storage folder such as assets/Weapons. Matching is case sensitive, and leading and trailing slashes are ignored. |
| Recursive | Boolean |  |

## Outputs

| Pin | Type |
| --- | --- |
| Assets | Array of AssetData |

## Notes

- **Recursive** includes assets in subfolders.
- An empty **Folder** with **Recursive** on lists every asset.
- **Folder** is the full storage path, starting with `assets/`: `Weapons` alone finds nothing. **Compiler Results** warns when a folder typed on the node does not exist and suggests the right spelling, and Play warns once when a folder built while the game runs does not exist or holds no assets.
- In Play and in an exported game, only packaged assets are listed. A folder typed on the node is packaged automatically; a folder built while the game runs is not, so add it to **Always Package Folders** ([what the game contains](../../publishing/index.md#what-the-game-contains)).
