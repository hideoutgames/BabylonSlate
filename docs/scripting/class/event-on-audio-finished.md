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
- Belongs to an **Audio** component on an Actor. It does not run for a sound a node such as **Play Sound Attached** plays; ask [Is Sound Playing](is-sound-playing.md) for that one.
- To run it from another script, such as a Scene Layer Script, drag from the actor's **Get** node and choose **Assign On Audio Finished** ([React to an actor's events](../scene-scripts.md#react-to-an-actors-events)).
- Does not run for a sound that never started, for example one that could not load or was stopped first.
