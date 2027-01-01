---
asset: Enum
---

# Enum

A fixed list of named options, each with a value from 0 to 255, used by pins and variables.

## Create

In the **Content Browser**, choose **New Asset > Scripting > Enum**.

## Editor

Double-tap an Enum to open it.

- **Members**: one row per option, with its name and value. Tap a row to select it; double-tap its name (or press F2) to rename it. Values are whole numbers from 0 to 255; a decimal rounds to the nearest one and a value outside the range moves to the nearest end. Tap **Add Member** (**+**) to add one named NewMember (then NewMember_1, and so on), **Duplicate Member** (<kbd>Mod</kbd>+<kbd>D</kbd>) to add a copy of the selected one right after it with a free name and the next free value, and **Remove Member** (<kbd>Delete</kbd>) to delete the selected one. The arrows move a member up or down.
- **Inspector**: the selected member's settings.

## Settings

| Setting | Description |
| --- | --- |
| Name | The member's name. It cannot be empty or the same as another member's name (capitals count); a refused name is not applied, and the reason shows under it. Any other characters are allowed. |
| Value | The member's whole number, from 0 to 255. Older values outside this range load as 0 or 255. |

## Notes

- Choose **Enum** as a variable or pin type, then pick the Enum under **Enum Type**.
- For each Enum, **Add Node** lists nodes named after it. For an Enum called Weapon: **Make Weapon**, **Equal Weapon**, **Not Equal Weapon**, **Weapon to String**, **Switch on Weapon**, **Select Weapon**, **Weapon to Int**, **Int to Weapon**, **String to Weapon**, **Get Weapon Count** and **For Each Weapon**.
- When you remove a member, Switch and Select nodes lose that member's pin and its wires. If stored values use it, a **Delete** dialog asks first; the values are then set to the first member left, in every asset that uses the Enum, and Undo in the Enum's tab sets them back. See [Structures and Enums](../scripting/structures-and-enums.md#undo-a-delete).
- Renaming a member changes nothing else: values, nodes, wires and saved games name the member itself, not its name, so they keep meaning it. Your game sees the current name.
- **Duplicate** gives the copied Enum members of their own: values that use the original keep using the original. Copying a folder that holds an Enum and the assets using it points the copies at the copied Enum's members.
- The first member is the default: an Enum input, function input or variable you have not set uses it.

## Related

- [Structures and Enums](../scripting/structures-and-enums.md)
- [Make Enum](../scripting/class/make-enum.md)
- [Switch on Enum](../scripting/class/switch-on-enum.md)
- [Structure](structure.md)
