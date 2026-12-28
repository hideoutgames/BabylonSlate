---
asset: AudioMixer
---

# Audio Mixer

Sets a global volume and a default volume for each Audio Channel in the project.

## Create

In the **Content Browser**, choose **New Asset > Audio > Audio Mixer**. Then choose it in **Project Settings > Audio > Audio Mixer**. A project uses one mixer.

## Editor

Double-tap the asset to open it. The **Mixer** window has a strip for **Global Volume** and one for each channel, side by side, each with a fader and its number.

- Drag a fader, or type the number under it, to set a volume.
- Tap **Add Channel** and pick an [Audio Channel](audio-channel.md) to add its strip. Channels that already have a strip are not listed.
- The bin on a strip removes the channel from the mixer.
- A channel can be listed once. A duplicate entry is reported as invalid.

## Settings

| Setting | Description |
| --- | --- |
| Global Volume | Level from 0 to 1 applied to every sound. Default 1. |
| Channel | At the top of each channel's strip. Pick another asset to replace it, or choose None to remove it. |
| Channel volume | The level for that channel, from 0 to 1. Default 1. |

With no channels listed, **Global Volume** still applies.

## Related

- [Mixing](../audio/mixing.md)
- [Set Channel Volume](../scripting/class/set-channel-volume.md)
- [Set Global Volume](../scripting/class/set-global-volume.md)
