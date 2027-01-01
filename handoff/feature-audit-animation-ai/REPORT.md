# Audit of animation and Behaviour Trees at run time

**Not for merging.** This file only reports. The real commits are listed below and are taken by their id.

**State: finished, with the fix round and the follow-ups of the independent reviews.** All pages in scope are covered, the plain faults are fixed, and the six leftover items are settled. Three questions need the owner's answer.

Branch: `agent/feature-audit-animation-ai-s12a`, cut from `859684e809`. `origin/main` (`c324aa54f6`) is merged in at `90ed88d081` without a conflict, and all final checks ran after that. Nothing of the gameplay branch is merged in.

**Together with `agent/gameplay-decisions-s12b`:** I merged both on a trial checkout and threw it away. No code conflicts, and all runtime tests pass on the two together (273 files, 3758 cases). Two pages conflict, and in both cases both texts are needed: `docs/scripting/class/move-to.md` (take the gameplay branch's two reasons and this branch's line on 128 agents, "and Play warns once") and `docs/scripting/save-games.md` (take both sentences on what is saved as empty, and "or was spawned without a Save Game component").

Skills used: writing-tests, babylonjs, wait-efficiently.

## Commits

| Commit | What happens now | What its test showed before | Local time |
| --- | --- | --- | --- |
| `7d1f3ab6c5` | Move to warns when a scene already has 128 Nav Agents | No warning; the actor stood still | 21 ms |
| `0d1d60a5d7` | Spring Bones chains with one Wind Seed gust together, as their page says | They drifted apart (0.034 against 0.041) | 22 and 2 ms |
| `bf11ea8187` | Of two playing Animation Graphs on one actor, the last in its list shows and moves it, as the page says | The first one's clip showed | 3 ms |
| `08987fd535` | Test only: the unseen graph still fires its Animation Events | Passed at once | In the case above |
| `9aad0d9421` | Pages: a Play Rate below 0 holds the frame | Page only | |
| `d656ad1a25` | A Timeline Clip with Restore State puts back what the game set while the clip was stopped, or only moved to a position | A lift that was stopped, moved elsewhere and played again jumped back to its first place (2 cases) | 1 and 3 ms |
| `0e6570148c` | A saved variable that names a spawned actor without a Save Game component is saved as empty. Unreal loads such a reference as empty as well. Set Save says at the node why it cannot take one, and the event goes on | The whole save failed and asked for a registration that is not possible | 11 and 6 ms |
| `e4670911ce` | A saved actor attached to such an actor is saved where it stands, without a parent, as one whose parent was destroyed | The whole save failed | 8 ms |
| `3c0febf778` | Page: Attach to Bone with a name the model does not have follows the target's origin, without a warning | Page only | |
| `e42c219b6b` | Page: what happens to keys past the end of a shortened clip | Page only | |
| `a1f69950c3` | A transition released on the middle of a state enters at the side facing the other state, as the page says | The browser test found no such wire: it always went to the top or bottom. The unit test read a snap of 48 and 120 units instead of 20 | 15 and 22 ms |
| `5a4874b92a` | Page: the move of the 129th agent warns | Page only | |

`9856bfbc09` is an earlier state of this report.

## Follow-ups of the second review

I ran each point first. All five held.

| Commit | Point | What happens now | What its test showed before |
| --- | --- | --- | --- |
| `9ab282cd0f` | F1 | An actor whose move failed for want of a place stays where it is when one frees | It walked 2.6 m towards the destination of its move before |
| `3ade0e88e3` | F3 | A field whose actor lost its Save Game component is saved as empty. It warns once for each field, as a variable does | The save succeeded without a word, and the next session refused it |
| `902a06d97b` | F4 | Set Save names an actor that got its component by Add Component in the same event | "Its spawn is not finished" |
| `e436ff2c53` | F5 | A save that failed leaves nothing behind for the next one to warn of | The next save warned of a variable it held whole |
| `048e1585e9` | F2, F6 | The two sentences on the Save games page. A test holds the one on bones | Page only |

**How the two versions of `clearGoneReferences` fit together.** I merged `main` into this branch first (`e9cb1a11aa`), because `main` has the function since batch 19, and the gameplay branch has the very same text. So take this branch's version as a whole, with `liveIdentities`, `trackWorld`, the second argument of `keep` in `clearDataReferences`, and `final.actors`, which replaces `final.actorIds`. It does all that the other one does. The gameplay branch's `7edc175063` (`holdsIdentity`, `register`, `assertIdentityFree`) is in other lines of the same file and goes in beside it. In `docs/scripting/save-games.md` the merge keeps the sentences of both sides.

**Seen, not changed: a save with an actor whose component was added during play.** A load in a new session makes the actor from its Class, which has no Save Game component, and then refuses the whole save ("Actor no longer has a Save Game Component"). That is so on `main` too, for any save with such an actor, also without Set Save. Two ways: the load adds the component to the actor it makes, with its default selection (my recommendation, because then the player's save loads), or the save leaves such an actor out and warns. I built neither.

| Check on `048e1585e9` | Result |
| --- | --- |
| All runtime test files, by path | 270 files, 3611 passed, 31 skipped |
| Navigation, animation graph, object model, animation in the renderer, docs, the three fixed ones | 64 files, 963 passed |
| `pnpm test:tooling` | 315 passed |
| Browser: Save Game (4), movement and navigation | 5 of 5 |
| Types: 6 packages, the player, the editor (4 projects); eslint; hygiene of files, commits and range; chunk cycles | Passed |

## Fix round

The points of the independent review. I ran each one before changing anything, and every one of them held.

| Commit | Point | What happens now | What its test showed before |
| --- | --- | --- | --- |
| `1a3e3af82a` | B1, blocking | Restore State puts an actor with a Kinematic Rigid Body back where it stood. A pose counts as unchanged within what the physics engine rounds it to: 0.05 units, and 0.1 degrees with either sign of the rotation. The test runs the native 3D and 2D engines with physics steps between Set Position, or Stop, and Play | 6 cases failed, in 2D as well: at 109.36 and 10.1 units instead of 0, turned by 32.7 degrees |
| `722f2720d5` | S1 | A Stop of a clip that does not play remembers what was there first | 2 cases: 0 instead of 9 |
| `fba7311900` | S2 | The 129th agent's move fails with a Dynamic Rigid Body too, in the graph's node and in the task | 2 cases: nothing came instead of Failed |
| `41b56845da` | S3 | A load that gives an actor another parent, or none, lets go of its bone | No release was sent |
| `ceacbc63ab` | S4 | The effects of both Spawn Particles nodes, and a spawned actor whose Save Game component was removed, are saved as empty | 3 cases: the next Load Game refused the save |
| `15b75ee575` | S5 | Set Save gives the true reason: no component, spawned in a streamed Scene, spawned in a Scene Layer, or a deferred spawn that is not finished. The page names the streamed Scene and the Scene Layer | All four said "has no Save Game component" |
| `a4d8550239` | S6 | A save warns once for each actor and variable it empties, and for a parent it leaves out | 2 cases: no report |
| `9c8acff19c` | S7 | Both Tick Mode pages say that the actor changes to another graph that plays | Page only; a test ran it already |
| `7716a503e6` | Note | No object for the wind's time on each tick | |
| `2164818e4e` | Note | The browser test waits until the states stand still, by Playwright's own check of two frames, before it drags and before it drops | |

**S3, what is missing:** the game cannot know where a bone is. Only the renderer poses skeletons, and it sends no bone back but for a Ragdoll that starts. To save an actor in the hand where it is drawn, a save would have to ask the renderer and wait for its answer. The Save games page now says that such an actor is saved at its holder's place.

**Note on Set Position called every tick:** what this clip keeps to compare are numbers in one object it reuses, and values that are one number, text or switch. Only a color or vector of a component that really changed is copied. Poses and plain values make no new object.

Checks on `2164818e4e`, with `main` unchanged since the last merge:

| Check | Result |
| --- | --- |
| All runtime test files, by path | 270 files, 3594 passed, 31 skipped |
| Navigation, animation graph, object model, animation in the renderer, docs, the three fixed ones | 64 files, 963 passed |
| `pnpm test:tooling` | 315 passed |
| Browser: Animation Graph Preview, movement and navigation, Save Game (4), Timeline proxies (4) | 10 of 10 |
| Types: 7 packages, the player, the editor (4 projects); eslint; hygiene of files, commits and range; chunk cycles | Passed |

## Ledger

"Run" means a running game or graph that I stepped and read, beside the tests that exist.

| Pages | What was run | Result |
| --- | --- | --- |
| `docs/scripting/behaviour-tree/`: composites, Wait, Succeed, Fail, Loop, Cooldown, Time Limit, Blackboard Is Set, Compare Blackboard Value, Set Blackboard (task and service) | Run at 60 updates a second and at 0.3 s: order, results, loop counts, cooldown and time limit to the tick, all abort modes and nested ones, comparisons by type, service intervals with and without deviation | Hold |
| The same folder: Play Animation, Play Sound, Rotate to Face | Run in a game: who shows the actor meanwhile, loops, volume limit, turning in 3D and 2D, a target right above | Hold |
| The same folder: Move to, Move to Blackboard Key | Looked at only, as asked | The pages are corrected on the gameplay branch |
| Events and nodes of custom tasks, decorators and services; Get and Set Blackboard Value | Run: first Finish Execute counts, On Abort, no answer counts as true, writes before the first update | Hold. Inherited events are fixed on the gameplay branch |
| `docs/ai/`, Nav Agent | Run: islands, blockers, reach, stopping places, the 129th agent | One fault fixed |
| `docs/assets/behaviour-tree.md`, `blackboard.md`, the editor part of the guide | Walked in the editor: keys, refused names, types, Add Node, menus, the root, Delete key and menu Delete, wrapping, reordering, changing the Class, two nodes at once, decorators, services, Format, deleting a used key, Compiler Results | Hold |
| `docs/scripting/animation/`, 35 pages of graph logic: players, blends, slots, states, times, events, cached poses, additive, Blend Spaces | Run in stepped graphs: rates 0, 1 and 2, start times, exit times, weights, limits and values that are no numbers, slots with every kind of blend, loops and stops | Hold, but for the Play Rate below 0 (page) |
| The same folder, the other 6 pages, on bones: Transform Bone, Look at, Two Bone IK, Foot Placement, Spring Bones, Layered Blend per Bone | Run on a skeleton in a headless engine: slopes up to 78 degrees, limits, spaces, springs at 30 to 240 frames a second, colliders, teleports | One fault fixed (wind) |
| Animation Graph component; tick modes, Jump to State, Get Current State, slots, variables | Run in a game: two graphs, the state before the first update, wrong and empty targets, unknown names | One fault fixed |
| Root motion (`docs/assets/animation.md`) | Run at 20, 60 and 144 frames a second: distance for each pass, rate, end, actor turned and scaled, parent, Movement on the ground, in the air and into a wall | Hold |
| Attach to Bone, Detach Actor, Attach Actor, Spawn Particles Attached, Get and Set Sprite Flip, Skeleton sockets | Run, and by their tests on real skeletons | Hold; one page more exact |
| `docs/assets/animation-graph.md`, editor part | Walked: windows, states, transitions, Both Ways, aliases, copies, taken names, state graphs, Animation Object, Preview Values, Compiler Results | One fault fixed (transition side) |
| `docs/assets/animation.md`, `blend-space.md`, `sprite-blend-space.md`, `sprite-animation.md`, `skeleton.md`, their editors | By their tests and four browser tests; not walked by hand | Hold |
| `docs/assets/timeline.md`, `timeline-clip.md`, `docs/scenes/timeline.md` and 23 clip nodes, in the game | Run: Auto Play after Begin Play, values seen in the same tick, parents, pause, half speed, rates, Once, Loop and Ping Pong both ways in steps of 1/60 and 0.7 s, event keys, a turn of 720 degrees, tracks on lights, materials, shadows, sounds and visibility, muted and missing ones. Proxies by their tests | One fault fixed (Restore State) |
| The same three, editor part | Walked: clips, tracks, keys, values between keys, stepping from key to key, length, playing, the Inspector at the playhead. The rest by 19 test files and a browser test | Hold; one page more exact |
| 33 Tween nodes | Each kind run in one game: start, middle, end, Completed in the last tick, World space under a moving parent, limits, refused targets, times and values. The variable and Layer Camera ones by their tests | Hold |

## The six leftover items

1. **Save Game and a spawned actor without a Save Game component:** fixed (`0e6570148c`, `e4670911ce`).
2. **A load after the level changed:** first question below.
3. **A body with one rotation axis locked can rest on an edge:** it may not turn about that axis to lie flat. That follows from the lock, and the Rigid Body page says that the body never turns about a locked axis. No change.
4. **A Kinematic child that only its parent moves:** fixed on the gameplay branch where the parent has a Kinematic body. With a parent without one, the child still goes the whole way in the first step of a slow frame, so what stands on it is carried less smoothly below 60 frames a second. A fix needs that branch's code, so it belongs there; no page says otherwise.
5. **A Call to a deleted custom event is reported only when something runs it:** Unreal leaves out nodes that nothing runs, too. The page is corrected on the gameplay branch. No change.
6. **A Scene named only in the text of an Execute Script is not packed:** as documented, and Unreal does not pack what only a text names either. No change.

## Questions for the owner

**Loading a save after the level changed.** An update of the game that removes something a save names makes that save unusable. Load Game refuses it whole, its fields included, in each of these cases: a saved actor was deleted from the level; its Save Game component was removed; a saved variable or an Actor Reference field names a deleted actor; a saved variable names a deleted component; a saved actor was attached to a deleted one. A deleted variable, or a deleted component with saved values, is already skipped with a warning, and the rest loads. Options: skip these cases too, each with a warning, and leave such references empty, as Unreal does with a reference to an actor that is gone; or keep refusing, so that a game never runs with half a save. I recommend to skip them. Tests hold the refusal today, so it was meant that way.

**Menus with a Timeline Clip in a paused game.** A Scene Layer with Tick on Pause keeps its events, Delays, Tweens and sounds while the game is paused, but its Timeline Clips and its animations hold. The pages say so. In Unreal the animations of a menu play on in a pause. Options: let the Timeline Clips and animations of what ticks on pause play on; or keep it. I recommend to let them play: a pause menu cannot slide in with a clip today, though it can with a Tween.

**Playing an animation backwards.** A Play Rate below 0 holds the frame, and a slot animation started that way never ends by itself. In Unreal it plays backwards. Options: play backwards, which touches the players, Blend Spaces, slots, Animation Events and root motion; or leave it, as the pages now say. I recommend to leave it until a game asks for it.

## Seen, not changed

- A Loop clip that is reversed from its very start calls On Looped at once. In Unreal it goes to the end without a call.
- Attach to Bone with a wrong name gives no warning. The renderer finds the bone, not the game, so a warning would need a message back.
- Compiler Results says "compiles cleanly" after an edit removed the last problem, also when an undo brings the problem back. The next Compile lists it. All graphs work this way.
- Two states can be given one name; Compile reports it as an error. A variable's taken name is refused at once.

## Checks

All after the merge of `main`. The last commit (`5a4874b92a`) changes one page only and was checked with the page tests.

| Check | Result |
| --- | --- |
| All runtime test files, by path | 269 files, 3580 passed, 31 skipped |
| Animation graph, navigation, graph canvas, object model, animation in the renderer, by path | 123 files, 2290 passed |
| Changed tests, the three fixed ones, docs, player, animation and Timeline editors, FeatureTest gate | 59 files, 1081 passed, 1 skipped |
| `pnpm test:tooling` | 315 passed |
| Browser: Animation Graph Preview, Animation Events, Blend Space, Sprite Blend Space, Timeline proxies, watching trees and graphs, movement and navigation | 12 of 12 |
| Types: 8 packages, the player, the editor (4 projects) | Passed |
| eslint on all changed files | No errors |
| Public hygiene: files, commits and range | No violations |
| Chunk import cycles | None |

## Not done

- Nothing here was judged by exact pixels: how a blended pose, a cloth-like chain or a crossfaded sprite looks on a graphics card is not checked.
- Touch gestures of the graph and Timeline editors were not tried on a touch screen.
- Import and retargeting were taken from their tests, not tried with new model files.
