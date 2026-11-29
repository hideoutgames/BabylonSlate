---
node: scalability.reset
---

# Reset Scalability To Defaults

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

- In the editor, Play and Preview Build start with this device's **Engine Settings > Scalability**, so a reset returns to those values.
- A packaged game starts with the Scalability of the device that packaged it, so a reset returns to those values.
- Scene overrides, such as a Scene's Shadows overrides, apply again.
- Player preferences that your game saves itself are not affected.
