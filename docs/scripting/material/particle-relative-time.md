---
node: input.particleRelativeTime
---

# Particle Relative Time

Returns how much of its life the particle being drawn has behind it, from 0 at its birth to 1 at its death.

## Outputs

| Pin | Type |
| --- | --- |
| Time | Float |

## Use it

To let particles dissolve as they age, compare **Time** with a noise texture: connect both to [**Step**](step.md), the texture to **Value** and Time to **Edge**, and multiply the **Alpha** of [**Particle Output**](particle-output.md) by the result.

## Notes

- Time = age ÷ lifetime. A particle with a longer lifetime gets to the same number later.
- The same for every pixel of one particle.
- In the Material preview, which shows no particles, it is 0.
- Only in Particle materials, in the fragment stage.
