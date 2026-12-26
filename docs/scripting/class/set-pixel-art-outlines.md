---
node: scalability.setPixelArtOutlines
---

# Set Pixel Art Outlines

Turns Pixel Art's outlines on or off and sets their color and width in game pixels.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| Exec | Exec |  |
| Enabled | Bool |  |
| Color | Color |  |
| Width | Int | Game pixels, 1 to 4. |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Then | Exec |  |
| Result | ScalabilityResult | Outcome of the request. It stays pending until the renderer confirms the change. |

## Notes

- The outlines show only while the world draws as Pixel Art.
- Outline styles set on components and the outline for editor selection are not affected.
- Applies to the current session only and does not change project settings.
