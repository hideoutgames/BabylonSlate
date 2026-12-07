---
node: colorPalettes.getColor
---

# Get Palette Color

Returns the colour a Palette Color picks from a project palette, and whether that colour still exists.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| Palette Color | Palette Color | The palette colour to read. |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Color | Color | The colour as **Project Settings** defines it now; opaque white when **Is Valid** is false. |
| Is Valid | Boolean | False when no colour is picked or its palette or colour was deleted. |

## Notes

- Haptic adds this node for you when you connect a Palette Color to a Color input.
- Palettes are read only while the game runs, so the same Palette Color always gives the same colour during a session.
- See [Palette colors](../pin-types.md#palette-colors) and [Color Palettes](../../editor/color-palettes.md).
