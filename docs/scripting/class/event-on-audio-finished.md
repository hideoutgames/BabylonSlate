---
node: flow.event.audioFinished
---

# Event On Audio Finished

Runs when an Audio component finishes playing a sound.

## Outputs

| Pin | Type |
| --- | --- |
| Out | Exec |

## Notes

- Runs only for sounds that are not looping. A looping sound never finishes.
- Belongs to an **Audio** component on an Actor.
- Does not run for a sound that never started, for example one that could not load or was stopped first.
