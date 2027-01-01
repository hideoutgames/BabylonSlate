---
node: anim.state.exitTimeReached
---

# Exit Time Reached

Returns true in the update where the clip passes a given point in time.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| Exit Time | Float | Point in the clip to test, where 1 is the end. Defaults to 1. |

## Outputs

| Pin | Type |
| --- | --- |
| Value | Bool |

## Notes

- Exit Time is normalised: 0 is the start of the clip and 1 is the end. In a non-looping state it stays true once reached.
- For a clip that plays backwards, at a **Play Rate** below 0, 0 is the end it starts at and 1 the start it plays to. While the rate is 0, it counts the way the clip last played, so a climb that rests after going back down does not leave by its Exit Time.
- In a looping state it fires once per loop, on the update that crosses the point; a value above 1 fires once, after that many loops.
- Available in transition rule graphs, where it reads the state the transition leaves, and in a state's graph, where it reads that state.
