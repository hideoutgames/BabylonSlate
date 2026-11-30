---
node: scalability.setGeometryQuality
---

# Set Geometry Quality

Turns automatic Model level of detail on or off, scales when simpler levels take over, and caps what Mirrors draw live.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| Exec | Exec |  |
| Settings | GeometryQuality | Every field of the structure is applied. |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Then | Exec |  |
| Result | ScalabilityResult | Outcome of the request. It stays pending until the renderer confirms the change. |

## Notes

- The distance scale runs from 0.25 to 4. A higher value keeps detailed levels visible for longer.
- Applies without reloading models.
- Occlusion culling is the project's: set it for the session with [Set Occlusion Culling](set-occlusion-culling.md).
