---
node: audio.pauseSound
---

# Pause Sound

Holds a playing sound where it is, until Resume Sound plays it on.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| In | Exec |  |
| Handle | SoundHandle | The sound's handle from **Play Sound** or **Play Sound at Location**. |

## Outputs

| Pin | Type |
| --- | --- |
| Out | Exec |

## Notes

- A paused sound still counts as playing: [Is Sound Playing](is-sound-playing.md) stays true, and [Is Sound Paused](is-sound-paused.md) reads true.
- A fade started with [Fade In Sound](fade-in-sound.md) or [Fade Out Sound](fade-out-sound.md) waits while the sound is paused and goes on when it resumes.
- Pausing a paused sound, or a handle whose sound has ended or stopped, does nothing.
- While the game is paused, a sound the game pause holds stays held until the game resumes, whatever **Resume Sound** does; a sound you paused stays paused when the game resumes.
