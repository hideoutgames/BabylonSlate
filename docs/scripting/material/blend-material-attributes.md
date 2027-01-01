---
node: attributes.blend
---

# Blend Material Attributes

Mixes two surfaces by a number: every value of A with the same value of B.

Use it for moss on rock, rust on metal, snow on a roof or a puddle on the ground.

## Inputs

| Pin | Type | Default | Description |
| --- | --- | --- | --- |
| A | Material Attributes |  | The surface at Alpha 0. Required. |
| B | Material Attributes |  | The surface at Alpha 1. Required. |
| Alpha | Float | 0.5 | How much of B shows, from 0 to 1. |

## Outputs

| Pin | Type |
| --- | --- |
| Material Attributes | Material Attributes |

## Settings

| Setting | Description |
| --- | --- |
| Pixel Blend | **Blend** mixes A and B. **Use A** and **Use B** take one side as it is. For everything but World Position Offset. |
| Vertex Blend | The same for **World Position Offset**, which runs for each vertex. |

## Notes

- Where only one side sets a value, the other side counts with what the material draws without one: 0.5 for Roughness, the normal that **Default Normals** chooses, and for Alpha Clip that side's **Opacity**. Where neither does, nothing is computed.
- Normals are scaled back to a length of 1 after they are mixed.
- When A or B has a World Position Offset, Alpha is worked out for each vertex too, and there some nodes do not work, such as [**DDX**](ddx.md). Set **Vertex Blend** to **Use A** or **Use B** then.
- It costs one [**Mix**](mix.md) for each value that A or B sets.
