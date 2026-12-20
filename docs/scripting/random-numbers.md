# Random numbers

The **Random** nodes return random values: numbers, true or false, directions, and items of an Array. Every value comes from a seed, so the same seed always gives the same values, on every device.

## The global seed

The everyday Random nodes, such as [Random Float](class/random-float.md), [Random Int in Range](class/random-int-in-range.md) and [Random Array Item](class/random-array-item.md), draw from one global seed.

- Each Play session, and each run of an exported game, starts the global seed afresh, so these nodes return different values every time.
- [Set Global Randomization Seed](class/set-global-randomization-seed.md) makes them repeatable: after it runs, they return the same values for the same **Seed**.
- [Get Global Randomization Seed](class/get-global-randomization-seed.md) returns the global seed, with how many values have been drawn from it so far as its **Step**.
- [Code](code.md) draws from the same global seed: `Engine.Random.randomIntInRange`, `Engine.Random.shuffleArray` and the other `Engine.Random` functions return what their nodes return, so a graph and a Code class given the same seed and making the same draws in the same order get the same values.
- The same seed gives the same sequence, but **Event Tick** runs once per frame, so a node called every tick draws more values per second on a faster display. A game that must repeat exactly draws on events, such as a level start or a button press, rather than every tick.

## Seeds

A **Seed** is a built-in Structure with two fields:

| Field | Type | Holds |
| --- | --- | --- |
| Seed | String | The text that picks the sequence. Any text works, such as `Level 3` or `12345`. |
| Step | Int | How many values have been drawn from the sequence so far. |

Build one with **Make Seed** and read it with **Break Seed** or [Get Step Count](class/get-step-count.md). A new Seed variable starts with empty text at Step 0.

## Seeded Random nodes

Every Random node has a **Seeded** version, such as [Seeded Random Float](class/seeded-random-float.md), that draws from a Seed of its own instead of the global one.

- Its **Seed** input is a [reference pin](pin-types.md#reference-pins): connect a Seed variable. The node draws from that variable and moves its **Step** on, so the next draw continues the sequence. The variable's Get node shows the reference diamond too while it is connected.
- Each value drawn is one step. [Seeded Random Unit Vector](class/seeded-random-unit-vector.md) takes two, a Vector in Range three, and a shuffle one for each item after the first. Picking from an empty Array, or between two equal numbers, takes none.
- Seeded draws never touch the global seed, and the global seed's draws never touch a Seed variable. Give each system its own Seed variable, such as one for loot and one for level generation, so they cannot change each other's values.

To pass a Seed into your own function and have the function's draws move it on, make that function input [Pass-By-Reference](functions.md#pass-by-reference).

## Save and continue a sequence

1. Store the Seed variable, or the result of **Get Global Randomization Seed**, in a [save game](save-games.md).
2. After loading, set the variable to the saved Seed, or pass it to **Set Global Randomization Seed**.

The next value drawn is the one that would have come next in the saved game, because the Seed's **Step** says how far along the sequence was.

## Nodes

| Node | Returns |
| --- | --- |
| [Random Float](class/random-float.md) | A number from 0 up to, but not including, 1. |
| [Random Bool](class/random-bool.md), [Random Bool With Weight](class/random-bool-with-weight.md) | True or false, with equal chance or with the chance **Weight**. |
| [Random Unit Vector](class/random-unit-vector.md) | A random direction of length 1. |
| [Random Int in Range](class/random-int-in-range.md), [Random Float in Range](class/random-float-in-range.md), [Random Vector2 in Range](class/random-vector2-in-range.md), [Random Vector3 in Range](class/random-vector3-in-range.md), [Random Rotator in Range](class/random-rotator-in-range.md) | A value between **Min** and **Max**; whole numbers include both. To draw from a range variable, break it into **Min** and **Max**; see [Curves and ranges](curves-and-ranges.md#use-a-range-in-range-nodes). |
| [Random Array Item](class/random-array-item.md) | A random item of an Array and its index. |
| [Shuffle Array](class/shuffle-array.md) | Nothing: it puts the items of the Array variable wired to it in a random order. |
| [Set Global Randomization Seed](class/set-global-randomization-seed.md), [Get Global Randomization Seed](class/get-global-randomization-seed.md) | Set or read the global seed. |
| [Get Step Count](class/get-step-count.md) | How many values have been drawn from a Seed. |

Each draw also has a Seeded version, listed under **Random** in the [Class node reference](class/index.md#random).
