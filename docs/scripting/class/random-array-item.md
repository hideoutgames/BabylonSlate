---
node: random.arrayItem
---

# Random Array Item

Returns a random item of the Array and its index.

## Inputs

| Pin | Type |
| --- | --- |
| Array | Array of Any |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Item | Any |  |
| Index | Int | The index of **Item**, or -1 when the Array is empty. |

## Notes

- An empty Array returns the type's default value, such as 0, an empty string, an Enum's first member or a new [Structure](../structures-and-enums.md#missing-values) value, at **Index** -1.
- **Item** and **Index** come from one draw, also when different nodes read them, such as one Print for each. A node that reads an output again, such as the same Print in the next loop iteration, gets a new draw.
- Draws from the global seed, which each Play session starts afresh; see [Random numbers](../random-numbers.md).
- [Seeded Random Array Item](seeded-random-array-item.md) draws from a Seed variable instead.
