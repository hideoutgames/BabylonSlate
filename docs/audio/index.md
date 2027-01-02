# Audio

Import sounds, play them from actors and scripts, and route them through channels and 3D space.

Sounds are **Audio** assets. You get one by importing a WAV, MP3 or OGG file into the **Content Browser**; **New Asset** does not create sounds. Mixers, channels and attenuation are optional assets you add when a project needs them.

## Edit an Audio asset

Double-tap an Audio asset to open it.

- **Preview** plays the sound and shows its waveform. Toggle **Loop** to preview looping.
- The **Inspector** holds **Playback** and **Routing**.
- **Clips** lists the asset's sound files. **Add Clip** imports another WAV, MP3 or OGG file, up to 8 clips. Each play picks one clip at random by **Weight**, so footsteps and impacts vary.

| Setting | Description |
| --- | --- |
| Playback Mode | **Decoded** keeps uncompressed audio in memory for low-latency sound effects. **Streamed** reads encoded audio as it plays to save memory on music and long ambience. Imports of about 30 seconds or longer default to **Streamed**; shorter sounds default to **Decoded**. |
| Volume | Level from 0 to 1. Default 1. |
| Loop | Repeats the sound until it is stopped. Off by default. |
| Randomize Pitch | Picks a pitch between **Pitch Min** and **Pitch Max** each time the sound plays. |
| Pitch | Fixed pitch when Randomize Pitch is off, from 0.25 to 4. Default 1. |
| Audio Channel | The channel the sound plays through. See [Mixing](mixing.md). |
| Sound Attenuation | Makes the sound 3D. See [Spatial Audio](spatial-audio.md). None plays it at full volume everywhere. |

## Play a sound in a scene

Open **Place Actors** and choose your Audio asset on the **Project** page. Haptic creates an actor with an **Audio** component set to that asset. You can also start from **Place Actors > Basic > Audio**, or **Add Component > Audio > Audio** on an existing actor, then pick the asset.

| Setting | Description |
| --- | --- |
| Audio | The Audio asset to play. |
| Play on Start | Plays the sound when the actor starts. On by default. |
| Loop | Loops the sound even if the asset's own **Loop** is off. |
| Volume | Level from 0 to 1, multiplied with the asset's volume. |

## Play sounds from scripts

- [Play Sound Attached](../scripting/class/play-sound-attached.md) plays an Audio asset on a component, or one of its actor's bones, and follows it.
- [Play Sound 2D](../scripting/class/play-sound-2d.md) plays one with no place, at the same level everywhere: menus, buttons, music.
- [Play Sound at Location](../scripting/class/play-sound-at-location.md) plays one at a fixed point in the world.
- All three return a **Handle**: pass it to [Stop Sound](../scripting/class/stop-sound.md), [Set Sound Volume](../scripting/class/set-sound-volume.md), [Set Sound Pitch](../scripting/class/set-sound-pitch.md), [Fade In Sound](../scripting/class/fade-in-sound.md), [Fade Out Sound](../scripting/class/fade-out-sound.md) or [Is Sound Playing](../scripting/class/is-sound-playing.md).
- An Audio component has **Play** and **Stop** functions and **Volume**, **Loop** and **Audio** variables. Setting **Volume** changes a sound that is already playing; **Loop** and **Audio** count from the next **Play**. **Play** on a component that is already playing starts its sound over.
- [Event On Audio Finished](../scripting/class/event-on-audio-finished.md) runs when an Audio component's sound ends. Looping sounds never finish.
- In a Behaviour Tree, the [Play Sound](../scripting/behaviour-tree/play-sound.md) task plays a sound for the actor.

::: tip
To play a looping asset once, turn off **Loop** on the asset. The play nodes always follow the asset's Loop setting.
:::

## When sound starts

A game stays silent until the player interacts with it for the first time: in Play, Simulate, Preview Build, exported web games, and desktop, Android and iOS packages alike. Click or tap the game view, or press a key, and waiting sounds start. Up to 32 can wait. Past that one is dropped: sounds that play once go before looping ones such as music, and otherwise in the order of [**Max Concurrent Voices**](#audio-budget). Nothing on the screen says that sounds are waiting: if your game needs sound from the start, ask for a click, tap or key press yourself, for example with a start screen. Gamepad buttons do not count, so a game played only with a gamepad stays silent until the player clicks, taps or presses a key once.

Pausing Play also pauses its sounds, and so does hiding the page, for example by switching to another browser tab. When the game pauses itself with [Set Game Paused](../scripting/class/set-game-paused.md), its sounds wait too, apart from those played by an object that has **Tick on Pause**, such as a pause menu. Slow motion with [Set Time Dilation](../scripting/class/set-time-dilation.md) does not slow or pause them. When the device interrupts audio, for example for a call or an alarm, sounds pause and resume when the interruption ends, when you return to the app, or when you tap the game view.

If a sound cannot start within 10 seconds, for example a **Streamed** file that does not load, Haptic skips it and logs a warning in the [console](../debugging/console.md). Other sounds keep playing meanwhile.

## When the Scene changes

[Change Scene](../scripting/class/change-scene.md) stops each sound whose owner leaves with the Scene, and leaves the others playing. The owner is the object that plays the sound:

| What plays it | Owner | On Change Scene |
| --- | --- | --- |
| **Play Sound Attached** | The actor it is attached to | Stops with an actor of the Scene. Plays on with an actor of a Scene Layer that stays |
| **Play Sound 2D**, **Play Sound at Location** in the Game Instance or a Game Subsystem | That object | Plays on |
| The same nodes in an actor or one of its components, an **Audio** component, an Animation Event, a Behaviour Tree or a Timeline | The actor | Stops with an actor of the Scene. Plays on with an actor of a Scene Layer that stays: one made with [**Create Scene Layer**](../scripting/class/create-scene-layer.md) |
| The same nodes in a Scene Layer Script | The Scene Layer | Plays on if the layer stays |
| The same nodes in a Scene Script or a Scene Subsystem | That object | Stops |
| The same nodes in an object made with [**Create Object**](../scripting/class/create-object.md) | That object | Plays on if something that stays still refers to the object, such as a variable of the Game Instance. Otherwise the object leaves with the Scene, and its sound stops |

So play music that should go on from one Scene to the next in the Game Instance. Loading the same Scene again counts as a change. The volumes that [Set Channel Volume](../scripting/class/set-channel-volume.md) and [Set Global Volume](../scripting/class/set-global-volume.md) set stay as they are until the game ends.

## Audio budget

**Engine Settings > Assets** limits how much decoded audio the editor keeps loaded during Play. Sounds set to **Streamed** do not use the decoded audio budget.

| Setting | Description |
| --- | --- |
| Audio Memory Budget | Releases unused clips when audio memory reaches the budget. On by default. |
| Audio Budget (MiB) | The budget, from 32 to 2048 MiB. Default 256. |
| Max Concurrent Voices | How many sounds can play at once, from 8 to 128. Default 32. At the limit the least audible sound stops, which can be the new one: 3D sounds go before 2D sounds such as music and UI, quieter before louder (counting distance), one-shots before loops, then the oldest first. |

To see what is playing, type `showaudiodebug` in the Play [console](../debugging/console.md).

## In this section

- [Mixing](mixing.md): Audio Mixer, Audio Channels, volume control and reverb.
- [Spatial Audio](spatial-audio.md): Sound Attenuation and 3D sound.
