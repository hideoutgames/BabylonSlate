# Animation, Behaviour Trees and Timelines at run time, compared in the four hosts

**Code branch:** `agent/hosts-animation-ai-s15as`, head `fb7af59a9e`, on main. It holds three new tests and one fix.

**Result: no difference.** Play, a Preview Build, a package with the debugger and a package do the same in the same tick, to the last digit compared. One thing was wrong in all four alike and is fixed: the Move to task of a Behaviour Tree.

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

**Fixed:** when no way led to its destination, the task kept running for good and the tree never went on. It now fails once the character has stopped, as the graph's Move To does. It measures by its own Accept Radius, height included, so a destination on a floor above fails as well. Three tests failed first: another island, a floor above, and a point just off the edge. In the browser test the tree now fails at tick 721, rests half a second under its Time Limit and patrols again. The page says so.

## 3. Timeline: 400 ticks

Play, Reverse, Pause, Reverse from End, a Play Rate of 2, Set Position with and without events, Loop, Ping Pong, Auto Play and Stop: values and events are the same in every tick. An event runs after its frame has written its values, as Unreal Engine's Sequencer does by default.

## 4. Senses

The engine has none: no sight, hearing or other perception. There was nothing to compare.

## Limits

- **A clip that only text names** loads when it is asked for, which takes real time. Its first play then starts a tick or two later in one run than in another, in any host. This is as the page says. A variable or pin that names the clip avoids it, as in the test.
- **Print** is left out of an exported game unless its Node State is Enabled, as its page says. A comparison by Print has to set that.
- **Not covered:** sprite animation, Play Animation and Play Sound in a tree, custom tasks and decorators, tweens, and clips on Scene Layers. Physics that moves bones was not part of it either.

## Checks

All near tests of navigation, Behaviour Trees and Move To passed after the fix: 296. Tooling passed 316 of 316, and types, eslint and public hygiene are clean. Before the fix, five runs in a row passed with all three browser tests, apart from two starts that my own time limit had stopped before any test began. Five runs at the new head are going on.

Skills used: writing-tests, wait-efficiently.
