---
node: scalability.setPixelArt
---

# Set Pixel Art

Changes whether the world draws as Pixel Art, its pixel style, the picture's height and its outlines.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| Exec | Exec |  |
| Settings | PixelArt | Every field of the structure is applied. |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Then | Exec |  |
| Result | ScalabilityResult | Outcome of the request. It stays pending until the renderer confirms the change. |

## Notes

- Project defaults are not changed. The change lasts for the current session.
- The structure's **Enabled** is off by default, so a structure that sets only the height turns Pixel Art off. To switch it without touching the rest, use [Set Pixel Art Enabled](set-pixel-art-enabled.md); for the pixel style alone, [Set Pixel Art Style](set-pixel-art-style.md), and for the outlines alone, [Set Pixel Art Outlines](set-pixel-art-outlines.md).
- Turning Pixel Art on or off, or changing its style or height, rebuilds the view, which keeps the last image on screen for a moment.
- See [Pixel art](../../graphics/pixel-art.md).
