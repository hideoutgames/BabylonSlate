---
asset: DataTree
---

# Data Tree

A hierarchy of named, typed entries. Branches can use different Data Definitions, and scripts read entries by path.

## Create

1. In the **Content Browser**, choose **New Asset > Data > Data Tree**.
2. Enter a **Name**.
3. Optionally pick a **Default Definition**: the [Data Definition](data-definition.md) that entries use unless they set their own.

Or right-click a Data Definition and choose **Create Data Tree** for a Data Tree that uses it as its **Default Definition**. See [Create from assets](../editor/content-browser.md#create-from-assets).

## Editor

Double-tap a Data Tree to open it.

- **Tree**: the hierarchy. **Default Definition** sets the tree's Definition. **Search Tree** filters it; **Add Root** and **Add Child** add entries. Double-tap an entry to show its children in **Entries**, or tap **Tree Root**, above the entries, to show the top level there. Each entry has a menu with **Add Child**, **Rename**, **Move to**, **Move Up**, **Move Down**, **Duplicate Subtree** and **Remove Subtree**. <kbd>Mod</kbd>+<kbd>D</kbd> duplicates the selected entry's subtree while the tree has focus; <kbd>Delete</kbd> asks to remove it, there and in the **Entries** table while no cell of it has the focus.
- **Entries**: the entries of one branch as a table. Pick the branch with **Browse Branch** at the top, or go up a level with **Parent**. **New Entry** adds an entry to the branch, **Search Entries** filters them by their path and by the values their cells show (an Array's items, a Map's entries and a Structure's fields included; a number is found as typed or as shown), **Filter Definition** shows only entries of one Definition, and cells edit values in place. Tap a column's title to sort by what its cells show, such as the names of Enum values and assets, and again to reverse it. While you are in a cell the rows stay where they are; the table sorts and filters by the new values when you leave the cells. Paste rows copied from a spreadsheet into a cell to fill it and the cells to its right and below, one tab-separated column per field; Enum values go by name, **True** or **False** by word, and nothing changes when a value does not fit its field or the rows reach past the listed entries or columns. The **Entry** menu holds the selected entry's actions, as its menu in **Tree** does. The **View** menu holds **Include Descendants**, **Filter**, **Columns**, **Clear Sort** and **Copy Entry Values**. **Columns** is available when the listed entries share a Definition with fields.
- **Values**: the selected entry's Definition and field values.
- **Validation**: problems in the hierarchy or the values.

## Settings

| Setting | Description |
| --- | --- |
| Default Definition | The Data Definition for the whole tree. An entry uses the nearest Definition set on itself, its parents or the tree. |
| Definition | In **Values**, the entry's Definition, which its children use too. It is slightly greyed while the entry follows the one above it (hold the pointer over the label to see where it comes from). Pick another to give the entry its own; **Reset** makes it follow again. An entry set to None is untyped and shows no value fields; its children are not affected and keep the Definition from further up. An entry without stored values starts from a picked Definition's defaults at once. |
| Values | One editor per field of the entry's Definition. |

## Notes

- Scripts find entries by their name path from the root, such as `Weapons/Swords/Iron Sword`. Paths are case-sensitive. Renaming or moving an entry changes its path. A [Data Tree Entry](../scripting/data.md#an-entry-in-a-variable) value picked in the editor follows its entry to the new path; a path typed on a node does not.
- New entries start from the Definition's defaults, then keep their own values.
- Each value belongs to its field itself, not to the field's name, so renaming a field in the Definition keeps every entry's value with nothing to apply.
- When a Definition changes in another way, an entry shows **Definition Changed**. Choose **Review Changes** to open **Update Entry Fields**, which lists what changed, then **Apply Changes**.
- Values of fields that are no longer in an entry's Definition are kept for recovery, and **Values** shows **Retained Values**. **Discard Retained Values** removes them and applies the Definition's other field changes. Undo restores them.

## Related

- [Data Definitions and Data Trees](../scripting/data.md)
- [Data Definition](data-definition.md)
- [Read Data Entry](../scripting/class/read-data-entry.md)
- [Read Unknown Data Entry](../scripting/class/read-unknown-data-entry.md)
- [Read Unknown Data Entry (Async)](../scripting/class/read-unknown-data-entry-async.md)
