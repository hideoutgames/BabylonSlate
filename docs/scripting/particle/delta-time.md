---
node: input.system.deltaTime
---

# Delta Time

Returns the seconds simulated in the current frame.

## Outputs

| Pin | Type |
| --- | --- |
| Delta Time | Float |

## Notes

- It is 0 in the frame a particle is born in. If a division by it gives an invalid value there, the particle is drawn as **Create Particle** and its Shape made it, and updates from the next frame on.
- Multiply a per-second rate by Delta Time to get the change for one frame.
