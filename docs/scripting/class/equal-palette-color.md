---
node: colorPalettes.equals
---

# Equal Palette Color

Returns true when two Palette Colors pick the same colour of the same palette.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| A | Palette Color | The first palette colour. |
| B | Palette Color | The second palette colour. |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Out | Boolean | True when both pick the same colour. |

## Notes

- Two colours that happen to have the same value in different palettes, or under different names, are not equal.
- Two unset Palette Colors are equal.
