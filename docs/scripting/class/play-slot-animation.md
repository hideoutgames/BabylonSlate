---
node: anim.actor.playSlotAnimation
---

# Play Slot Animation

Plays an Animation (3D) or Sprite Animation (2D) once on a slot of the graph, over what the slot shows.

On Blend Out runs as it starts blending out, On Completed once it has played through, On Interrupted when it is stopped, replaced or cannot play.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| In | Exec |  |
| Target | AnimationGraphComponent Reference | The Animation Graph component to play on. |
| Animation | Animation Asset | The Animation to play: an Animation in a 3D graph, a Sprite Animation in a 2D graph. |
| Slot Name | String | The slot to play on. Defaults to DefaultSlot. |
| Blend In Time | Float | Seconds to blend in from what the slot shows. Defaults to 0.25. |
| Blend Out Time | Float | Seconds to blend back out before it ends. Defaults to 0.25. |
| Play Rate | Float | How fast it plays. Defaults to 1. At 0 it holds the frame it starts on, and ends only when something stops it. Below 0 it plays backwards. |
| Loop Count | Int | How many times it plays; 0 loops until stopped. Defaults to 1. |
| Start Time | Float | Seconds into the Animation to start at. Defaults to 0. |

## Outputs

| Pin | Type | Description |
| --- | --- | --- |
| On Blend Out | Exec | Runs as it starts blending out. |
| On Completed | Exec | Runs once it has played through and blended out. |
| On Interrupted | Exec | Runs instead of **On Completed** when it does not play through. |

## Notes

- The Animation Graph shows it where a [Slot](../animation/slot.md) or [Frame Slot](../animation/frame-slot.md) node has the same **Slot Name**, in place of that node's Source.
- Every play ends with either **On Completed** or **On Interrupted**, once. Connect both to the same node to go on in any case.
- **On Interrupted** runs as soon as the play is stopped or replaced by another play on its slot, right after **On Blend Out**, while it still blends out. It also runs when its actor is destroyed or the component changes to another Animation Graph while another object's graph waits.
- When nothing can play, **On Interrupted** runs alone, in the next frame: **Animation** is empty, failed to load or is not one the graph can play, or **Target** is empty or has no Animation Graph.
- **On Blend Out** runs once it starts blending out: near its end, or when stopped or replaced. It does not hold the other outputs back: they run on time while something after On Blend Out, such as a [Delay](delay.md), still waits.
- At a **Play Rate** below 0 it plays from the Animation's end, or from **Start Time** when that is above 0, and ends at its start. Its Animation Events fire in the order it passes them, and its Root Motion moves the actor back.
- With **Blend Out Time** 0, it plays at full weight to its last frame, so every Animation Event fires and its whole [Root Motion](../../assets/animation.md#root-motion) counts, at any frame rate. A blend out fades both with the pose.
- A new play on a slot replaces the one playing there, which blends out under it.
- It starts on the next animation update.
- An **Animation** that has not loaded yet (a Soft reference, such as one from a Soft variable wired to this pin; an Animation picked on the pin loads with its owner) loads first, and the play starts once it has; the slot keeps showing what it showed meanwhile. The outputs follow that start. A warning names the Animation the first time. See [Soft and Hard assets](../variables.md#soft-and-hard-assets).
- While it loads, the latest request on the slot wins: another Play Slot Animation there, or [Stop Slot Animation](stop-slot-animation.md), cancels it, and so does destroying the actor. A cancelled play never starts, so **On Interrupted** runs alone, in the next frame. If the Animation fails to load or is not in the game, an error names it too.
- When the node is [disabled](../index.md), or Development Only and left out of an exported game, it plays nothing and goes on as if it had played through: **On Blend Out** runs and then **On Completed**, both at once.
- Available in Actor class graphs and in Scene and Scene Layer scripts.
