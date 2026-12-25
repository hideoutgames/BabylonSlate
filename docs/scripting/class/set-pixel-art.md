---
node: scalability.setPixelArt
---

# Set Pixel Art

Changes whether the world draws as Pixel Art, the picture's height and its outlines.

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
- Turning Pixel Art on or off, or changing its height, rebuilds the view, which keeps the last image on screen for a moment.
- See [Pixel art](../../graphics/pixel-art.md).
