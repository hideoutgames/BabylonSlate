---
node: scalability.setPixelArtEnabled
---

# Set Pixel Art Enabled

Turns drawing the world as Pixel Art on or off for the current session.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| Exec | Exec |  |
| Enabled | Bool | Whether the world draws as few, large, hard pixels. Defaults to on. |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Then | Exec |  |
| Result | ScalabilityResult | Outcome of the request. It stays pending until the renderer confirms the change. |

## Notes

- The picture's height and its outlines stay as the project or the scene sets them.
- The view rebuilds, which keeps the last image on screen for a moment.
- See [Pixel art](../../graphics/pixel-art.md).
