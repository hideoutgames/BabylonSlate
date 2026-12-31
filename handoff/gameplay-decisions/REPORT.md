# Gameplay decisions: the review's points and the owner's answers

**Not for merging.** This file only reports. The real commits are listed below.

**State: finished.** All points of the review, the owner's five answers and the Move To pages are done. One new question for the owner is at the end.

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

Cost: looking ahead takes about 4 microseconds for each moved body and step in 3D. With 500 moved bodies a step went from 1.8 to 3.6 ms. In 2D nothing was measurable.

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
