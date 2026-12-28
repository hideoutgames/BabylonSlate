---
node: anim.state.elapsedSeconds
---

# Get Elapsed Seconds

Returns how many seconds the current state has played its clip for.

## Outputs

| Pin | Type |
| --- | --- |
| Value | Float |

## Notes

- It counts in the time of [Get Duration Seconds](get-duration-seconds.md) and [Get Remaining Seconds](get-remaining-seconds.md), playback speed included: Elapsed and Remaining add up to Duration.
- For a looping state it restarts from 0 each time the clip wraps.
- Available in transition rule graphs, where it reads the state the transition leaves, and in a state's graph, where it reads that state.
