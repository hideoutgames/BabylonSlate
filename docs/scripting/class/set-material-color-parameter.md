---
node: material.setColorParameter
---

# Set Material Color Parameter

Sets a named Color parameter on a Material Object.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| Exec | Exec |  |
| Target | MaterialObject Reference |  |
| Name | String | The parameter name, as authored in the Material. In a Class whose mesh components have Materials, pick it from their parameters of this type. |
| Value | Color | Red, green, blue and alpha. The Material converts red, green and blue from display color to linear. Default 1, 1, 1, 1. |

## Outputs

| Pin | Type |
| --- | --- |
| Then | Exec |

## Notes

- Only this Material Object changes; the Material asset and other meshes that use it keep their values.
- Nothing happens if the name is unknown or a channel is not a finite number.
- A Material Object becomes invalid when its mesh gets a different material, so get it again afterwards.
