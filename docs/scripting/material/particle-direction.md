---
node: input.particleDirection
---

# Particle Direction

Returns the direction the particle being drawn is moving in, in world space, scaled to a length of 1.

## Outputs

| Pin | Type |
| --- | --- |
| Direction | Vector3 |

## Notes

- Follows forces and [**Particle Graph**](../particle/index.md) nodes that change the particle's direction. With **Space** set to Local, the particle's own movement is turned with the actor; the movement of the actor itself does not count.
- (0, 0, 0) for a particle that stands still.
- Movement that only [**Update Position**](../particle/update-position.md) makes in a Particle Graph does not count: such a particle reads the direction it was born with, unless you set it with [**Update Direction**](../particle/update-direction.md).
- The same for every pixel of one particle.
- In the Material preview, which shows no particles, it is (0, 0, 0).
- Only in Particle materials, in the fragment stage.
