---
node: input.time
---

# Time

Returns the elapsed time in seconds, for animating a material.

## Outputs

| Pin | Type |
| --- | --- |
| Time | Float |

## Notes

- Time follows the game: it stops while the game is paused, and [Set Time Dilation](../class/set-time-dilation.md) slows it down or speeds it up.
- In a [Scene Layer](../../scenes/scene-layers.md) it always runs at normal speed, so a menu stays alive over a game that a script paused.
