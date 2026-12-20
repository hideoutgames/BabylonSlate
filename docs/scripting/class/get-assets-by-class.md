---
node: assetRegistry.getAssetsByClass
---

# Get Assets By Class

Lists the Class assets of a chosen Class, and optionally of Classes that inherit from it.

## Inputs

| Pin | Type |
| --- | --- |
| Class | Object Class |
| Include Subclasses | Boolean |
| Folder | String |
| Recursive | Boolean |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Assets | Array of AssetData |  |
| Classes | Array of Object Class | The Class values of the listed assets, in the same order, typed as the selected Class. |

## Notes

- Nothing is loaded; the lookup uses the catalog only.
- With **Include Subclasses** on, Classes that inherit from **Class** are listed too.
- In Play and in an exported game, only packaged assets are listed. A folder typed on the node is packaged automatically; a folder built while the game runs is not, so add it to **Always Package Folders** ([what the game contains](../../publishing/index.md#what-the-game-contains)).
- **Classes** holds the same Classes as Class values, so a Class that inherits from Actor can feed [**Spawn Actor**](spawn-actor.md).
- **Folder** is a full storage path that starts with its root, such as `assets/Weapons` or `plugins/<plugin>/assets/Props`, and matches case exactly. **Compiler Results** warns when a folder typed on the node does not exist and suggests the right spelling.
- When **Class** is connected and the Class it reads is None as the node runs, **Assets** and **Classes** are empty and the node reports it as an [empty reference](../pin-types.md#empty-references).
