---
node: transform.getLocation
---

# Get Actor Location

Returns an actor's location as a vector.

## Inputs

| Pin | Type |
| --- | --- |
| Target | Actor Reference |

## Outputs

| Pin | Type |
| --- | --- |
| Out | Vector3 |

## Notes

- Leave **Target** unconnected to use the actor running the graph; the pin shows **Self**.
- For an attached actor, the location is relative to its parent.
- For a moving physics body or Movement character, this is where it is drawn this frame, between its last two physics steps. Traces find the body where the last step left it, up to one physics step away. See [Physics steps and frames](../../physics/index.md#physics-steps-and-frames).
- Returns zero, and logs an error, when the reference is empty.
