---
node: colorPalettes.getColorByName
---

# Get Palette Color By Name

Returns a project palette colour by its palette's name and its own name.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| Palette Name | String | The palette's name in **Project Settings**. |
| Color Name | String | The colour's name in that palette. |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Color | Color | The colour; opaque white when **Is Valid** is false. |
| Is Valid | Boolean | False when there is no palette or colour with these names. |

## Notes

- Names are compared without case: `Brand` finds a palette named **brand**.
- Renaming a palette or colour breaks lookups by the old name. A Palette Color variable keeps working after a rename.
- See [Palette colors](../pin-types.md#palette-colors) and [Color Palettes](../../editor/color-palettes.md).
