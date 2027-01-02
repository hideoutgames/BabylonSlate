# Animation, Behaviour Trees and Timelines at run time, compared in the four hosts

**Code branch:** `agent/hosts-animation-ai-s15as`, head `5bdcbecf3f`, on main at `93c5fb3b24`. It holds three new tests and no change to the engine.

**Result: no difference.** Play, a Preview Build, a package with the debugger and a package do the same in the same tick, to the last digit compared. There was nothing to fix. There is one question for the owner.

## How it was measured

Each test gives every frame of the game exactly 1/60 of a second and keeps what the game's worker sends, frame by frame. So a slow machine changes nothing, and each number belongs to a tick. What the worker computes is compared in every tick. The bones are read from the picture's own matrices.

## 1. Animation Graph: 150 ticks

| What | Found in all four |
| --- | --- |
| Transitions | At ticks 5, 125 and 141, in the tick in which their condition holds |
| Blends of 0.25, 0.1 and 0.2 seconds | One fifteenth, sixth and twelfth more in each tick |
| Blend Space halfway between two samples | Both clips at half weight, at the speed between theirs, with its smoothing |
| Slot, played again while it plays | The first runs On Blend Out and On Interrupted in that tick, the second On Completed after its 60 ticks |
| Animation Events | One at 0.25 s and a window from 0.4 to 0.6 s, each once for each character |
| Root motion | 1.5 m forward and a quarter turn in a second, then the same to the side |
| Bones | Seven characters, each stopped at another tick: drawn within a millimetre of where the clips' times and weights put them |

## 2. Behaviour Tree and Move To: 900 ticks

| What | Found in all four |
| --- | --- |
| Steps of the tree | At the same ticks, through a walk, a wait, an alarm and back |
| An observed Blackboard key, abort Both | Ends the walk one tick after a script set it |
| A service every 0.25 s | Every 15 ticks, only while its branch runs |
| Move To: Success, Aborted, Failed | At ticks 122, 60 and 90, and 267 |
| Where four characters are | The same to a millimetre in every tick |

## 3. Timeline: 400 ticks

Play, Reverse, Pause, Reverse from End, a Play Rate of 2, Set Position with and without events, Loop, Ping Pong, Auto Play and Stop: values and events are the same in every tick. An event runs after its frame has written its values, as Unreal Engine's Sequencer does by default.

## 4. Senses

The engine has none: no sight, hearing or other perception. There was nothing to compare.

## Limits

- **A clip that only text names** loads when it is asked for, which takes real time. Its first play then starts a tick or two later in one run than in another, in any host. This is as the page says. A variable or pin that names the clip avoids it, as in the test.
- **Print** is left out of an exported game unless its Node State is Enabled, as its page says. A comparison by Print has to set that.
- **Not covered:** sprite animation, Play Animation and Play Sound in a tree, custom tasks and decorators, tweens, and clips on Scene Layers. Physics that moves bones was not part of it either.

## Checks

Tooling passed 316 of 316, and types, eslint and public hygiene are clean. Each of the three tests passed on its own. Of the five runs in a row, three have passed so far with all three tests. A fourth was stopped by my own time limit while it still waited for another run, before any test began; it is being run again.

## Question for the owner

1. **Should the Behaviour Tree's Move to fail when no way leads to its destination?** Now the character walks as close as it can and the task keeps running for good, so the tree never goes on. In the test it stood at the edge of the floor from tick 720 to the end. The page says so, but the graph's own Move To answers Failed half a second after the character stops, and as far as I know the task of Unreal Engine ends as well.
   - *Recommended:* yes, in the same way and at the same moment as the graph's Move To.
   - No: keep it, and use a Time Limit where a tree must go on.

Skills used: writing-tests, wait-efficiently.
