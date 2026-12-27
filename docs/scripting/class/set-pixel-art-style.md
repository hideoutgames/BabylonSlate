---
node: scalability.setPixelArtStyle
---

# Set Pixel Art Style

Chooses what Pixel Art's game pixels stay with while the camera moves: the screen or the world.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| Exec | Exec |  |
| Style | Pixel Art Style | `screen` for one grid fixed to the screen, or `world` for pixels that move with what they show. Default `world`. |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Then | Exec |  |
| Result | ScalabilityResult | Outcome of the request. It stays pending until the renderer confirms the change. |

## Notes

- It shows only while the world draws as Pixel Art; it does not turn the mode on. For that, use [Set Pixel Art Enabled](set-pixel-art-enabled.md).
- Changing the style rebuilds the view, which keeps the last image on screen for a moment.
- Applies to the current session only and does not change project settings.
- See [Pixel style](../../graphics/pixel-art.md#pixel-style).
