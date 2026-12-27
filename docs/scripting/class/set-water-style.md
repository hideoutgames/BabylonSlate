---
node: scalability.setWaterStyle
---

# Set Water Style

Changes the look of all water for the current session.

## Inputs

| Pin | Type | Default | Description |
| --- | --- | --- | --- |
| Exec | Exec |  |  |
| Style | WaterStyle | Bright Day | The [Water Style](../../graphics/water.md#water-style) to draw. |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Then | Exec |  |
| Result | ScalabilityResult | Outcome of the request. It stays pending until the water draws the new style. |

## Notes

- The session's style wins over the Scene's, which wins over the project's. [Reset Scalability to Defaults](reset-scalability-to-defaults.md) returns to them.
- The water keeps its last look until the new one is ready, so it never disappears. The first use of a style can take a moment longer.
- With **Waves From Style** on, the waves change too, over about two seconds. Floating objects follow them.
- A value changed on a Water asset wins over the style's, and a **Custom Material** keeps its own shading.
