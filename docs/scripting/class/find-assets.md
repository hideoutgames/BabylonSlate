---
node: assetRegistry.findAssets
---

# Find Assets

Lists the assets that match every part of a filter, sorted by path.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| Filter | AssetFilter | Build the filter with **Make Asset Filter**. |

## Outputs

| Pin | Type |
| --- | --- |
| Assets | Array of AssetData |

## Notes

- Each part you set must match: folders, types, Classes and a name fragment that ignores case. A part left empty does not limit the search.
- **Folders** are full storage paths, starting with `assets/`, as in [Get Assets By Path](get-assets-by-path.md). **Compiler Results** warns when a folder typed for the filter does not exist.
- In Play and in an exported game, only packaged assets are listed. When the filter comes from the pin itself, or from **Make Asset Filter** whose **Folders** come from a **Make Array** fed by **Make String** nodes with the folders typed on them, everything it matches is packaged automatically. With no folder that means the whole project, filtered by any types, Classes or name you set.
- Folders built while the game runs are not packaged: add them to **Project Settings &gt; Export &gt; Always Package Folders** ([what the game contains](../../publishing/index.md#what-the-game-contains)).
