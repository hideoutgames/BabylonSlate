# Audit of audio, cameras and input at run time

**State: part 1 (audio) is done. Parts 2 (cameras) and 3 (input) are to come.**

Branch: `agent/feature-audit-audio-camera-input-s13b`. It had no commit of its own yet when the clean gameplay branch was ready, so I cut it anew from `agent/gameplay-decisions-clean-s13d`. Its own commits begin after that branch's head `8c2247a333`.

How I measured: a game runs in the editor's Play, in the browser, and code in its own ticks plays, moves and changes things through the calls the nodes compile to. What I call heard is read from what the page sends to the speakers, as the loudness of one frequency on the left and on the right, against the sound's file. Every sound has a frequency of its own, so several can play at once.

## Fixed

| Commit | What was wrong | What happens now | Its test before |
| --- | --- | --- | --- |
| `0add747f4e` | A volume set while a sound was held was lost. A slider in a pause menu set the sound's, the channel's or the global volume, the nodes that read it said so, and as the game went on the old loudness came back. The same for a 3D sound whose distance changed meanwhile. Chromium drops a ramp whose time passes while nothing plays through the node | The level is set at once as the sound goes on | 0.4 instead of 0.2 heard. The unit test found no call, and the browser test heard 0.8 for 0.5 |
| `a08d13527a` | The Play Sound page did not say what happens to the sound when its actor is destroyed | The page says that it plays on where the actor was, and that an Audio component's stops. Unreal Engine does the same | Page only |
| `b318972081`, `2d76adf677` | No test heard a game. All of them read calls | A browser test (10 s) listens to the output | |

## Ledger of audio

Everything in this table was measured, in 3D where nothing else is said.

| Page or nodes | Result |
| --- | --- |
| Play Sound, volume, mixer, channel, parent channel, Global Volume | Exact: 0.8, 0.4 and 0.2 for the products of 0.8, 0.5 and 0.5. Two sounds wait for the first click and start with it. Streamed and decoded sound the same |
| Set and Get Sound Volume, Channel Volume, Global Volume | Apply at once, clamp to 0 to 1, a parent channel counts for its children. A channel that is not on the mixer plays full, Set does nothing with a warning, Get reads 1 |
| Set and Get Sound Pitch, Pitch, Randomize Pitch | 0.25 to 4, decoded and streamed. 14 plays of a sound between 0.5 and 2 lay between 0.60 and 1.77 |
| Clips and their weight | 9 and 31 of 40 plays with the weights 1 and 3 |
| Fade In, Fade Out | Straight over their time, also in slow motion. A pause holds them |
| Pause, Resume, Is Sound Paused, Is Sound Playing, Stop | As the pages say, but for the fault above |
| Set Game Paused, Tick on Pause | The sounds of the Game Instance and of an actor hold, those of an actor with Tick on Pause and their fades go on. One resumed in the pause stays held. One that Pause Sound holds stays held after it |
| Set Time Dilation | Changes neither pitch nor length |
| Audio component: Play, Stop, Volume, Loop, Audio, Event On Audio Finished | As the page says. The event came once for each sound that ended, streamed too, never for a stopped one |
| Destroyed actor | Play Sound plays on at the last place, the component's stops |
| Sound Attenuation: Natural, Linear, Inverse, Exponential, Custom | At 350, 600 and 850 units with radii of 100 and 1,100: 0.74, 0.31, 0.05; 0.75, 0.5, 0.25; 0.60, 0.33, 0.14; 0.65, 0.38, 0.17; the curve 0.60, 0.20, 0.10. Full up to the inner radius, silent from the outer |
| Equal Power, HRTF | Right and left apart, in front and behind alike with Equal Power, behind quieter with HRTF |
| Cone | 1 up to 45 degrees off, 0.75 at 50, 0.25 (Outer Gain) from 60 |
| Doppler | 3,200 Hz coming at 34.3 m a second: 3,530 (3,556 by the formula). Going away: 2,880 (2,909) |
| Play Sound at Location, a moving emitter | One stays, the other follows |
| A 3D sound without a place (Game Instance) | Full everywhere, as its warning says |
| Max Concurrent Voices | With 32: the 3D one goes first, then the quietest, then the one that comes, if it is 3D or plays once and is no louder |
| Change Scene | The Box's sound ends, the Game Instance's goes on, with its fade, its pause and its handle. The volumes are the mixer's again |
| 2D scene | Heard from the middle of the Layer Camera's view: left, right, and quieter above and below |
| Environment Reverb, Muffle Through Walls | In a closed room saved in the editor: 6 kHz at half behind a wall, 250 Hz as before. A short sound echoes for about 0.6 s |

There is no Play Sound Attached node. Play Sound follows the actor that runs it.

## Questions for the owner

1. **The Z-Order of a 2D scene counts as distance for a 3D sound.** A sprite 500 units to the right is heard at 0.48. With a Z-Order of 900 it is almost silent (0.05), because the listener is at a depth of 0. Physics in a 2D scene knows no depth.
   - The distance and the side in a 2D scene take X and Y alone (my recommendation: the Z-Order is there to say what is drawn in front).
   - It stays, and the page says so.

The four questions that you hold already are not repeated here.
