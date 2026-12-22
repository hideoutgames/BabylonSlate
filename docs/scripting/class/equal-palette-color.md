---
node: colorPalettes.equals
---

# Equal Palette Color

Returns true when two Palette Colors pick the same color of the same palette.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| A | Palette Color | The first palette color. |
| B | Palette Color | The second palette color. |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Out | Bool | True when both pick the same color. |

## Notes

- Two colors that happen to have the same value in different palettes, or under different names, are not equal.
- Two unset Palette Colors are equal.
