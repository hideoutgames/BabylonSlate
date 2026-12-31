# Audit of the gameplay systems, continued

**Not for merging.** This file only reports. The real commits are listed below and are taken by their id.

**State: in progress.** The fifteen questions are sorted and the plain faults among them are built. The partly checked rows, the open items and the browser test are not finished; each says below how far it is.

Base: the branch of batch 17 (`875268be09`). Move to's height and falling rule is not on it, and its arrival code was not touched.

Skills used: writing-tests, babylonjs, wait-efficiently.

## Commits

| Commit | Question | What changed |
| --- | --- | --- |
| `6c795780c1` | 6 | Teleport's Reset Velocity stops a Movement character without a Dynamic Rigid Body |
| `74e7c29bcc` | 4 | A jump never lowers the upward speed of a launch |
| `c5b0ea4acf` | 8 | Up to 1 cm a second counts as standing still for Movement Started and Stopped |
| `85ca97a31d` | 11 | Find Path to's two ends lie on the mesh |
| `2c07149246` | 2 | A save field that names an actor which is gone is saved as empty |
| `3dd22898db` | 12 | The pages say what Register Save Actor is for |
| `47835cefb4` | 9 | Past 32 waiting sounds, one-shots go before loops, then the least audible |
| `31f2116499` | 13 | One rotation axis locked alone holds in 3D |
| `12882ff418` | 1 | A Kinematic body that a script or a Tween moves pushes and carries Dynamic bodies |

## The fifteen questions

The rule: a fault against the engine's own page, or one that Unreal Engine plainly handles the other way, is fixed without asking. What a working feature is meant to do, and anything unsure, is for the owner.

| No. | Group | Why |
| --- | --- | --- |
| 1 | Built | The Physics page says that Kinematic platforms and doors "push dynamic bodies", and Unreal's Set Actor Location moves a kinematic body as a target that pushes, unless Teleport is asked for. **The same page also said, further down, that a scripted move "teleports the body"**, so the page disagreed with itself. This is the commit to look at first: see the note below. |
| 2 | Built | A saved variable like it is already saved as empty, and a reference to a destroyed actor is empty in Unreal. |
| 3 | **Owner** | Both ways are reasonable, and games may rely on either. |
| 4 | Built | Unreal's jump takes the larger of the two upward speeds. |
| 5 | **Owner** | The pages say so, and Unreal's Open Level stops sounds as well unless they are made to persist. Keeping them is a new feature. |
| 6 | Built | The node's own page promises it. |
| 7 | **Owner** | Unreal moves the actor's own shape, and so does Haptic in 2D. In 3D it is not clear which shape is best: see the paragraph. |
| 8 | Built | The events contradict what is on the screen. Unreal also treats very slow walking as standing still. |
| 9 | Built | The voice limit already ranks sounds; the waiting list ignored it. Unreal has no such list. |
| 10 | **Owner** | The page says that the body slides on, so it is documented behavior. |
| 11 | Built | The node's own page says that the ends snap onto the mesh, and Unreal projects them too. |
| 12 | Pages corrected | The engine works, two pages were wrong. |
| 13 | Built | The Rigid Body page promises that a locked axis holds. |
| 14 | **Owner** | Unreal follows the page, but games that let a character go limp rely on what happens today. |
| 15 | Keep | It works as the pages say, and Unreal also puts slow bodies to sleep. |

The rotation-rate commit `ceaca7adb7` is not here: it is taken elsewhere.

### Note on question 1

A script that moves a Kinematic body a little every frame now moves it through the physics step, so it pushes and carries. That also means that a script that uses Set Actor Location as a jump over a short way hits what it meets at the speed of that jump. Measured in 3D: a body set 1 m further into a crate throws the crate at 20 to 33 m a second, where it was pushed gently out before. Unreal does the same, and Teleport is the node for a jump. In 3D anything beyond about 3.3 m in one step is still put there. In 2D the crate was never thrown faster than 4 m a second. The Physics, Set Actor Location and Teleport pages say so now.

If that is unwanted, `12882ff418` can be left out by itself.

| Measured at 60 frames a second | Before | After |
| --- | --- | --- |
| 3D lift at 120 units a second | the crate falls through | carried, never more than 2 units off |
| 3D lift at 300 units a second | falls through | carried |
| 3D door at 120 units a second | passes through the crate | pushes it |
| 2D lift at 300 units a second | crate sinks 50 units in | carried |
| 1000 moved bodies in 3D, one tick | 3.4 ms | 3.9 ms |
| The same with one trace each tick | 3.8 ms | 7.6 ms |

## For the owner

**3. An input let go while the game is paused.** When a player holds a key, the game is paused with Set Game Paused, and the key is let go during the pause, its Released event never runs. A character that stops walking on Released walks on after the pause menu closes. Options: run Released when the pause begins, as Layers Only does today; run it when the game resumes, if the key is no longer held; or keep it, as documented. Unreal clears held keys when input moves to a menu, so Released runs as the pause begins. I recommend that too. A game that expects a held key to carry on through a pause would change.

**5. Change Scene stops every sound.** Music that the Game Instance started stops as well. The pages say so. Options: leave it; or let a sound whose owner stays play on. Unreal stops sounds when a level opens unless they are made to persist. I recommend to leave it now and add a "Persist" setting later, since silence is what games are built around today.

**7. The shape Move Character uses in 3D.** It is always an upright capsule 80 wide and 180 high, whatever the actor's Collider. A box 2 m wide ends 59 units inside a wall, and a small actor stops short of one. In 2D the actor's own Collider is used, and Unreal uses the actor's own shape as well. Options: use the Collider itself, which is exact but catches on step edges that a round capsule glides over; fit a capsule to the Collider, which is smooth but not exact at a box's corners; or keep it, as the page now says. I recommend a fitted capsule in 3D. Every game that uses the node with another size would move differently.

**10. Turning Movement off lets a Dynamic Rigid Body slide on.** The body keeps its speed, while Movement's Speed reads 0. The Movement page describes the sliding. Options: brake the body when Movement is turned off, as Unreal does when it disables movement; let Speed read the real speed; or keep it. I recommend to let Speed read the real speed, which changes no motion.

**14. Set Actor Enable Collision and a limp ragdoll.** The page says that it turns all of an actor's collision off, but the bones of an active Ragdoll still collide. In Unreal they would not, and the body would fall through the floor. Options: follow the page; or say on the page that the bones of a ragdoll keep their collision. I recommend to change the page, because a game that turns a dead character's collision off and lets it go limp would lose the body through the floor.

## Seen while building, not changed

- Save Game fails with "Register spawned reference targets before saving." when a saved variable names a spawned actor without a Save Game component. It cannot be registered without one, so the message asks for something that is not possible.
- A load is refused as not compatible when an Actor Reference field names an actor that the Scene no longer has, for example after an update of the game.
- A body that locks one rotation axis can come to rest on an edge, because it may not turn about that axis to lie flat.
- A Kinematic child that only its parent moves goes the whole way in the first step of a frame with several steps (below 60 frames a second), so a Dynamic body on it is carried less smoothly than on a body that is moved itself.

## Tests, each seen to fail first

| Question | Without the change | Local time |
| --- | --- | --- |
| 1 | 12 cases: the lift has no speed, or the crate sinks in by up to 1305 units; the door ends 207 units inside. Also the one that counts native moves. Not failing before: the Teleport and the Event Physics Tick cases, which guard the new code | 8 to 115 ms each |
| 2 | Save Game does not succeed | 41 ms |
| 4 | the jump reaches 177.5 cm instead of 753.6 | 93 and 109 ms |
| 6 | 16.6 cm a tick are kept, instead of under 1.5 | 15 to 19 ms |
| 8 | 150 samples in 3D and 65 in 2D count as moving at about 0.02 cm a second | 72 and 50 ms |
| 9 | the music is dropped first | 10 ms |
| 11 | the path starts at a height of 150 instead of 20 | 51 ms |
| 12 | passes before as well: the pages were wrong, not the engine | under 0.1 s |
| 13 | three cases are off by 0.056 to 0.069 rad | 8 ms each |

## Checks so far

- `12882ff418`: 97 test files of the runtime and the docs, 1612 passed; type check of the runtime; eslint on the changed files; public hygiene.
- The earlier commits: their own tests, type checks and eslint, all passed.
- **Not run yet on this branch:** the three fixed test files, the type checks of the player and the editor, `pnpm test:tooling`, the chunk cycles and every browser test.

## Still to do

1. The 12 partly checked rows. Found so far, not in a ledger yet: the Collision page is wrong about deleted presets.
2. The open items: a Class that holds only variables, long rumble, the voice limit and memory budget, the reverb scales, the Occlusion switch, clip weights and the other falloff shapes. Lifts and doors moved by a Tween are settled with question 1.
3. The browser test for saves, streaming and Change Scene.
4. The checks named above.
