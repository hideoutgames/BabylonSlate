---
node: audio.getGlobalVolume
---

# Get Global Volume

Returns the master volume sounds play at in the current session.

## Outputs

| Pin | Type |
| --- | --- |
| Volume | Float |

## Notes

- The volume [Set Global Volume](set-global-volume.md) or the console's `volume` command last set in this session, else the master volume of the Audio Mixer chosen in **Project Settings &gt; Audio**.
- 1 when no Audio Mixer is chosen: nothing scales the sounds then.
- Loading another Scene returns it to the Audio Mixer's volume.
