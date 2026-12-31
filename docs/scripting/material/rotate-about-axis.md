---
node: vector.rotateAboutAxis
---

# Rotate About Axis

Returns how far a position moves when it turns about an axis.

## Inputs

| Pin | Type | Default | Description |
| --- | --- | --- | --- |
| Rotation Axis | Vector3 | (0, 1, 0) | The direction of the axis. Its length does not matter. |
| Angle (Degrees) | Float | 0 | How far to turn. |
| Pivot Point | Vector3 | (0, 0, 0) | A point on the axis. |
| Position | Vector3 | (0, 0, 0) | The position to turn. |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Offset | Vector3 | From Position to where it lands. |

## Notes

- Wire **Offset** into **World Position Offset** of [**Material Output**](material-output.md) to turn the mesh in place: wire [**World Position**](world-position.md) into Position and [**Object Position**](object-position.md) into Pivot Point.
- For the turned position itself, [**Add**](add.md) Position to the offset.
- For one turn a second, [**Multiply**](multiply.md) [**Time**](time.md) by 360 and wire it into Angle (Degrees).
- The surface's normals do not turn with it.
