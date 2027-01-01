---
node: anim.state.remainingRatio
---

# Get Remaining Ratio

Returns the fraction of the current clip still to play, from 1 down to 0.

## Outputs

| Pin | Type |
| --- | --- |
| Value | Float |

## Notes

- It equals 1 minus [**Get Normalized Time**](get-normalized-time.md), and that value itself for a clip that plays backwards. At a **Play Rate** of 0 it counts the way the clip last played.
- Available in transition rule graphs, where it reads the state the transition leaves, and in a state's graph, where it reads that state.
