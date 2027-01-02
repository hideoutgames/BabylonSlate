---
node: flow.break
---

# Break

Leaves the loop it is inside and continues from that loop's Completed output.

## Inputs

| Pin | Type |
| --- | --- |
| In | Exec |

## Notes

- Works inside [**For Loop**](for-loop.md), [**For Each**](for-each.md), [**For Each Map**](for-each-map.md), [**For Each Enum**](for-each-enum.md) and [**While Loop**](while-loop.md). The editor reports a Break placed anywhere else.
- Only the innermost loop is exited; a loop around it keeps running.
- The loop ends after the pass that is running. Under an output of a [**Sequence**](sequence.md) the outputs after the Break still run, as in Unreal, and **Completed** runs once every output of that pass is over, the ones that wait included. With **Print** A and **Break** on **Then 0** and **Print** B on **Then 1**, the loop prints A and B once.
- A function's **Output** node ends the function at once instead, and the loop with it.
