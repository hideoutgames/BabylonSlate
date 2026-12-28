---
node: input.system.time
---

# Time

Returns the seconds since the emitter started.

## Outputs

| Pin | Type |
| --- | --- |
| Time | Float |

## Notes

- It includes any **Pre Warm** time.
- It stops when the emitter stops emitting, while its last particles live on.
- The value is shared by all particles, unlike [**Age**](age.md).
