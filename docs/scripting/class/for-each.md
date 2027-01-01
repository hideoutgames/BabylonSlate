---
node: flow.forEach
---

# For Each

Runs Loop Body once for every element of an array.

## Inputs

| Pin | Type |
| --- | --- |
| In | Exec |
| Array | Array of Any |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Loop Body | Exec |  |
| Element | Any | The array element for the current pass. Its type matches the array. |
| Index | Int | Position of the element in the array, starting at 0. |
| Completed | Exec |  |

## Notes

- Elements are visited in order. An empty or missing array skips Loop Body and runs **Completed**.
- The loop visits the items the array held when it started: an array node in Loop Body that changes the variable, such as [Append Array Item](append-array-item.md) or [Remove Array Item](remove-array-item.md), does not change what is visited, and the variable keeps the change. See [Arrays and maps](../variables.md#loops-over-a-container-you-change).
- Connect [**Break**](break.md) inside Loop Body to leave the loop early, after the pass that is running. **Completed** then runs.
