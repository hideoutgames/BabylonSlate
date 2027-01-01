---
node: flow.forEachMap
---

# For Each Map

Runs Loop Body once for every key and value pair in a map.

## Inputs

| Pin | Type |
| --- | --- |
| In | Exec |
| Map | Map of Any to Any |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Loop Body | Exec |  |
| Key | Any | The key for the current pass. Its type matches the map. |
| Value | Any | The value stored under that key. |
| Index | Int | Position of the pair, starting at 0. |
| Completed | Exec |  |

## Notes

- Pairs are visited in the order they were added. An empty or missing map skips Loop Body and runs **Completed**.
- The loop visits the pairs the map held when it started: [Set Map Value](set-map-value.md) or [Remove Map Key](remove-map-key.md) on the variable in Loop Body does not change what is visited, and the variable keeps the change. See [Arrays and maps](../variables.md#loops-over-a-container-you-change).
- Connect [**Break**](break.md) inside Loop Body to leave the loop early, after the pass that is running. **Completed** then runs.
