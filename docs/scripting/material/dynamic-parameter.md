---
node: input.dynamicParameter
---

# Dynamic Parameter

Returns four numbers the particle emitter gives each particle, for the material to use as you like.

## Inputs

| Pin | Type | Default | Description |
| --- | --- | --- | --- |
| Default Value | Vector4 | (1, 1, 1, 1) | What the four numbers are where the emitter sets none. |

## Outputs

| Pin | Type |
| --- | --- |
| Param 1 | Float |
| Param 2 | Float |
| Param 3 | Float |
| Param 4 | Float |

## Use it

1. Connect **Param 1** to what particles should differ in, for example how far they have dissolved or how bright they glow.
2. In a [Particle Emitter](../../graphics/particles.md), turn on **Dynamic Parameters** and set **Param 1** to a Constant, a Random Range or a Curve over the particle's life. In a Particle Graph, add [**Update Dynamic Parameters**](../particle/update-dynamic-parameters.md) instead.

One material can then serve several emitters, each with its own numbers.

## Notes

- All Dynamic Parameter nodes of a material read the same four numbers.
- The numbers stay the same across one particle, and change from particle to particle and over its life.
- In the Material preview, which shows no particles, each is its **Default Value**.
- Only in Particle materials, in the fragment stage.
