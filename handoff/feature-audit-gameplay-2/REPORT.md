# Audit of the gameplay systems, continued

**Not for merging.** This file only reports. The real commits are listed below and are taken by their id.

**State: finished.** The fifteen questions are sorted and the plain faults among them built. The twelve partly checked rows were run, the open items were tried, and the browser test passes in Play and in a Preview Build. Five answers are needed from the owner.

**Look at `12882ff418` first** (question 1). It changes how every Kinematic body that a script moves acts, and the engine's own page said both things. It can be left out by itself: it reverts without a conflict, and the runtime still type checks.

Base: the branch of batch 17 (`875268be09`). `origin/main` (`859684e809`) was merged in at `9e74584e1c`, and all final checks ran on that. Move To is as on `main`: nothing here touches how it arrives.

Skills used: writing-tests, babylonjs, wait-efficiently.

## Commits

In order. `9e74584e1c` is the merge of `main`.

| Commit | For | What changed |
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
| `b4b87576c8` | Spring Arm row | The arm trails a moving actor as far at every frame rate |
| `91ec06f729` | Collision row | Page: what a collider keeps when its preset is deleted |
| `866a08a64d` | open item | A Class without an event of its own works in the game |
| `90a47459bb` | open item | A rumble asked for more than 5 seconds vibrates for 5, instead of not at all |
| `c93174ebad` | browser test | Load Game brings back an actor that a script destroyed just before, and Save Game leaves such an actor out |
| `51987d6876` | browser test | The test itself |
| `7d50d0e0c5` | Scenes and Scene rows | Pages: the Water section of the Scene Settings |
| `a2ee0abb5c` | Events row | Page: Event On Portal Traveled, and what deleting a custom event removes |
| `37de9806d3` | with `866a08a64d` | Reference page only. Take it together with that commit, or a tooling test fails |
| `aa82279f76` | with `866a08a64d` | A test of a real export of such a Class |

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

**10. Turning Movement off lets a Dynamic Rigid Body slide on.** The body keeps its speed, while Movement's Speed reads 0. The Movement page describes the sliding. Measured from 500 units a second: with a Friction of 0.5 it slides 262 units in one second, and with a Friction of 0 it goes on without end, while letting go of the input stops it within 44 units. Options: brake the body when Movement is turned off, as Unreal does when it disables movement; let Speed read the real speed; or keep it. I recommend to let Speed read the real speed, which changes no motion.

**14. Set Actor Enable Collision and a limp ragdoll.** The page says that it turns all of an actor's collision off, but the bones of an active Ragdoll still collide. In Unreal they would not, and the body would fall through the floor. Options: follow the page; or say on the page that the bones of a ragdoll keep their collision. I recommend to change the page, because a game that turns a dead character's collision off and lets it go limp would lose the body through the floor.

## The most important finds beyond the questions

**A Class without an event of its own did nothing in the game** (`866a08a64d`). A new Class starts with greyed-out events. Deleting those, which is natural for a Class that only holds data or marks a place, or for a child Class that adds nothing, made the Class ship nothing at all. Its placed actors then ran none of their parent's events and had no variables, and it could not be spawned or created. Tried in a compiled game, in a real export and, through the browser test, in Play and a Preview Build. Subsystems, Game Instances, Switchers and Classes with components had each been given an exception before; now there is one rule.

**Load Game could lose an actor for good** (`c93174ebad`). If a script waited for something, then destroyed an actor and loaded at once, the load restored the actor that was about to go, and it vanished a frame later. Saving at that point stored it as alive. Found by the browser test.

## Ledger: the twelve rows that were partly checked

Each was run now, in the running game, in the editor in a browser, or by a test that runs it. "Holds" means that nothing had to change.

| Page | What was run | Result |
| --- | --- | --- |
| Collision | Presets (default, overlap, ignore, unset, deleted, Custom); a script's write switches to Custom; Kinematic into Static and Kinematic; Movement's capsule and hits; which triggers need a body; a trace beside a moving body (16.7 units ahead at most at 1000 a second, one step). In the editor: layers added, renamed by Enter and by leaving, blank and taken names refused, 32 at most, the last preset cannot go. By tests: event flags, Draw Debug, a layer without physics | **Page corrected** (deleted preset, both masks). The rest holds |
| Collider | Smaller friction and larger restitution win; a Collider under a moved, scaled or turned component; beside a Mesh with and without collision. In the editor: dashed outline, the warning without a body, the refit to a 150 unit Mesh for all four shapes. By tests: Sprite Collision, 2D light, navigation | Holds |
| Physics Constraint | Both frame rotations in 3D and 2D; a duplicated pair joins its copies and one copied alone keeps its target; Set Connected Actor in the running game | Holds |
| Water Buoyancy | Removal volume, disabled volume, disabled water, beside the volume, and Movement on the same actor | Holds |
| Spring Arm | Furthest lag; lag behind a standing and a moving actor at 15 to 240 frames a second and with uneven frames; through a Portal | **Fault fixed**: 35 units behind at 15 frames a second and 49 at 240, now 50 at each |
| Set Gamepad Rumble | The browser's limit, read in Chromium's source: past 5 seconds it plays nothing | **Fault fixed**, page says 5 seconds |
| Save Games | The settings page, without and with a definition; saving, loading, the level to come back to, and deleting, in a browser | **Fault fixed** (an actor destroyed just before) |
| Events | The Add Event menu, custom events, taken names, copy, duplicate and its notice, rename on the graph and in the list with the Call following, deleting; the whole table against the events each Class offers | **Page corrected** twice |
| Scenes | The toolbar's keys but Drop's, its menus and popups, looking around, zooming and flying in 3D, framing, renaming, the FPS readout, Reset Editor Camera, the Scene Modes, Game Camera without a Default Camera, a new empty Scene, the question about unsaved changes | **Page corrected** (Water) |
| Save Game asset | The 19 field types it offers, renaming, refused names and their reasons, duplicate, remove, Map, project default, a linked Data Definition | Holds |
| Scene asset | A new Scene's settings and every section of the Scene Settings | **Page corrected** (Water) |
| Event Tick | Tick Interval with five actors for 20 seconds at even, slow (7 a second) and uneven frames and at half speed | Holds |

## Ledger: what was still open

| Item | Result |
| --- | --- |
| A Class that holds only variables | Fault fixed, see above |
| Lifts and doors moved by a Tween | The same fault as question 1, fixed with it and tested |
| Rumble longer than the browser allows | Fault fixed |
| Voice limit | Holds. The order in which sounds go was run with thirteen sounds at a limit of eight, and a silent newcomer does not start |
| Memory budget | Holds, by the tests that fill and exceed it |
| Reverb scales | Hold, by the test that sets 2, 0.5 and 0. The sound itself was not judged by ear |
| Occlusion switch | Holds, by its test |
| Clip weights | Hold: weights 1, 3, 0 and 6 gave 9.5, 31.3, 0 and 59.1 percent of 4000 plays |
| Other falloff shapes | Hold: all four and Custom measured at eleven distances. Exponential lies between Linear and Inverse at each |
| Browser test for saves, streaming and Change Scene | Written again and passing. Play and Preview Build give the same transcript, on a fresh start and on a second one that comes back to its save |

## Seen while building, not changed

- Save Game fails with "Register spawned reference targets before saving." when a saved variable names a spawned actor without a Save Game component. It cannot be registered without one, so the message asks for something that is not possible.
- A load is refused as not compatible when an Actor Reference field names an actor that the Scene no longer has, for example after an update of the game.
- A body that locks one rotation axis can come to rest on an edge, because it may not turn about that axis to lie flat.
- A Kinematic child that only its parent moves goes the whole way in the first step of a frame with several steps (below 60 frames a second), so what stands on it is carried less smoothly.
- A Call to a deleted custom event is reported only when something runs it. The page says so now.
- A Scene named only in the text of an Execute Script is not packed with the game. That is as documented for references; the browser test keeps such references in variables.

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
| Spring Arm | 35.2, 45.9, 49.0 and 43.7 units instead of 50. The Portal case passes before; it fails by 902 units when the new state is not carried through | 1 to 14 ms |
| Class without events | one of four expected lines; the export ships neither Class | 48 and 2 ms |
| Rumble | 60 seconds are asked for, not 5 | 2 ms |
| Save and load after a destroy | no door instead of one | 48 ms |
| Browser test | the saved gem was missing before `c93174ebad` | 22.6 s, limit 240 s |

## Existing tests that were changed

- `physics-deferred-placement.test.ts`: a moved Kinematic body is now sent and no longer placed, so the test counts that. Its random scripts compare which overlaps are open once bodies rest, and no longer each event, because an overlap can end one step later than when a query placed the body in between.
- `spring-arm.test.ts` and `snapshot-assign-in-place.test.ts`: five expected numbers assumed an actor that jumps to its new place, and now assume one that moves there.
- `script-compiler.test.ts`: three tests that expected nothing from an empty Class now expect it to ship, or use an empty Scene script. One was removed: it checked the cache of the rule that is gone.

## Checks

On `aa82279f76`, the last real commit: 27 test files with every changed one and the three fixed ones, 807 passed and 8 skipped; type checks of the editor (all four parts); eslint on all changed files; `pnpm test:tooling`, 315 passed; public hygiene of the files, the range and the commit messages.

On `a2ee0abb5c`, which differs from it by one reference page and one test: 149 test files around physics, Movement, saves, audio, Classes and exports, 2629 passed and 20 skipped; type checks of core, physics, runtime, render and the player; no chunk import cycles; six browser tests (this one, saves in Play, Preview Build and an export, save authoring, streaming), all passed.

Two tests of `play-session-controls.test.ts` failed on the old base without any change of mine, and pass since `main` was merged.

## Not done

- Nothing ran on a phone or tablet, in Safari or in Firefox, and no real gamepad was used.
- Of the Scenes guide: the Drop key, panning and box selection in 2D, touch gestures and the narrow toolbar.
- The editor statements were walked by hand in one browser run; they are not kept as tests.
- Question 7 was not tried out as a build. The paragraph rests on the audit's measurement and on reading the character controller.
