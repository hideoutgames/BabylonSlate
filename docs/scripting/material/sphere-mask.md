---
node: math.sphereMask
---

# Sphere Mask

Returns a mask that is 1 at a centre point and fades to 0 at a distance from it.

## Inputs

| Pin | Type | Default | Description |
| --- | --- | --- | --- |
| A | Any | 0 | The point to test. |
| B | Any | 0 | The centre of the mask. |
| Radius | Float | 0.5 | How far from B the mask reaches 0. |
| Hardness | Float | 0.5 | How sharp the edge is, from 0 to 1. At 0 the mask fades all the way from B to Radius; at 1 the edge is hard. |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Mask | Float | 1 at B, 0 at Radius and beyond. |

## Notes

- The mask measures the distance from A to B and divides it by Radius. It is 1 minus that share, divided by 1 minus Hardness, and limited to the range 0 to 1. So with Hardness 0.5 the mask stays 1 for the inner half of the radius and fades over the outer half.
- A and B can be a Float, Vector2, Vector3 or Color. Both take the widest type wired into either, so the mask is a circle for Vector2 points and a sphere for Vector3 points.
- For a soft circle on a mesh, wire [**UV**](uv.md) into A and set B to (0.5, 0.5). A Radius of 0.5 then reaches the middle of each edge.
- Wire [**World Position**](world-position.md) into A and a [**Vector3 Parameter**](vector3-parameter.md) into B to light up or reveal the area around a point in the world.
- Radius 0 gives a mask of 0 everywhere except exactly at B.
