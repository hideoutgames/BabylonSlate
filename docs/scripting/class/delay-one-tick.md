---
node: timers.delayOneTick
---

# Delay One Tick

Waits until the next frame, then continues.

## Inputs

| Pin | Type |
| --- | --- |
| In | Exec |

## Outputs

| Pin | Type |
| --- | --- |
| Out | Exec |

## Notes

- The game runs its logic once per frame, so the nodes after it run in the next frame, however long that frame is: at 120 frames a second it waits half as long as at 60. Use a [Delay](delay.md) to wait a length of time. A Delay with a Duration of 0 continues later in the same frame instead.
- Called from [Event Tick](event-tick.md), the nodes after it run in the next frame's tick.
- Each call waits on its own, like [Delay](delay.md): if it runs again while it waits, the nodes after it run once for every call.
- The frame counts only while the owner can run, so a paused owner waits until it runs again.
- If the owner is destroyed during the wait, the nodes after it do not run.
- Latent: the node finishes later without pausing the rest of the game.
