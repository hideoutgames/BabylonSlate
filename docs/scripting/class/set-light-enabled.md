---
node: light.setEnabled
---

# Set Light Enabled

Turns a light on or off.

## Inputs

| Pin | Type |
| --- | --- |
| In | Exec |
| Target | LightComponent Reference |
| Enabled | Boolean |

## Outputs

| Pin | Type |
| --- | --- |
| Out | Exec |

## Notes

- Only the enabled state changes; the light keeps its colour, intensity and other settings.
- On an actor without a Light component the node does nothing, and Play warns once per node and actor, naming both, in the **Output Log** and the **Preview Session Report**.
