---
node: transform.getWorldRotation
---

# Get Actor World Rotation

Returns which way an actor faces in the world, through every parent it is attached to, as a rotator in degrees.

## Inputs

| Pin | Type |
| --- | --- |
| Target | Actor Reference |

## Outputs

| Pin | Type |
| --- | --- |
| Out | Rotator |

## Notes

- Leave **Target** unconnected to use the actor running the graph; the pin shows **Self**.
- For an attached actor, the rotation adds every parent's rotation. [Get Actor Rotation](get-actor-rotation.md) returns it relative to the parent instead. For an actor with no parent, the two are the same.
- Returns zero, and logs an error, when the reference is empty.
