# Audit of audio, cameras and input at run time

**State: finished. All three parts are measured, their faults are fixed, `main` at `f78f036949` is merged in, and the complete checks passed at `563b663a25`.**

Branch: `agent/feature-audit-audio-camera-input-s13b`. It had no commit of its own yet when the clean gameplay branch was ready, so I cut it anew from `agent/gameplay-decisions-clean-s13d`. Its own commits begin after that branch's head `8c2247a333`.

How I measured: a game runs in the editor's Play, in the browser, and code in its own ticks plays, moves and changes things through the calls the nodes compile to. What I call heard is read from what the page sends to the speakers, as the loudness of one frequency on the left and on the right, against the sound's file. Every sound has a frequency of its own, so several can play at once. For the cameras, cubes of plain colors stand at known places. I compare the middle of each color in the picture with what Project World to Screen answers and with the camera that draws the scene.

## Fixed

| Commit | What was wrong | What happens now | Its test before |
| --- | --- | --- | --- |
| `0add747f4e` | A volume set while a sound was held was lost. A slider in a pause menu set the sound's, the channel's or the global volume, the nodes that read it said so, and as the game went on the old loudness came back. The same for a 3D sound whose distance changed meanwhile. Chromium drops a ramp whose time passes while nothing plays through the node | The level is set at once as the sound goes on | 0.4 instead of 0.2 heard. The unit test found no call, and the browser test heard 0.8 for 0.5 |
| `a08d13527a` | The Play Sound page did not say what happens to the sound when its actor is destroyed | The page says that it plays on where the actor was, and that an Audio component's stops. Unreal Engine does the same | Page only |
| `b318972081`, `2d76adf677` | No test heard a game. All of them read calls | A browser test (10 s) listens to the output | |
| `569001c6e1` | **Possess** on a Camera component showed the actor's first camera, so a second camera on an actor could never be seen. An actor whose second camera has Attempt Possess View Target started through its first | The view looks through the component it is called on, or through the one that opted in. Get Camera Component names it, cursor and touch rays go through it, a blend to it works, and the first takes over when it is removed | Four tests: the first camera instead of the chosen one, in the game and in the renderer |
| `3ae7bc15bd` | A tap shorter than a tick ran **Started** with Value false or 0, so a menu that moves by the Value of Started missed it. A release and a new press in one tick ran **Released** with the new press's Value | Started gives the value that started it, Released the one at rest, in graphs and in Code | `started false` and `released true`, in the running game and in the test |
| `df90ad4441` | **Last Held Seconds** was one tick short. A key held for 80 ms on a slow frame read 0 | It counts from Started to Released | 0.25 instead of 0.5. Nine older expectations held the short count and changed with it |
| `8c88a21436` | Leftover of the review: the cases at 144 frames of a body that is moved and let go passed with a speed of 0 | They check the speed | With the speed taken away on purpose, the old test passed 16 of 48 cases, the new one none |
| `563b663a25` | Second leftover of the review: a save that failed had already warned of what it would leave out, and the next good save then said nothing | It warns once the save is written | The failed save warned |
| `0b14de7f43` | The Set Orthographic Size page named no limit | It says that a size below 10 sets 10, and that a script can go beyond the 5,000 the Inspector ends at | Page only |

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
| Doppler | 3,200 Hz coming at 34.3 m a second: 3,530. Going away: 2,880. Our rule is linear (rate = 1 + Doppler Factor × speed towards the listener ÷ speed of sound), which gives 3,520 and 2,880 |
| Play Sound at Location, a moving emitter | One stays, the other follows |
| A 3D sound without a place (Game Instance) | Full everywhere, as its warning says |
| Max Concurrent Voices | With 32: 3D ones go first, then the quietest. At equal level one that plays once goes before a loop, then the oldest: the one that comes stays at a full tie |
| Change Scene | The Box's sound ends, the Game Instance's goes on, with its fade, its pause and its handle. The volumes are the mixer's again |
| 2D scene | Heard from the middle of the Layer Camera's view: left, right, and quieter above and below |
| Environment Reverb, Muffle Through Walls | In a closed room saved in the editor: 6 kHz at half behind a wall, 250 Hz as before. A short sound echoes for about 0.6 s |

There is no Play Sound Attached node. Play Sound follows the actor that runs it.

## Ledger of cameras

Everything was measured in the running game. Where nothing else is said, the picture and Project World to Screen agree within one or two pixels.

| Page or nodes | Result |
| --- | --- |
| Camera: perspective, Field of View, clip planes | The Field of View is the height's, the width follows the window: right at 1280 by 720, 720 by 1280 and 1600 by 500. 0 sets 1, 180 sets 179, not a number keeps the last. Near Clip and Far Clip cut where they should |
| Camera: orthographic, in 3D and 2D | Orthographic Size is half the height. In 2D a cube with a Z-Order of 700 is drawn by a camera at -100 |
| Which camera is in view when several could be | The Default Camera, else the first with Attempt Possess View Target, else the Layer Camera. A Possess Camera at Begin Play wins by its test |
| Possess Camera | At once. None, an actor without a camera (with a warning) and a destroyed actor bring the Layer Camera back. A camera that moves or rolls with its actor is followed |
| Possess Camera With Blend | Straight and eased over its time, place, turn and Field of View together. A blend that starts in another goes on from the view as it is. To an orthographic camera, and with 0 s, it cuts. In a paused game it runs on. Change Scene and a target that is destroyed end it cleanly |
| Change Scene | The new scene picks its own camera, and shakes end |
| Layer Camera: location, zoom, rotation, offset, tweens | Exact in 2D and 3D. The whole 1600 by 900 stays in view in each window shape. Zoom 0 sets 0.01, not a number keeps the last |
| A Scene Layer's own camera | Location, zoom and tweens move the layer alone |
| Spring Arm: length, location lag, rotation lag, Max Location Lag Distance | 400 and 250 exact. Behind an actor at 500 a second it trails by the 50 of the page plus the frames that I read late. It ends where it should when the actor stops |
| Spring Arm: Camera Probe, Probe Size, Probe Channel, Probe Return Speed | Stops 15 and 50 in front of the wall, pulls in at once, eases back out. Dynamic passes through a static wall. With 2D physics it has nothing to touch, because the arm runs along Z |
| Camera shakes: Play, Scale, Pause, Resume, Stop, Stop All, Is Playing, Is Paused | A sine of 100 units moves the view by 100, turns of 10 degrees by 10. Two add up. A pause of the shake or the game holds it, slow motion slows it, Stop fades it over its Blend Out Time. The camera's actor stays where it is |
| Play World Camera Shake, Play Camera Shake on Scene Layer | Half the strength at half the distance, from an actor whose camera is at its origin. The distance was measured from the actor, not from the Camera component in view: found by the review, fixed on the clean branch. The layer's shake leaves the world still, and the other way round |
| Project World to Screen, Deproject Screen to World, Get Viewport Size | Right for each camera above, also during a shake |

There is no Set View Target node. Possess Camera does its work.

## Ledger of input

Measured with real keys, mouse and fingers of the browser. Gamepads, motion sensors and the movements of a locked mouse are made up in the page, as no such device is at hand. An actor, an actor with Tick on Pause and an actor of a Scene Layer listen at the same time.

| Page or nodes | Result |
| --- | --- |
| Event Input Action, Event Input Axis: Started, Held, Released, Held Seconds | As the pages say, but for the two faults above. Held Seconds follow slow motion |
| How controls combine | Opposite keys cancel, W and D give 0.71 and 0.71, Shift and W switches from Walk to Sprint and back in one tick, Shift with a key that nothing needs it for changes nothing |
| Mouse buttons, Event On Any Key Pressed | Each press once, also a second button while the first is held |
| Mouse Axis, mouse lock, Set Mouse Lock, Is Mouse Locked, Show and Hide Cursor | Pixels exact. The first press locks, buttons hold while the mouse looks around, Show Cursor and Set Mouse Lock let it go, Change Scene keeps it |
| Touch events, Get Touches, finger numbers | Right with up to five fingers. A new one takes the lowest free number. A touch the device takes away ends as Cancelled |
| Tap, Double Tap, Long Press, Swipe, Pinch, Two-Finger Drag | As the page says, timed in real time also in slow motion. Two-Finger Rotate by its tests alone |
| Gamepads: connect, disconnect, several, dead zone, rumble | The dead zone of a stick is round. Four numbers apart. A pad that goes while a button is held releases it. Rumble clamps to 1 and 5 seconds |
| Get Device Motion, Calibrate Tilt, Tilt, Shake | 15 degrees give 0.5, more than 30 give 1, a second shake within 0.75 seconds does not count |
| The window loses focus | Everything held is released once. A key or button counts again when pressed anew, a stick once it returns to rest or moves well away from where it was held |
| A key held over Change Scene | The actors of the new scene get Held and Released, and no Started, as it began before them |
| Scene Layer controls | A slider and a 2D Joystick keep their finger from the game, a second finger beside them plays on. A 2D Button's press reaches both, as the page says |
| Set Input Mode, Scene Only | The controls are silent, the press goes to the game, and a joystick that is held returns to the middle |
| Rebinding nodes | Set, add with Shift, remove while held, reset one and all, export and import. They last over Change Scene |
| Project Cursor to Scene, Project Touch to Scene | Hit what is under the point in 3D and 2D, through a perspective, an orthographic and the Layer Camera |

There are no mapping contexts and no priorities between inputs. Released at a pause and Layers Only were left out, as asked.

## Questions for the owner

1. **The Z-Order of a 2D scene counts as distance for a 3D sound.** A sprite 500 units to the right is heard at 0.48. With a Z-Order of 900 it is almost silent (0.05), because the listener is at a depth of 0. Physics in a 2D scene knows no depth.
   - The distance and the side in a 2D scene take X and Y alone (my recommendation: the Z-Order is there to say what is drawn in front).
   - It stays, and the page says so.

2. **A 3D sound played by an actor of a Scene Layer sounds from a place in the world.** Its layer coordinates count as world units: at 600 it is heard on the right at half, at 2,000 not at all, wherever the player's camera is.
   - It plays without a place, at full volume, as the Game Instance's sounds do and as Unreal Engine's interface sounds do (my recommendation). On a Layer Component in the world it could take the panel's place.
   - It stays, and the page says so.
3. **A gamepad's triggers are only on or off.** A throttle or a brake cannot be pressed halfway.
   - Left Trigger and Right Trigger become Gamepad Axis controls too, as in Unreal Engine (my recommendation).
   - They stay buttons.

The reviewer's point on Move to is answered already and is built on its own branch.

## When this meets the branch of the five answers

- A trial merge with `agent/gameplay-decisions-2-s14a` conflicts in one line of `.agents/reference/architecture/save-games.md`, on emptied Actor Reference fields. Both halves stay: a save reports what it left out once it is written (`onSaved`), and a load empties such a field and warns (`resolveDataReferences`).
- The audio ledger's row on Change Scene tells how this branch behaves. With the first answer the volumes stay until the game ends.

## Checks at `563b663a25`

| Check | Result |
| --- | --- |
| All tests of the runtime | 276 files, 4,029 passed, 31 skipped |
| Input, core, nodes, compiler, object model, bridge, and the renderer's audio and Play | 310 files, 4,825 passed |
| Editor (timelines, code, input), the Feature Test with its gate, player | 105 files, 1,730 passed, 1 skipped |
| Tooling | 315 of 315 |
| Browser: audio with its real output, input assets, input mode, mouse look, joystick, saves | 17 of 17 |
| Types of eight packages, the player and the editor, eslint, public hygiene, import cycles | Clean |

Skills used: writing-tests, babylonjs, wait-efficiently.
