---
node: input.getInputMode
---

# Get Input Mode

Returns whether the game, its Scene Layers or both receive input.

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| Mode | Input Mode | The mode the last [**Set Input Mode**](set-input-mode.md) asked for: **Scene & Layers**, **Scene Only** or **Layers Only**. |

## Notes

- Reports a change at once, even though the mode itself changes with the next frame.
- Every Play session starts in **Scene & Layers**.
