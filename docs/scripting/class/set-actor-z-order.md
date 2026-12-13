---
node: scene-layer.setActorZOrder
---

# Set Actor Z-Order

Sets an actor's draw order in a 2D view: higher draws in front.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| In | Exec |  |
| Actor | Actor Reference | Left unconnected the pin shows **Self** and uses the actor running the graph. |
| Z-Order | Integer | Any whole number: negative, large or with gaps. |

## Outputs

| Pin | Type |
| --- | --- |
| Out | Exec |

## Notes

- Works on any actor on a Scene Layer, including one placed in a slot (a slot places only X and Y) and a nested Scene Layer Actor, from a Scene Layer Actor Class or a Scene Layer Script. The change draws from the next frame, and taps go to the element now in front. See [Z-Order](../../scenes/scene-layers.md#z-order).
- Elements at the same Z-Order keep the [tie order](../../scenes/scene-layers.md#z-order).
- Outside a Scene Layer the node stores the value the same way, as the negated Z of the actor's position, which is what orders a 2D Scene's sprites; in a 3D Scene it moves the actor along Z. Every 2D view draws the actor at its new Z-Order from the next frame, however large or negative; see [Draw order](../../2d/index.md#draw-order) for the range where neighbouring orders stay apart.
- If **Actor** is empty when the node runs, nothing happens and an error is logged.
