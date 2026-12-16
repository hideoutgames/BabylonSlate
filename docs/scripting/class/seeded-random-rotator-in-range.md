---
node: random.seededRotatorInRange
---

# Seeded Random Rotator In Range

Returns a random rotator between **Min** and **Max**, with each axis drawn on its own.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| Seed | Seed | A Seed variable. Its Step moves on by the values drawn. |
| Min | Rotator | The lower end of the range. |
| Max | Rotator | The upper end of the range. |

## Outputs

| Pin | Type |
| --- | --- |
| Value | Rotator |

## Notes

- Draws from **Seed** instead of the global seed, so the same Seed and Step give the same result on every device. [Random Rotator In Range](random-rotator-in-range.md) draws from the global seed.
- **Seed** is a [reference pin](../pin-types.md#reference-pins): connect a Seed variable, not a value.
- Takes three steps, Pitch, Yaw then Roll. Each step adds 1 to the Seed variable's **Step**.
- To use a Range value, break it and connect its **Min** and **Max**; see [Curves and ranges](../curves-and-ranges.md).
