---
node: audio.fadeOut
---

# Fade Out Sound

Lowers a sound to silent over time, then stops it.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| In | Exec |  |
| Handle | SoundHandle | The sound's handle from **Play Sound** or **Play Sound at Location**. |
| Fade Out Duration | Float | Seconds the fade takes. Defaults to 1. |

## Outputs

| Pin | Type |
| --- | --- |
| Out | Exec |

## Notes

- A duration of 0 or below stops the sound at once.
- The fade waits while [Pause Sound](pause-sound.md) or a [paused game](set-game-paused.md) holds the sound, and goes on when it plays again.
- A sound played by an actor with **Tick on Pause** keeps playing, and fading, while the game is paused.
- Fades count real time, so slow motion does not slow them.
- A handle whose sound has ended or stopped does nothing.
