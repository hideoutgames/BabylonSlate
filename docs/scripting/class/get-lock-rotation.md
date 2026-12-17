---
node: physics.getLockRotation
---

# Get Lock Rotation

Returns which world axes an actor's Rigid Body cannot turn about.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| Target | Actor Reference | Left unconnected the pin shows **Self** and uses the actor running the graph. |

## Outputs

| Pin | Type |
| --- | --- |
| X | Boolean |
| Y | Boolean |
| Z | Boolean |

## Notes

- Reads the **Lock Rotation** of the actor's first [Rigid Body](../../components/rigid-body.md) component; all false without one.
- Set them with [Set Lock Rotation](set-lock-rotation.md).
