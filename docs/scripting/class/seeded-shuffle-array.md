---
node: random.seededShuffleArray
---

# Seeded Shuffle Array

Puts the items of the array variable connected to **Target Array** in a random order drawn from **Seed**.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| Exec | Exec |  |
| Target Array | Array of Wildcard | The array variable to change. |
| Seed | Seed | The Seed variable to draw from. |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Then | Exec |  |

## Notes

- Changes the variable itself, so every later read of it sees the change. Another variable that was set from it keeps its own copy; see [Arrays and maps](../variables.md#arrays-and-maps).
- **Target Array** is a [reference pin](../pin-types.md#reference-pins): connect the Get node of an Array variable (of this Class, a parent Class or, through its **Target**, another object), a local variable or a [Pass-By-Reference](../functions.md#pass-by-reference) input. A value from any other node, such as [Make Array](make-array.md), [Slice Array](slice-array.md) or a Structure's field, is an error: there is no variable to change.
- Draws from **Seed** instead of the global seed, so the same Seed and Step give the same order on every device. [Shuffle Array](shuffle-array.md) draws from the global seed.
- **Seed** is a [reference pin](../pin-types.md#reference-pins) too: connect a Seed variable, not a value.
- Takes one step for each item after the first. Each step adds 1 to the Seed variable's **Step**.
