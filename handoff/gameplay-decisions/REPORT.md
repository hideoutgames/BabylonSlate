# Gameplay decisions: the review's points and the owner's answers

**Not for merging.** This file only reports. The real commits are listed below.

**State: finished, with the fix round of the independent review.** All points of the review, the owner's five answers and the Move To pages are done. One new question for the owner is at the end.

Branch: `agent/gameplay-decisions-s12b`, cut from `aa82279f76`. `origin/main` (`c324aa54f6`) is merged in at `ea6d3c9ccd`, with one conflict, in `.agents/reference/architecture/physics.md`, where both sides had added to neighboring paragraphs; both are kept. All final checks ran after that merge. The earlier gameplay branch is untouched.

Skills used: writing-tests, babylonjs, wait-efficiently.

## Look at these first

- `9a1e3fecfd` changes what Movement is solved against: where the Kinematic bodies will be after the step, not where they were. It touches every character near a moving body.
- `769f36d383` changes how a 3D actor with one capsule Collider moves with Move Character, without anyone setting the new pin. That is what the answer asks for, but a project with such an actor sees it at once.
- `1871559174` corrects `2f68cab7c0`. Take the two together. The complete run of the runtime tests after the merge showed that a Task with only a Global Event also failed at once, though that event can finish it.

## A. Moving Kinematic bodies

| Commit | Points | What happens now | What its tests showed before |
| --- | --- | --- | --- |
| `8d108b2912` | 1 (blocking) | A body moved and turned Dynamic in the same event falls from its new place, in 3D and 2D, whether Set Motion Type or the component's variable turns it, after a trace and in a slow frame | 8 cases failed: the body fell from the old place |
| `6be4985192` | 2, 3 | The steps of a slow frame write the part-way pose to the moved actor, so its children compose from it. No goals for children any more. This is the one change that was asked for | A door on a lift drifted further with every write between steps. A trigger told 20 overlap events instead of 8 |
| `7f18091fd9` | 4, 6 | One limit for both physics engines, in one place, each step judged alone: 200 meters or 15 turns per second. It does not depend on the Physics Rate | 5 cases failed: a 2D platform set back 20 m swept the whole way and dragged along what it met |
| `9a1e3fecfd` | 5 | A character stands on a rising or sinking lift at its usual gap of 1 unit, at every frame rate | It stood up to 9 units too deep, or 6 too high. The old lift test allowed 6 units; it now allows none beyond the gap |
| `d3a21e9b08` | 7 | Pages. A test holds what Get Physics Linear Velocity says of a moved Kinematic body | The test passed before as well: the page was wrong, not the engine |
| `436d4cbebf` | found on the way | A 3D body turned by 3 to 40 degrees in one step turns all of it | It stopped up to 0.8 degrees short, and the actor kept that |
| `22806ff12e` | 8 | A Teleport checkbox, off by default, on Set Actor Location, Rotation and Transform, Set Actor World Location and World Rotation, Add Actor World and Local Offset, and Add Actor Local and World Rotation | 9 node cases and 22 cases in a running game failed: there was no such pin |
| `4af5026324` | after the merge | `main` had changed Portals meanwhile. Tests hold that a Kinematic body moved by a script goes through a Portal at 30, 60, 90 and 144 frames a second, and passes it by with Teleport on. The page says so | Passed at once |

The tests that point 9 asks for are in `kinematic-moves.test.ts`: motion type changed after a move, a write between shared steps to a lift with children, a trigger under a moved body at 20 and 30 frames a second, a jump past the limit in 3D and 2D, a crate asleep on a lift, a character's height on a lift, and a pause. The random test in `physics-deferred-placement.test.ts` compares every overlap event again.

Cost: see [Fix round](#fix-round), which brought it down and corrects what stood here.

## B. The five other points

| Commit | What happens now | What its tests showed before |
| --- | --- | --- |
| `9acfb992a2` | The Scenes page no longer gives a Scene a Water Blend Distance | Page only |
| `2f68cab7c0`, `1871559174` | A Task with neither On Activate nor On Tick fails at once, with no event, greyed-out ones, only On Abort or only functions. One with a Global Event keeps running. Found on the way: a Task, Decorator or Service based on another Class of the project ran none of the events it inherits, and now does, a Task its Global Events too | Such a Task ran for good. The child Classes logged nothing |
| `5054c66e26` | A sound dropped from the waiting ones takes its volume, pitch and stop along | Those stayed and pushed the waiting music out |
| `7edc175063` | A replacement can take the Persistent ID of an actor destroyed in the same run | The node refused it as a duplicate |
| `ef6583407c` | A character that a Teleport puts into the air cannot jump there | 12 cases failed: it jumped in the air. Judged by Unreal, whose TeleportTo looks for the floor again at the new place, with or without a reset of the velocity |

## C. The owner's answers

| Commit | Answer | What happens now | What its tests showed before |
| --- | --- | --- | --- |
| `660e592c49` | 3 | Released runs once for every input held as Set Game Paused begins, in the objects that the pause stops. Objects that tick on pause hear nothing extra. An input still held when the game goes on counts there only once it is pressed again, as after Layers Only | 4 cases failed: Released never ran |
| `765c11b0bb` | 5 | A sound plays on through Change Scene when its owner stays. The [Audio page](../../docs/audio/index.md) has a table of owners. The game decides it, not the player around it, so Play, Preview Build and export do the same | All sounds stopped. The browser test now also checks it in Play and in a Preview Build |
| `769f36d383` | 7 | The Collider pin. A trigger does not count as a capsule Collider. A Collider that is no capsule, is a trigger or belongs to another actor counts as none and warns once. The actor also takes its layer and responses from the Collider it moves as | 8 of 11 cases failed: always the fixed capsule |
| `239f024e01` | 10 | Speed, Velocity and Is Moving read the sliding body's speed. No motion changes | 4 cases failed: 0 at 500 units a second |
| `ec03defb8d` | 14 | The bones of an active Ragdoll lose and regain their collision with the actor. Both pages say that the limp body then falls through the floor | 3 cases failed: the body lay on the floor |

With several capsule Colliders and none in the pin, Move Character uses the fixed capsule: none of them is the only one. The page says so.

## D. The Move To pages

`5b041eaa20`, no code. Each statement was tried in a running game: on a flat floor, under and over a second floor, with destinations 100 to 460 units up and 340 to 430 beside the mesh, with a falling body, and with several speeds and radii. Wrong or missing before:

- The graph's Move to counts the distance seen from above only. An actor under a destination on another floor succeeds at once, even without a route there, and a falling one succeeds in the air.
- The Behaviour Tree's task counts the height too. An actor under a destination on another floor keeps running. A falling body arrives once it is within the Nav Agent's Height of the ground, or within Accept Radius if that is larger: with a Height of 200 it arrived 192 units up, with 100 at 95, and with an Accept Radius of 250 at 245.
- The reach of 400 units is about 400. It was between 400 and 460, by direction.
- An actor near the mesh is set onto it: within about 400 units along the ground and 300 up or down. The pages said only that it must stand on it.
- An actor with a Dynamic Rigid Body does not fail for being off the mesh. It sets out once it has fallen near enough.
- Without a NavMesh, Move to does not do nothing, as the Navigation page said: On Finished runs with Failed.

The rest of the pages holds, the resting places before and after the destination included.

## Fix round

The points of the independent review. I ran each one before changing anything, and every one of them held, S4 as well.

| Commit | Point | What happens now | What its tests showed before |
| --- | --- | --- | --- |
| `52d7cef3c6` | B1, blocking | In 2D only what the physics engine holds counts for the speed limit: x, y and the angle in the plane. The carry and push tests run with a Z-Order of 1000 and 10, turned by 180 degrees, and both | 14 of 20 cases failed: the body had no speed, the crate stayed 58 units behind, the door went 123 units into the crate |
| `57b4e9f92e` | B2, blocking | Between the steps of a slow frame the actor keeps its Z-Order and its yaw | A write between two steps left it at a depth of -3.3 instead of -10, and facing the other way |
| `cf253782cf` | S1 | A write between two steps replaces only the axis, or the turn, that it changes. The rest of the way goes on. The test asserts the speed at 20, 60 and 144 frames a second | 1 m a second instead of 3 at 20 frames a second |
| `162e2480c2` | S3 | A moved body looks ahead only for a character that walks and can meet it in this step. A Movement that is off, or whose actor a ragdoll holds, counts for nothing | 10 cases failed: every moved body looked ahead |
| `6761af8950` | S2 | Places, origins, shares and lists are kept and used again. A test with `allocatedBytesPerCall` compares a near with a far character, and three shared steps with three frames | A near character added 555 bytes for each body and step, now 2. Three shared steps took 10.4 KB, now 5.2 |
| `dc8ffbfa66` | S4 | It did overshoot. A body that On Landed moves stops where it was moved to | 2 of 5 cases in 3D went 2 m instead of 1, and 3 instead of 1.5 |
| `a4466c5b0d` | S5 | Coyote Time and the ground are lost only when the location changed by more than 0.1 units | 6 cases failed: no jump over the edge at all |
| `7c33249972` | S6 | Such a sound waits for the collection at the end of the frame that changes the Scene, which decides whether the object itself stays. The table on the page and the test are corrected | The sounds of the objects the Game Instance holds stopped |
| `3baa7186ab` | S7 | Both pages. A test holds what Event Physics Tick reads | Page only |
| `07d42d3561` | Note | A body that turns Dynamic in the step that turns it falls in that step | It was put back once after the step |
| `77b84d676f` | Note | The capsules of an actor are looked for once, until one of its components changes | 10 times for 5 moves |
| `71a6ed3873` | Found by the experiment | See below | 8 of 24 cases failed: the crate stayed up to 297 units behind in 4 seconds |
| `af0c9f2e81` | Found by the experiment | See below | Page only |

Two small follow-ups: `ff9ab79ef6` (I had pushed `162e2480c2` before I saw that three tests of Movement needed one more stand-in function) and `cfae322967`.

### The experiments

- **A stack or a joint on a lift.** Stacks of 1, 5 and 8 crates and fixed, hinge and distance joints do the same with and without a character near, up and down and sideways. But **one real fault showed**: in 3D a lift that moves sideways did not carry a crate while a character was near, and neither while any script made a trace each tick, which is far more common. Havok finds a moved body in its queries only after the body left its world and came back, and that drops the contacts and with them the grip. Now a stand-in body of the same shape is put there for the queries, and the lift itself keeps its contacts. A Teleport still takes the lift out and in.
- **A character on a fast lift.** Going up it stays on at up to 60 m a second. At 80 the lift passes through it. Going down it stays on up to its Ground Snap Distance in each physics step, which is 600 units a second by default, and then falls after the lift. Unreal Engine keeps it on at any speed. The page now names the limit.

### Cost

Time of one physics step with 500 moved platforms, middle value of 300 steps:

| | 3D before | 3D now | 2D before | 2D now |
| --- | --- | --- | --- | --- |
| No character | 1.75 ms | 1.66 ms | 1.70 ms | 1.60 ms |
| One idle character far away | 3.80 ms | 1.72 ms | 2.25 ms | 1.72 ms |
| One idle character near | 3.93 ms | 1.81 ms | 2.27 ms | 2.3 ms |
| All 500 within reach of a character | 3.9 ms | 3.0 ms | 2.3 ms | 2.3 ms |

My earlier sentence that nothing was measurable in 2D was wrong. What is left in 2D comes from the one pass over the world that Rapier needs before its queries.

Memory for each body and frame, engine included, in 3D (one step; one step with a character near; three steps with one): 1.7, 3.3 and 12.7 KB before, 1.5, 2.2 and 5.9 KB now. `main` takes 1.2 KB for one step and 2.9 for three.

### What I saw and did not change

- **Set Physics Linear Velocity or Add Impulse in the same Movement event as Set Motion Type** is lost in 3D, when the body was moved in that step. Havok holds on to a target until its next step, whatever one does short of making the body anew.
- **At frame rates above the Physics Rate** the steps get two and three frames of movement in turn, so a lift moved in Event Tick changes its speed from step to step. At 144 frames a second a crate on a lift that moves sideways slips by 8 units in 3D and 39 in 2D within four seconds. Giving each step the place the lift had at the step's own time would end that. I did not build it.
- A parented body that a script moves in a slow frame still makes a few objects, to work out its place under its parent.

### Merging

The branch is not merged with the new `main` (39 commits since the last merge), because the round did not ask for it. **A trial merge with `main` has conflicts** in `audio.md` of the architecture reference, `docs/ai/behaviour-trees.md`, `docs/scripting/class/teleport.md`, `docs/scripting/events.md`, `e2e/save-stream-change-scene.spec.ts`, `havok-backend.ts`, `audio-service.ts` and its test, `movement-native-walk.test.ts`, `runtime-host-physics.ts` and `script-physics-members.test.ts`. With the animation branch the conflicts are `docs/scripting/class/move-to.md` and `docs/scripting/save-games.md`. I can do the merge when you say so.

### Checks on `cfae322967`

| Check | Result |
| --- | --- |
| All runtime test files, by path | 274 files, 3843 passed, 31 skipped |
| All of physics, object model, scripting nodes, input, navigation and core, docs, the three fixed ones | 298 files, 4508 passed, 8 skipped |
| `pnpm test:tooling` | 315 passed |
| Browser: change of Scene with sounds, navigation, slopes (2), physics timings, ragdoll, Portals (3) | 9 of 9 |
| Types: physics, object model, runtime, core, the player, the editor (4 projects); eslint; hygiene of files, commits and range; chunk cycles | Passed |

The slowest new test is the one of the allocations with 1.8 s here. It has a limit of 60 s. The others take 5 to 110 ms. Skills used: `writing-tests`, `babylonjs`, `wait-efficiently`.

## Checks

All after the merge of `main`, on the final code.

| Check | Result |
| --- | --- |
| All runtime test files, by path | 273 files, 3750 passed, 31 skipped |
| Physics, scripting nodes, input, object model and docs, by path | 145 files, 2116 passed, 8 skipped |
| Audio, player, Play, FeatureTest gate and Code editor, by path | 90 files, 1873 passed, 14 skipped |
| Every changed test file with the three fixed ones | 39 files, 1231 passed, 20 skipped |
| `pnpm test:tooling` | 315 passed |
| Browser: save and Change Scene, movement and navigation, slopes, physics, ragdoll, portal | 9 of 9 |
| Types: 9 packages, the player, the editor (4 projects) | Passed |
| eslint on all changed files | Passed |
| Public hygiene: files, commits and range | No violations |
| Chunk import cycles | None |

The skipped cases are skipped on `main` as well. The slowest new test case takes 0.13 s here (Move Character in 2D, the first in its file to load that engine); most take 5 to 50 ms, so none needs a limit of its own. The browser test waits for what the engine reports (sounds playing, sounds waiting). The unit tests step the game themselves and wait for nothing.

## Not changed

- A character on a lift is drawn up to one step behind it on a screen faster than the Physics Rate, since characters are smoothed between steps and Kinematic bodies are not.
- A Kinematic body attached to a moved actor that has no Kinematic body of its own still goes the whole way in the first step of a slow frame. This is one of the leftover items of the animation audit and is judged there.
- The component nodes Set World Transform and Set Relative Transform have no Teleport checkbox. In Unreal they do.
- A Kinematic body that sweeps past a trigger ends the overlap one step late, and a gap of a single step between two overlaps can go untold.
- In 2D, and along a turn, a body thinner than the way of one step can be passed without contact.

## Question for the owner

**Volumes over a Change Scene.** Set Channel Volume and Set Global Volume last until the Scene changes; then every channel is back at the volume of the Audio Mixer, as before. Now that the Game Instance's music plays on, it jumps to that volume in the middle of a tune, for example when the player had turned the music down in the options menu, until the game sets the volume again. The Audio page says so. Options: keep the volumes that scripts set until the game ends, as a player's options would expect; keep them only for the sounds that play on; or leave it and let each game set them again after a Change Scene. I recommend to keep them until the game ends. A game that relies on the reset would have to set its volumes back itself.
