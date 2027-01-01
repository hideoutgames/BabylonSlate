# The owner's five answers, built

**State: all five answers are built, checked and can be taken, at the head `2f82b58859`. Still to come: one merge of `main` once the batch this branch was cut from is in it.**

Branch: `agent/gameplay-decisions-2-s14a`, cut from `6ea34c0b7e`. It holds no report and no file under `handoff/`.

## Done

| Answer | Commit | What happens now | Its test before |
| --- | --- | --- | --- |
| 1. Volumes over Change Scene: until the game ends | `1ac0c30aa7` | Set Channel Volume and Set Global Volume stay over a Scene change, in what is heard and in what the Get nodes and the console say. A volume set just before the change holds too. The next Play starts from the Audio Mixer's | 0.5 instead of 0.05 heard, and 0.8 instead of 0.3 read. The browser test that changes Scene now sets volumes first and reads the gain of the music in Play and in a Preview Build. An export runs the same player as a Preview Build |
| 2. Move to: a new one stops the one that runs, whatever its result | `d16e32cfc2` | A Move to that fails stops a walking actor, braking as Stop Movement does. The earlier move's On Finished reports Aborted, the new one's Failed. The Behaviour Tree's task did so already and is held by the same tests. The arrival rule is untouched | The actor walked 700 units further to its first destination, in 3D and 2D and with a Dynamic Rigid Body. 12 cases for the node and the task |
| 3. A save after the level changed: skip with warnings | `53370e4cfd` | All cases of the answer load, each with one warning in one report of the load. An actor attached to a deleted one stands where it stood if the save holds that parent's place, else where the Scene has it. A saved destruction of an actor that is deleted now says nothing. Save Transform turned off since is ignored too: the component's page said so and the load refused it. Still refused, as not asked: a saved actor whose Class another asset took over, and a spawned actor whose Class was deleted | Every case refused the whole save. Five new tests and one turned around |
| 4. Clips and animations in a pause: play on | `a7ff2120d3` | The clips of a Scene Layer with Tick on Pause, and the 2D and 3D Animation Graphs with their slot animations of every actor that ticks on pause, run on. A clip created from a 2D or 3D Timeline Clip asset follows what created it. The Scene's own clips hold, as a Scene has no Tick on Pause, and so do all behaviour trees with their Play Animation. Seen in Play too: a slider comes in from the left in two seconds of a paused game. Seen and not changed: a clip with Auto Play takes over one frame after its layer appears, so the menu shows at its final place for that frame, paused or not | The menu and the lamp stood still, and no clock of an animation was sent |
| 5a. A Timeline Clip below 0 | `4bf35e713e` | It plays backwards, in the game and in the Timeline panel's preview, and the Inspector takes the rate. Event keys fire in reverse order, On Finished at the start | The rate was held at 0: 6 tests |
| 5b. Play Reverse for a Timeline | `e74ca0b7c7` | Play, Play From Start and Reverse were there. New is **Reverse Timeline Clip From End**, the last of Unreal's four, with its page | The node did not exist |
| 5c. Players and Blend Spaces below 0 | `3abebbb0ae` | From the clip's end to its start, 3D and 2D. Animation Events in the order they are passed, a window from its end to its begin, root motion back, loops and Sync Groups too | The frame was held: 9 tests |
| 5d. Slot animations below 0 | `2f82b58859` | The same, ending at the clip's start, with blend out, Loop Count and On Completed | The frame was held: 2 tests |
| Afterwards, for 3 | `211b974e56` | One line of the save reference still named the old refusal | The tooling test |

## Decided for playing backwards

Each as Unreal Engine does it, as far as I know it from use. I had no Unreal Engine at hand to compare with.

- **A rate below 0 after Reverse** plays a Timeline Clip forwards: the two turn each other around. A playing clip turns where it is when its rate changes sign.
- **Is Timeline Clip Reversed** says which node played the clip last, whatever its rate. So a door that toggles between Play and Reverse works at any rate.
- **Where it starts:** a player, a Blend Space and a slot animation start at the clip's end when they have no start of their own. With a Start Position, a Start Frame or a Start Time above 0 they start there and go back.
- **An event window** begins at its end and ends at its begin.
- **Time nodes of an Animation Graph:** Get Normalized Time is the place in the clip, so it falls from 1 to 0. Exit Time Reached, Just Finished, Get Remaining Ratio and Seconds and Get Elapsed Seconds count the way the clip plays, so an exit rule fires when it has played through. Unreal has adjusted its time remaining for a negative rate since 4.17, as the review told me, so the two agree.
- **A Once clip** that Play From Start plays below 0 starts at its end, where Unreal's would be finished at once. The same goes for a **slot animation** without a Start Time: Unreal's Play Montage starts at 0 unless it is given a position, so at a negative rate it is over at once. These two are the real differences from Unreal.

## For the owner to know

A game that relied on a negative Play Rate to hold a frame has to use 0 now.

**After the review:** the fixes to these answers are on `agent/gameplay-audio-clean-s15b`. Its report is `handoff/gameplay-audio-clean/REPORT.md`, and that branch replaces this one.

## Checks at `2f82b58859`

| Check | Result |
| --- | --- |
| All tests of the runtime | 276 files, 4,049 passed, 31 skipped |
| Animation graph, core, nodes, compiler, object model, bridge, and the renderer's audio and animation | 300 files, 4,733 passed |
| Editor (timelines, code, animation), the Feature Test with its gate, player | 113 files, 1,752 passed, 1 skipped |
| Tooling | 315 of 315 |
| Browser: save and Change Scene, saves in an export, navigation, Behaviour Tree, audio, animation, Timeline Clip proxies | 21 of 21 |
| Types of six packages, the player and the editor, eslint, public hygiene, import cycles | Clean |

Playing backwards was tested on the evaluated clocks, events and root motion. I did not look at it in the running game.

Skills used: writing-tests, babylonjs, wait-efficiently.
