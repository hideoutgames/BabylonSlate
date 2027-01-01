---
node: input.particlePosition
---

# Particle Position

Returns where the middle of the particle being drawn is in world space, in world units (centimetres).

## Outputs

| Pin | Type |
| --- | --- |
| Position | Vector3 |

## Notes

- The same for every pixel of one particle, so a value made from it changes from particle to particle and not across one.
- In world space also where the system's **Space** is Local.
- In the Material preview, which shows no particles, it is (0, 0, 0).
- Only in Particle materials, in the fragment stage.
