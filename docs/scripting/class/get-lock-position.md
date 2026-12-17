---
node: physics.getLockPosition
---

# Get Lock Position

Returns which world axes an actor's Rigid Body cannot move along.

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

- Reads the **Lock Position** of the actor's first [Rigid Body](../../components/rigid-body.md) component; all false without one.
- Set them with [Set Lock Position](set-lock-position.md).
