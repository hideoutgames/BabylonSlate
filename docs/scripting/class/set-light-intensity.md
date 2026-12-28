---
node: light.setIntensity
---

# Set Light Intensity

Sets how bright a light is.

## Inputs

| Pin | Type |
| --- | --- |
| In | Exec |
| Target | LightComponent Reference |
| Intensity | Float |

## Outputs

| Pin | Type |
| --- | --- |
| Out | Exec |

## Notes

- Replaces the Intensity value on the light component. A value that is not a finite number keeps the current one, and on a Rectangular Area Light a negative one sets 0.
- On an actor without a Light component the node does nothing, and Play warns once per node and actor, naming both, in the **Output Log** and the **Preview Session Report**.
