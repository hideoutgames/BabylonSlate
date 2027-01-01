---
node: audio.getChannelVolume
---

# Get Channel Volume

Returns the volume an Audio Channel plays at in the current session.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| Channel | AudioChannel Asset |  |

## Outputs

| Pin | Type |
| --- | --- |
| Volume | Float |

## Notes

- The volume [Set Channel Volume](set-channel-volume.md) last gave the channel in this session, else the channel's volume on the Audio Mixer chosen in **Project Settings &gt; Audio**.
- 1 for a channel that is not on that Audio Mixer, an empty **Channel**, or when no Audio Mixer is chosen: nothing scales those sounds.
- A volume a script sets lasts until the game ends, also when another Scene loads.
