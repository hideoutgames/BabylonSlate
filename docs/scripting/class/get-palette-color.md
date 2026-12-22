---
node: colorPalettes.getColor
---

# Get Palette Color

Returns the color a Palette Color picks from a project palette, and whether that color still exists.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| Palette Color | Palette Color | The palette color to read. |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Color | Color | The color as **Project Settings** defines it now; opaque white when **Is Valid** is false. |
| Is Valid | Bool | False when no color is picked or its palette or color was deleted. |

## Notes

- Haptic adds this node for you when you connect a Palette Color to a Color input.
- Palettes are read only while the game runs, so the same Palette Color always gives the same color during a session.
- See [Palette colors](../pin-types.md#palette-colors) and [Color Palettes](../../editor/color-palettes.md).
