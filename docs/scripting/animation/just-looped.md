---
node: anim.state.justLooped
---

# Just Looped

Returns true only in the update where a looping clip wraps back to the start.

## Outputs

| Pin | Type |
| --- | --- |
| Value | Bool |

## Notes

- A clip that plays backwards loops when it goes on from its start to its end.
- Available in transition rule graphs, where it reads the state the transition leaves, and in a state's graph, where it reads that state.
