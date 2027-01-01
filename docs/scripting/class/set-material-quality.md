---
node: scalability.setMaterialQuality
---

# Set Material Quality

Sets which input every Quality Switch node in a Material takes.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| Exec | Exec |  |
| Settings | MaterialQuality | Every field of the structure is applied. |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Then | Exec |  |
| Result | ScalabilityResult | Outcome of the request. It stays pending until the renderer confirms the change. |

## Notes

- **Quality Switch** is Low, Medium, High or Ultra. See [**Quality Switch**](../material/quality-switch.md) for what the node does with it.
- Each material that holds a Quality Switch compiles again in the background and keeps drawing as it did until then. The others do not change.
- Scene Layers always take Ultra.
