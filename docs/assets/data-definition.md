---
asset: DataDefinition
---

# Data Definition

The fields, defaults and validation rules for the entries of a Data Tree, such as a weapon's damage, price and icon.

## Create

In the **Content Browser**, choose **New Asset > Data > Data Definition**.

Or right-click a [Structure](structure.md) and choose **Create Data Definition** to start with the Structure's fields. See [Create from assets](../editor/content-browser.md#create-from-assets).

## Editor

Double-tap a Data Definition to open it.

- **Fields**: one row per field, with its name and type. Use **Add Field** to add one and select a row to edit it. **Duplicate**, beside **Add Field**, adds a copy of the selected field with the same type, default and rules, named like **Damage_1**, right after it. A row's buttons move it up or down or remove it. Removing a field that graphs, Data Trees or other assets use first shows a **Delete** dialog that lists them, as removing a [Structure](structure.md) field does.
- **Inspector**: the settings of the selected field. If it is closed, reopen it from the **Windows** menu.

## Settings

| Setting | Description |
| --- | --- |
| Name | The field's name. It cannot be empty or the same as another field's name (capitals count); a refused name is not applied, and the reason shows under it. Any other characters are allowed. |
| Type | The kind of value the field holds, such as **Bool**, **Int**, **Float**, **String**, **Tag**, **Vector3**, **Color**, **Class**, **Asset** or **Enum**. See [Pin Types](../scripting/pin-types.md). A field can also be another **Data Definition**, or a built-in range or curve: **Int Range**, **Float Range**, **Vector2 Range**, **Vector Range**, **Rotator Range**, **Float Curve**, **Vector Curve** or **Color Curve**. |
| Container | **Single**, **Array** or **Map**. A Map also asks for a **Key Type**. |
| Class Type, Enum Type, Data Definition Type, Asset Type | Narrows a class, enum, record or asset field. **Data Definition Type** also lists the built-in ranges and curves. **Asset Type** defaults to **Any Asset**. |
| Loading | For Asset and Class fields. **Hard (Load With Owner)**, the default, or **Soft (Load on Demand)**. See [Soft and Hard assets](../scripting/variables.md#soft-and-hard-assets). |
| Default Value | The value new entries start with. |
| Category | A free-text category for the field. |
| Description | A free-text note about the field. |
| Required | An empty value is reported as a validation issue. |
| Limit Minimum, Minimum | For single Int and Float fields. Turn on **Limit Minimum**, then set the lowest allowed value. |
| Limit Maximum, Maximum | The same for the highest allowed value. |

## Notes

- New entries start from the Definition's defaults, then keep their own values. Renaming a field keeps every entry's value. Duplicating a Data Definition in the **Content Browser** gives the copy its own fields, so entries of the copy and of the original never mix; copying a folder points its Data Trees at the copies inside it, values included. When the Definition changes in another way, an entry that uses it shows **Definition Changed** with **Review Changes**. A removed field's values stay in Data Trees as [Retained Values](data-tree.md#notes); graph nodes wired to it are reported in **Compiler Results**.
- A Data Definition also works as a variable type, so scripts can build and break records with **Make** and **Break** nodes.
- Right-click a Data Definition and choose **Create Data Tree** for a Data Tree that uses it, or **Create Linked Save Game** for a [Save Game](save-game.md#fields-from-a-data-definition) whose fields come from it. Field changes here reach the Save Game.

## Related

- [Data Definitions and Data Trees](../scripting/data.md)
- [Save Game](save-game.md): can take its fields from a Data Definition
- [Data Tree](data-tree.md)
- [Structure](structure.md)
- [Read Data Entry](../scripting/class/read-data-entry.md)
