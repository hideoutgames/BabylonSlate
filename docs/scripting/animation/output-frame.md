---
node: anim.frame.output
---

# Output Frame

The frame this graph shows. Every state graph ends in one.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| Frame | Frame | The frame to show. |

## Notes

- Haptic adds it to every state graph of a 2D Animation Graph, and you cannot delete it.
- Its frame is the state's frame. During a transition with a blend time, the sprite fades from the old state's frame to the new one's. When another transition starts before that has finished, it shows the two frames with the most weight. Its [frame collision](../../assets/sprite-animation.md) follows the frame with more weight.
