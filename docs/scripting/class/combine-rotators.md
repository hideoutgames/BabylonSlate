---
node: rotator.combine
---

# Combine Rotators

Combines two rotators into a single rotation.

## Inputs

| Pin | Type |
| --- | --- |
| A | Rotator |
| B | Rotator |

## Outputs

| Pin | Type |
| --- | --- |
| Out | Rotator |

## Notes

- Order matters: the result is **A**, then **B** turned about A's own axes, as [Add Actor Local Rotation](add-actor-local-rotation.md) turns an actor whose rotation is **A**. To turn **A** by **B** about the world's axes instead, as [Add Actor World Rotation](add-actor-world-rotation.md) does, connect them the other way round: **B** into **A** and **A** into **B**.
- The rotations are combined as full 3D rotations, not by adding the angles axis by axis.
