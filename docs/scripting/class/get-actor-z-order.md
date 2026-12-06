---
node: scene-layer.getActorZOrder
---

# Get Actor Z-Order

Returns an actor's draw order in a 2D view: higher draws in front.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| Actor | Actor Reference | Left unconnected the pin shows **Self** and uses the actor running the graph. |

## Outputs

| Pin | Type |
| --- | --- |
| Z-Order | Integer |

## Notes

- The value the **Inspector** shows as **Z-Order**, for an actor on a Scene Layer (placed in a slot or not, or a nested Scene Layer Actor) or in a 2D Scene. See [Z-Order](../../scenes/scene-layers.md#z-order).
- A child actor's Z-Order counts from its parent's: this is the actor's own.
- Returns 0 for an actor that has no position of its own (one carrying only 2D Anchors). An **Actor** wired to an empty reference logs an error.
