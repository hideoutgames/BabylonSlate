---
node: anim.state.justFinished
---

# Just Finished

Returns true only in the update where a non-looping clip reaches its end.

## Outputs

| Pin | Type |
| --- | --- |
| Value | Bool |

## Notes

- Always false for a looping state.
- A clip that plays backwards finishes at its start.
- Available in transition rule graphs, where it reads the state the transition leaves, and in a state's graph, where it reads that state.
