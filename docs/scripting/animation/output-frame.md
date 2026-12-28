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
<<<<<<< HEAD
- Its frame is the state's frame. During a transition with a blend time, the sprite fades from the old state's frame to the new one's. When another transition starts before that has finished, it shows the two frames with the most weight. Its [frame collision](../../assets/sprite-animation.md) follows the frame with more weight.
=======
- Its frame is the state's frame. During a transition with a blend time, the sprite fades from the old state's frame to the new one's; its [frame collision](../../assets/sprite-animation.md) follows the frame with more weight.
- A transition with a blend time into a state that shows no frame fades the sprite out, and it stays hidden until a state shows a frame again. With no blend time, the sprite keeps the last frame it showed.
>>>>>>> origin/agent/bt-animgraph-audit-q7m2
