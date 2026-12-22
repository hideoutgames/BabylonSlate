---
node: colorPalettes.make
---

# Make Palette Color

Returns the Palette Color that names a palette and one of its colors.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| Palette Name | String | The palette's name in **Project Settings**. |
| Color Name | String | The color's name in that palette. |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Palette Color | Palette Color | The palette color; unset (no color picked) when there is no palette or color with these names. |

## Notes

- Names are compared without case.
- Use it to choose a palette color from data or text, then store or compare it like any other Palette Color.
- See [Palette colors](../pin-types.md#palette-colors) and [Color Palettes](../../editor/color-palettes.md).
