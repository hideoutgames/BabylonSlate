---
node: audio.resumeSound
---

# Resume Sound

Plays on a sound that Pause Sound holds, from where it stopped.

## Inputs

| Pin | Type | Description |
| --- | --- | --- |
| In | Exec |  |
| Handle | SoundHandle | The sound's handle from **Play Sound** or **Play Sound At Location**. |

## Outputs

| Pin | Type |
| --- | --- |
| Out | Exec |

## Notes

- A sound that is not paused, or a handle whose sound has ended or stopped, does nothing.
- While the game is paused, a sound the game pause also holds stays silent until the game resumes.
