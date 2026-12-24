---
node: scalability.reset
---

# Reset Scalability to Defaults

Clears all temporary quality and rendering changes made during this session, so the game returns to the values it started with.

## Inputs

| Pin | Type |
| --- | --- |
| Exec | Exec |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Then | Exec |  |
| Result | ScalabilityResult | Outcome of the request. It stays pending until the renderer confirms the change. |

## Notes

- In the editor, Play starts with this device's **Engine Settings > Scalability**, so a reset returns to those values.
- Session overrides of project settings, such as [Set Anti-Aliasing Method](set-anti-aliasing-method.md), [Set Occlusion Culling](set-occlusion-culling.md) and [Set Shadow Appearance](set-shadow-appearance.md), return to the project's values.
- A packaged game and Preview Build start with the Scalability of the device that packaged it, except the groups the project sets in its [Packaged Scalability](../../publishing/index.md#packaged-scalability), so a reset returns to those values.
- Scene overrides, such as a Scene's Shadows overrides, apply again.
- Player preferences that your game saves itself are not affected.
