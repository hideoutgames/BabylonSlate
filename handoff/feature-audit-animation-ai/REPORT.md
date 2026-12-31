# Audit of animation and Behaviour Trees at run time

**Not for merging.** This file only reports. The real commits are listed below and are taken by their id.

**State: in progress.** The round on the gameplay decisions came in between and is reported on its own branch. The nodes of the Animation Graph and of Behaviour Trees, navigation, Timelines and Tweens are run. Open: the editor's own statements, a few pages around Models and Sprites, and the final checks.

Base: `origin/main` (`859684e809`). Nothing of the gameplay branch is merged in.

Skills used: writing-tests, babylonjs, wait-efficiently.

## Commits so far

| Commit | What happens now | What its test showed before |
| --- | --- | --- |
| `7d1f3ab6c5` | Move to warns when a scene already has 128 Nav Agents | No warning; the actor stood still |
| `0d1d60a5d7` | Spring Bones chains with one Wind Seed gust together, as their page says | They drifted apart (0.034 against 0.041) |
| `bf11ea8187` | Of two playing Animation Graphs on one actor, the last in its list shows, as the page says | The first one's clip showed |
| `08987fd535` | Test only: the unseen graph still fires its Animation Events | Passed at once |
| `9aad0d9421` | Pages: a Play Rate below 0 holds the frame | Page only |
| `d656ad1a25` | A Timeline Clip with Restore State puts back what the game set while the clip was stopped | A lift that was stopped, moved elsewhere and played again jumped back to its first place |
| `0e6570148c` | A saved variable that names a spawned actor without a Save Game component is saved as empty, as Unreal loads such a reference. Set Save says at the node why it cannot take one | The whole save failed and asked for a registration that is not possible |
| `e4670911ce` | A saved actor attached to such an actor is saved where it stands, without a parent | The whole save failed |

## Ledger so far

| Pages | What was run | Result |
| --- | --- | --- |
| `docs/scripting/behaviour-tree/` (all but Move to) | Every statement in a stepped tree or a running game: waits, loops, cooldowns, time limits, aborts, services, Blackboard kinds, comparisons, Play Animation, Play Sound, Rotate to Face | Hold |
| Move to, Move to Blackboard Key | Looked at only, as asked | Pages corrected on `agent/gameplay-decisions-s12b` |
| `docs/ai/` | Agents, islands, blockers, reach, the 129th agent | One fault fixed |
| `docs/scripting/animation/`, graph logic | Players, blends, layers, states, exit times, slots, blend spaces, facts, cached poses | Hold, but for the Play Rate below 0 (page) |
| `docs/scripting/animation/`, bone controls | On a skeleton in a headless engine: Transform Bone, Look at, Two Bone IK, Foot Placement on slopes up to 78 degrees, Spring Bones at 30 to 240 frames a second | One fault fixed (wind) |
| Animation Graph component and asset | Two graphs on one actor, events of the unseen one | One fault fixed |
| Timeline, Timeline Clip, Scenes: Timeline, and 23 clip nodes | In a running game: Auto Play after Begin Play, values seen in the same tick, parents, pause, half speed, rates, Once, Loop and Ping Pong forwards and backwards in small and in large steps, event keys, 720 degrees, tracks on lights, materials, shadows, sounds and visibility, muted and missing ones, proxies | One fault fixed (Restore State) |
| 33 Tween nodes | Each kind in one running game: start, middle, end and Completed, World space under a moving parent, limits, refused targets and values | Hold |

## Leftover items of the last report

1. Save Game and a spawned actor without a Save Game component: fixed, see above.
2. A load after the game changed: a question for the owner, below.
3. A body with one rotation axis locked can rest on an edge: comes from the gameplay branch. A paragraph will follow.
4. A Kinematic child that only its parent moves: fixed for children of moved Kinematic bodies on `agent/gameplay-decisions-s12b`. Still so for children of an actor without a Kinematic body.
5. A Call to a deleted custom event is reported only when something runs it: Unreal leaves out nodes that nothing runs as well. No change; the page is corrected on the gameplay branch.
6. A Scene named only in the text of an Execute Script is not packed: as documented, and Unreal does not pack what only a text names either. No change.

## Questions for the owner so far

**Loading a save after the level changed.** A game update that removes something a save names makes the save unusable. Load Game refuses it whole, fields included, in each of these cases: a saved actor was deleted from the level, its Save Game component was removed, a saved variable or an Actor Reference field names a deleted actor, a saved variable names a deleted component, or a saved actor was attached to a deleted one. A deleted variable, or a deleted component with saved values, is already skipped with a warning, and the rest loads. Options: skip these too, each with a warning, and leave such references empty, as Unreal does with a reference to an actor that is gone; or keep refusing, so that a game never runs with half a save. I recommend to skip them. Tests hold the refusal today, so it was meant.

**Playing an animation backwards.** A Play Rate below 0 holds the frame, and a slot animation started so never ends. In Unreal it plays backwards. Options: play backwards, which touches the players, Blend Spaces, slots, events and root motion; or leave it. The pages now say what happens. I recommend to leave it until a game asks for it, since a reversed copy of the clip does the same.

**Pause menus with a Timeline Clip.** A Scene Layer with Tick on Pause keeps its events, Delays, Tweens and sounds while the game is paused, but its Timeline Clips and animations hold. The pages say so. In Unreal the animations of a menu play in a pause. Options: let Timeline Clips and animations of what ticks on pause play on, or keep it. I recommend to let them play: a menu that slides in with a clip cannot be used for the pause menu today.
