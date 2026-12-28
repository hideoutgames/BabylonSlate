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
