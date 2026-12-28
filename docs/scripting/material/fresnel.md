---
node: shading.fresnel
---

# Fresnel

Returns how much a surface reflects at this angle: low where it faces the camera, rising to 1 at its edges. Matches Unreal's Fresnel node.

## Inputs

| Pin | Type | Default | Description |
| --- | --- | --- | --- |
| Exponent | Float | 5 | Shapes the falloff. Higher values keep the effect to a thinner band at the edges; 1 gives a broad, even ramp. |
| Base Reflect Fraction | Float | 0.04 | The value where the surface faces the camera straight on. 0 leaves the middle black; 1 gives 1 everywhere. |
| Normal | Vector3 |  | The world-space normal to measure the angle against; the surface's own normal when unconnected. Connect a [**Normal Map**](normal-map.md) output to make the rim follow the map's detail. |

## Outputs

| Pin | Type |
| --- | --- |
| Out | Float |

## Notes

- The result is Base Reflect Fraction plus the rest of the way to 1, scaled by the edge amount raised to Exponent. The edge amount is 0 where the normal points at the camera and 1 where it is side-on.
- Back faces of a two-sided Material are shaded the same as their front.
- The angle is measured at each pixel, but against the mesh's normal. A sphere's normal turns smoothly, so its rim is a smooth ring. A flat face has one normal, so a box face takes one even tone (brighter the more it is turned away), and a plane facing the camera changes only gently toward its corners. That is the expected result, the same as in Unreal; for detail across a flat face, connect a [**Normal Map**](normal-map.md) to **Normal**.
- With an orthographic camera, such as the 2D viewport's or a 2D camera's, every pixel looks along the same direction, so a flat face takes one even tone, as in Unreal.
- For a rim glow, multiply the result by a color with [**Multiply**](multiply.md) and connect it to **Emissive** on the [**Material Output**](material-output.md).
- Subtract the result from 1 with [**Subtract**](subtract.md) for a value that is brightest where the surface faces the camera.
- Only in Surface, Landscape, Decal and Portal materials.
- In a Portal material, the angle is between the front of the opening and whoever looks at it: through another [Portal](../../components/portal.md) that is the camera carried through it, and in a [Mirror](../../components/mirror.md) the reflected one, not the main camera's place. An opening is flat, so it changes with where you stand more than across the opening.
