---
node: assetRegistry.getSubFolders
---

# Get Sub Folders

Lists the full paths of the folders below a folder.

## Inputs

| Pin | Type |
| --- | --- |
| Folder | String |
| Recursive | Boolean |

## Outputs

| Pin | Type |
| --- | --- |
| Folders | Array of String |

## Notes

- **Recursive** includes folders at every depth, not only direct children.
- A running game knows only the folders of packaged assets, so an empty folder does not exist there. A folder typed on the node packages every asset below it, so its sub-folders match the editor's; a folder built while the game runs needs **Always Package Folders** ([what the game contains](../../publishing/index.md#what-the-game-contains)).
- **Folder** is a full storage path that starts with its root, such as `assets/Weapons` or `plugins/<plugin>/assets/Props`, and matches case exactly. **Compiler Results** warns when a folder typed on the node does not exist and suggests the right spelling.
