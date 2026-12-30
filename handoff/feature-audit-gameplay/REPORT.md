# Audit of the gameplay systems

Branch `agent/feature-audit-gameplay-s10a`, cut from `7a103c31`. The code's head is `a29e3d08`.

**Where it stopped:** at the owner's checkpoint. All 267 pages have a result, so no row is unreached. 12 are only partly checked, and many that work were read against the code and its existing tests, not run. Each row of the ledger says which. The list of what is still open is below.

**What to take:** the commits after `7a103c31`, without the ones that start "Handoff only". Those sit in between.

| Result | Pages |
| --- | --- |
| Works as the page says | 198 |
| Page corrected | 28 |
| Fault fixed | 16 (14 faults) |
| Fault for the owner | 13 (15 questions) |
| Partly checked | 12 |

A page with both a fault and a correction is counted once, by the more important one.

**The most important for the owner**
1. A lift or door that a script moves goes through what it should carry or push (question 1).
2. Saving stops working once a save field names an actor that is gone (question 2).
3. A character keeps walking after a pause menu (question 3).
4. A Jump cancels the launch of a launch pad (question 4).

## Faults fixed

By how much a user would mind. Each test failed before its fix.

| Fault | Commit | Test and its time here |
| --- | --- | --- |
| **A save could never be loaded** once it held an actor of a Class without a script. Saving worked. | `6fb2b848` | `save-game-runtime.test.ts`, 2 cases of 11 ms |
| **The game froze for good** when a Streamed sound with low pitch met a strong Doppler shift: the browser refuses the speed. | `493f1e6d` | `babylon-audio-backend.test.ts`, 8 ms |
| **A button clicked by itself:** holding Space on a focused 2D Button and switching windows, or unplugging the gamepad, ran On Click. | `a169ed75` | `scene-layer-focus.test.ts` 7 ms, `resolver.test.ts` 9 ms, `input-capture.test.ts` 15 and 2 ms |
| **A character could not jump while it pressed into a wall,** with a Dynamic Rigid Body, at 2D walls and walls that lean a little. | `ad83153d` | `movement-body.test.ts`, 6 cases |
| **A paused sound went on in the wrong place:** looping Streamed music started over, and a sound at double pitch repeated part of itself. | `cdc9bec0` | `babylon-audio-backend.test.ts`, 6 ms, and measured in a browser |
| **Change Scene on every Tick never finished:** 75 loads in 150 ticks. The page calls it safe. | `0a89f73d` | `scene-realization.test.ts`, 80 ms |
| **Move to reported Success** right under a destination on the floor above, and in mid-air. | `3ddf6c75` | `move-to-result.test.ts`, 2 cases |
| **A right click opened the browser's own menu** over a Preview Build and an exported game. | `5c1c3a7a` | `input-capture.test.ts`, 6 ms |
| **A sound played again during a game pause was heard.** | `b43f0622` | `game-pause.test.ts`, 12 and 14 ms |
| **Landed and Left Ground were skipped** when a jump was pressed just before landing, with a Dynamic Rigid Body. | `e6d21980` | `movement-body.test.ts`, 8 cases |
| **A Class, Asset or Actor Reference save field could not be set to None.** In a migration the whole load failed. | `48ea4eda` | `script-host-save-game.test.ts`, 7 and 4 ms |
| **Register Save Actor failed** for an actor spawned in the same Event Tick. | `d01b5089` | `save-game-runtime.test.ts`, 25 ms |
| **A locked axis did not stop a moving 2D body.** | `ab1cbd86` | `axis-locks.test.ts`, 1 case |
| **Get Device Motion had its rotation rates on the wrong axes.** | `ceaca7ad` | `input-capture.test.ts`, 9 ms |

The whole of `movement-body.test.ts` takes 5.6 s with its start. No time was taken for the single cases there, in `move-to-result.test.ts` and in `axis-locks.test.ts`.

## Questions for the owner

Nothing here is changed. Every one was seen in a run.

| | What happens | Options | Recommendation |
| --- | --- | --- | --- |
| 1 | **A Kinematic body moved with Set Actor Location goes through Dynamic bodies.** At 120 units a second a 3D lift leaves its crate behind, and a door passes through one. The Physics page recommends Kinematic for exactly that. Attaching the platform to an empty parent and moving the parent works at every speed. | Treat a short move of a Kinematic body as motion, and leave Teleport as a jump; or document the parent | The first |
| 2 | **Save Game fails from then on** when an Actor Reference save field names an actor that was destroyed or left behind by a Change Scene. The message does not say which field. Saved variables like this are saved as empty. | Save it as empty always; only if the actor once existed; or document the refusal | The second |
| 3 | **An input let go during Set Game Paused never runs Released,** so a character that stops on Released walks on after a pause menu. | Run it on resume; run it as the pause begins, as Layers Only does; or keep it, documented | As the pause begins. A game that expects a held key to carry on would change. |
| 4 | **Jump cancels an upward launch** without a Dynamic Rigid Body: a launch to 1,225 units reaches 270 with a Jump in the same frame. | Never let a jump lower the upward speed; add the two; or document it | The first |
| 5 | **Change Scene stops every sound,** also music of the Game Instance. The pages say so now. | Leave it; or keep sounds whose owner stays | The second, later |
| 6 | **Teleport's Reset Velocity does nothing** for a character without a Dynamic Rigid Body: after a fall it goes on falling as fast. | Reset it there too; or keep it, documented | Reset it |
| 7 | **Move Character in 3D moves a fixed capsule** of radius 40 and height 180, whatever the Collider. A box 2 m wide ends 59 units inside a wall. The page says so now. | Use the Collider's shape; fit a capsule to it; or keep it | Fit a capsule |
| 8 | **Movement Started and Stopped flicker** while a character without a Rigid Body jumps against a 2D wall. | Count less than 1 unit a second as standing still (tried, it helps); or leave it | The first. Something slower than 1 cm a second then counts as standing still. |
| 9 | **More than 32 sounds that wait for the first click** lose the oldest, often the music. | Document it; raise the limit; or drop by the voice limit's order | The last |
| 10 | **Turning Movement off lets a Dynamic Rigid Body slide on** while Speed reads 0. The page says it slides. | Brake it; let Speed read the real speed; or keep it | At least the real speed |
| 11 | **Find Path to keeps the height of its two ends,** though its page says that they snap onto the mesh. | Snap them; or change the page | Snap them |
| 12 | **Spawned actors are saved without Register Save Actor,** though two pages say they need it. | Correct the pages; or require it | Correct the pages, since requiring it would drop actors from games that work |
| 13 | **One locked rotation axis in 3D does not hold** while the body turns about the others. Two or three hold. | Clear the turning about it at each step; or document it | Clear it. A trial brought about 80 degrees in 300 steps down to under 1 in free space, but hard contacts still leaked up to 37. |
| 14 | **Set Actor Enable Collision does not reach a limp ragdoll's bones.** | Follow the page; or document it | Document it, since games that let a dead character go limp rely on it |
| 15 | **Very slow 3D bodies stop by themselves,** below about 10 to 15 units a second. It looks built into the physics engine, and the pages say so now. | Keep it; or work around it | Keep it |

## Still open

- **Lifts and doors moved by a Tween** probably share question 1. Not run.
- **A Class that holds only variables ships without a script.** From the code, the game may then not know its variables or its parent Class. It was not tried and deserves its own look.
- **Rumble that is longer than the browser allows** might not run at all. Not confirmed.
- **No row for them, only read:** the voice limit and memory budget, the reverb scales, the Occlusion switch, clip weights, and falloff shapes other than Linear.
- **Partly checked, and why:** the notes of these rows in the ledger say what was only read.
- **Stand-ins:** the gamepad, the motion sensors and the loss of the window were simulated. Nothing ran on a phone or tablet, or in Safari or Firefox.
- **A browser test for saves, streaming and Change Scene** was written and not finished: it passed in Play and failed in a Preview Build on its own selector. It is not on the branch.
- **Early in the Input area** four short scripts opened the browser outside the shared test queue, to read its sensor axes.

## Checks

All on `a29e3d08`, with the work of all five areas together.

| Check | Result |
| --- | --- |
| Unit tests, 151 files: the changed ones and those of movement, physics, input, saves, scenes, timers, audio, navigation, Play and the player | 2,680 passed, 13 skipped |
| Browser, 21 spec files of these systems and the documentation | 47 passed |
| `pnpm test:tooling` | 283 passed |
| Type checks: core, input, physics, runtime, render, player, the editor's four programs | Pass |
| eslint on changed files, and the public hygiene check | Pass |

New browser tests: `movement-navigation.spec.ts` and `physics-inspector.spec.ts`. Both set components in the Inspector and hold Play and a Preview Build to the values.

**`mouse-look.spec.ts` fails on this machine with and without this work,** two of two times each: once at a low frame rate, once because the browser crashed. Turning the view with the locked mouse is therefore not confirmed here. The full CI should run it.

**Merging with the first-frame work:** `agent/first-frame-world-s8a13` was not combined with this branch.

Skills used: writing-tests, babylonjs, wait-efficiently.

## Ledger

"What checked it before" is found by searching the browser specs, the Feature Test starter and the unit tests for the node's id or the component's class. A test that reaches a feature some other way is not found, so "nothing" means that no test names it. The column was made anew at the end, so it includes the tests added here.

| Area | Pages | Reached |
| --- | --- | --- |
| Physics and collision | 43 | 43 |
| Movement and AI navigation | 34 | 34 |
| Input | 50 | 50 |
| Save Game, Scenes, Game Instance, Global Events, timers | 114 | 114 |
| Audio at run time | 26 | 26 |

### Physics and collision

| Page | Kind | What checked it before | Result |
| --- | --- | --- | --- |
| [Physics](../../docs/physics/index.md) | guide | read as a whole | fault for the owner. run: rate, step limit, dilation, pause, volumes, layers hold; a Kinematic body moved by Set Actor Location at 120 or more goes through crates |
| [Collision](../../docs/physics/collision.md) | guide | read as a whole | partly checked. run in 3D and 2D: pairs, Overlap response, hits per step, channels, start inside, Ignore Self; presets and layer settings only read |
| [Constraints and Ragdolls](../../docs/physics/constraints.md) | guide | read as a whole | works. run: every kind, limits, a destroyed end, Enabled off; ragdoll start and impulse; the 3D limit gives about 1 degree under load |
| [Rigid Body](../../docs/components/rigid-body.md) | component | browser: code-components, inspector-scroll-memory and 11 more; Feature Test: ai, physics and 4 more; unit: 102 files | page corrected. run and in a browser: settings, locks, damping, mass; the page now names top speeds and the rest speed. One 3D rotation lock: see its node |
| [Collider](../../docs/components/collider.md) | component | browser: code-components, movement-navigation and 8 more; Feature Test: ai, physics and 4 more; unit: 110 files | partly checked. run and in a browser: shape, radius, trigger, friction 0, responses; defaults match the schema; Sprite Collision, navigation, light only read |
| [Blocking Volume](../../docs/components/blocking-volume.md) | component | Feature Test: physics; unit: 16 files | works. run in 3D: a scaled and turned volume stops a crate where its box ends; a trigger beside it read in an existing test |
| [Physics Constraint](../../docs/components/physics-constraint.md) | component | browser: physics-inspector; Feature Test: physics, two-d; unit: 17 files | partly checked. run in 3D and 2D and in a browser: kinds, target, anchors, limits, reports; frame rotations and duplicating a pair only read |
| [Ragdoll](../../docs/components/ragdoll.md) | component | browser: ragdoll; Feature Test: physics; unit: 14 files | fault for the owner. run: Set Actor Enable Collision off leaves the bones colliding. Page now says which nodes reach a ragdoll; Bone Names only read |
| [Cable](../../docs/components/cable.md) | component | Feature Test: world; unit: 19 files | page corrected. run: ends follow a moved target; a destroyed target moves the end to the cable's own End Position, which the page now says; rest by existing tests |
| [Water Buoyancy](../../docs/components/water-buoyancy.md) | component | Feature Test: world; unit: 12 files | partly checked. run: Volume, 0.002 for 1 kg, sinking, Offset, off, first enabled wins, waves, current; removal volume and Movement beside it only read |
| [Spring Arm](../../docs/components/spring-arm.md) | component | browser: mouse-look, play-touch-trace; Feature Test: portals, rendering and 1 more; unit: 22 files | partly checked. its probe tests run: walls, triggers ignored, return speed; defaults and ranges match the schema; lag and the editor only read |
| [Add Force](../../docs/scripting/class/add-force.md) | node | browser: graph-node-tooltips; Feature Test: physics; unit: 2 files | page corrected. run: 100 for a second gives a 4 kg body 25 in 2D but 0 in 3D, where Havok stops very slow bodies; the page now says so |
| [Add Impulse](../../docs/scripting/class/add-impulse.md) | node | Feature Test: physics; unit: 5 files | works. run: at rest, paused, on Movement and on a ragdoll; Begin Play and the warnings by its tests |
| [Add Torque](../../docs/scripting/class/add-torque.md) | node | unit: 2 files | works. run in 3D and 2D: spin after one second matches the box's mass and size, the body does not move |
| [Box Overlap Actors](../../docs/scripting/class/box-overlap-actors.md) | node | Feature Test: physics; unit: 1 files | page corrected. run in 3D and 2D: turned, zero size, channels, 64 at most, collision off; the page now says the caller is listed too |
| [Box Trace](../../docs/scripting/class/box-trace.md) | node | unit: 2 files | works. run in 3D and 2D: turned, inside, no length, zero and negative size, a miss, ignored actors |
| [Capsule Overlap Actors](../../docs/scripting/class/capsule-overlap-actors.md) | node | unit: 1 files | page corrected. run in 3D and 2D: turned, channels by its box twin, 64 at most, collision off; the page now says the caller is listed too |
| [Capsule Trace](../../docs/scripting/class/capsule-trace.md) | node | unit: 1 files | works. run in 3D and 2D: turned, inside, no length, Half Height 0, negative Radius, a miss |
| [Event On Begin Overlap](../../docs/scripting/class/event-on-begin-overlap.md) | node | browser: qa-animation-overlap; Feature Test: physics; unit: 12 files | page corrected. run in 3D and 2D: once on both actors, at Play start, again after leaving; an Overlap response raises it too, which the page now says |
| [Event On End Overlap](../../docs/scripting/class/event-on-end-overlap.md) | node | unit: 6 files | works. run in 3D and 2D: other actor destroyed, teleported or its collision off; Instigator then names the destroyed actor |
| [Event On Hit](../../docs/scripting/class/event-on-hit.md) | node | unit: 13 files | works. run in 3D and 2D: 60 hits in 60 steps on both actors, normals toward the other, Generate Hit Events off silences one side |
| [Event Physics Tick](../../docs/scripting/class/event-physics-tick.md) | node | Feature Test: physics; unit: 3 files | works. its tests run: once per step at any frame rate, step length with dilation, pause, order; not in a browser |
| [Get Actor Enable Collision](../../docs/scripting/class/get-actor-enable-collision.md) | node | unit: 1 files | works. run in 3D and 2D: off, on again, on again after a Scene change; an empty Target reads false and logs an error |
| [Get Lock Position](../../docs/scripting/class/get-lock-position.md) | node | unit: 1 files | works. run in 3D and 2D: reads what was set; an empty Target reads false and logs an error |
| [Get Lock Rotation](../../docs/scripting/class/get-lock-rotation.md) | node | unit: 1 files | works. run in 3D and 2D: reads what was set |
| [Get Motion Type](../../docs/scripting/class/get-motion-type.md) | node | unit: 1 files | works. run in 3D and 2D: each type after Set Motion Type; Static without a Rigid Body |
| [Get Physics Angular Velocity in Degrees](../../docs/scripting/class/get-physics-angular-velocity-in-degrees.md) | node | unit: 1 files | works. run in 3D and 2D: degrees per second after a set, damping and a torque |
| [Get Physics Linear Velocity](../../docs/scripting/class/get-physics-linear-velocity.md) | node | Feature Test: physics; unit: 1 files | page corrected. run: Dynamic reads right; a Movement capsule reads its speed and a Kinematic body placed by a script zero, which the page now says |
| [Line Trace](../../docs/scripting/class/line-trace.md) | node | Feature Test: physics; unit: 7 files | page corrected. run in 3D and 2D: inside, reversed, ignored, scaled and parented actors; a trace of no length hits nothing, which the page now says |
| [Move Character](../../docs/scripting/class/move-character.md) | node | unit: 2 files | fault for the owner. run: in 3D it moves a fixed capsule, 40 by 180, not the actor's Collider, so a 2 m box ends 59 units inside a wall; the page now says so |
| [Multi Line Trace](../../docs/scripting/class/multi-line-trace.md) | node | unit: 2 files | works. run in 3D and 2D: nearest first both ways, once per actor, Ignore Self on and off |
| [Multi Sphere Trace](../../docs/scripting/class/multi-sphere-trace.md) | node | unit: 1 files | works. run in 3D and 2D: nearest first in each channel, 64 actors at most |
| [Set Actor Enable Collision](../../docs/scripting/class/set-actor-enable-collision.md) | node | unit: 1 files | fault for the owner. run in 3D and 2D: blocks, queries, events and Scene change hold; an active ragdoll's bones go on colliding |
| [Set Collider Box Shape](../../docs/scripting/class/set-collider-box-shape.md) | node | unit: 1 files | works. run in 3D and 2D on a live body: size at once, negative and zero sides, wrong and empty Target |
| [Set Collider Capsule Shape](../../docs/scripting/class/set-collider-capsule-shape.md) | node | unit: 1 files | works. run in 3D and 2D on a live body: size at once, Half Height 0 is a sphere, negative Radius |
| [Set Collider Sphere Shape](../../docs/scripting/class/set-collider-sphere-shape.md) | node | unit: 1 files | works. run in 3D and 2D on a live body: size at once |
| [Set Lock Position](../../docs/scripting/class/set-lock-position.md) | node | unit: 1 files | fault fixed. run in 3D and 2D: 2D body kept its speed along an axis locked while moving; now it stops. Teleport, unlock, forces, Static and back also run |
| [Set Lock Rotation](../../docs/scripting/class/set-lock-rotation.md) | node | unit: 1 files | fault for the owner. run in 3D and 2D: with one axis locked in 3D the body still turns about it when it spins about others; two or three hold. 2D spin kept when locked: fixed |
| [Set Motion Type](../../docs/scripting/class/set-motion-type.md) | node | unit: 2 files | fault for the owner. run in 3D and 2D: each type holds or falls from rest; a Kinematic body a script moves at 120 or more does not push, see Physics |
| [Set Physics Angular Velocity in Degrees](../../docs/scripting/class/set-physics-angular-velocity-in-degrees.md) | node | unit: 1 files | works. run in 3D and 2D: 90 degrees a second for a second, Add to Current; the warning by an existing test |
| [Set Physics Linear Velocity](../../docs/scripting/class/set-physics-linear-velocity.md) | node | unit: 1 files | works. run in 3D and 2D: replace, on a body at rest and on a locked axis; the warning by an existing test |
| [Sphere Overlap Actors](../../docs/scripting/class/sphere-overlap-actors.md) | node | Feature Test: scene-layers; unit: 2 files | page corrected. run in 3D and 2D: channels, zero and negative Radius, 70 actors found; the page now says the caller is listed too |
| [Sphere Shape Sweep](../../docs/scripting/class/sphere-shape-sweep.md) | node | unit: 2 files | works. run in 3D and 2D: inside, no length, negative Radius, a miss, channels by Multi Sphere Trace |

### Movement and AI navigation

| Page | Kind | What checked it before | Result |
| --- | --- | --- | --- |
| [Movement](../../docs/physics/movement.md) | guide | read as a whole | fault for the owner. run in 3D and 2D; without a Rigid Body Jump cancels an upward launch; page corrected on drops, steps and Move Character |
| [Movement](../../docs/components/movement.md) | component | browser: code-components, movement-navigation and 1 more; Feature Test: code, physics and 1 more; unit: 39 files | fault fixed. run in 3D, 2D and a browser; with a Rigid Body a wall hid the floor, so no jump; page corrected: Enabled off lets the body slide on |
| [Nav Agent](../../docs/components/nav-agent.md) | component | browser: movement-navigation, p11-ai; Feature Test: ai, two-d; unit: 20 files | works. run and in a browser: Max Speed, two agents meeting, a full crowd, 2D; placing by script read with its tests |
| [NavMesh](../../docs/components/nav-mesh.md) | component | Feature Test: ai, two-d; unit: 15 files | works. placed and baked in a browser; settings and rounding read with their tests |
| [NavMesh Blocker](../../docs/components/nav-mesh-blocker.md) | component | Feature Test: ai; unit: 17 files | works. read with its tests, which run moving, turned, cost, refused and carried blockers on both planes |
| [Behaviour Tree](../../docs/components/behaviour-tree.md) | component | browser: movement-navigation, p11-ai and 1 more; Feature Test: ai, code; unit: 28 files | works. added and set in a browser, Play and Preview Build alike; changing the tree run; the Blackboard override read with its test |
| [AI](../../docs/ai/index.md) | guide | read as a whole | works. read against the editor's menus and console commands |
| [Navigation](../../docs/ai/navigation.md) | guide | read as a whole | works. steps done in a browser; queries, obstacles and moves run; the bake rules read with their tests |
| [Behaviour Trees](../../docs/ai/behaviour-trees.md) | guide | read as a whole | works. abort modes, custom classes and services run; the editor's own steps read with their tests |
| [Behaviour Tree](../../docs/assets/behaviour-tree.md) | asset | browser: bt-editor, movement-navigation and 2 more; Feature Test: ai, code; unit: 30 files | works. read with the editor's and the validator's tests; trees run in graphs |
| [Blackboard](../../docs/assets/blackboard.md) | asset | browser: movement-navigation, p11-ai and 1 more; Feature Test: ai; unit: 19 files | works. read with the editor's tests; keys of five types run |
| [Add Obstacle](../../docs/scripting/class/add-obstacle.md) | node | unit: 2 files | works. run in a graph on a live mesh: closes a route, refuses size 0 and says why; sizes over many tiles read with their tests |
| [Event On Abort](../../docs/scripting/class/event-on-abort.md) | node | Feature Test: ai; unit: 4 files | page corrected. run with every abort mode and a changed tree; page now says it does not run when the actor is destroyed |
| [Event On Activate](../../docs/scripting/class/event-on-activate.md) | node | Feature Test: ai; unit: 5 files | works. run: Tick follows in the same update, and not after a finish in Activate |
| [Event On Evaluate](../../docs/scripting/class/event-on-evaluate.md) | node | Feature Test: ai; unit: 6 files | works. run: a decorator that never answers lets its branch run |
| [Event On Movement Jumped](../../docs/scripting/class/event-on-movement-jumped.md) | node | nothing | fault fixed. run in 3D and 2D; with a Rigid Body a jump buffered for landing skipped Landed and Left Ground; page now covers coyote jumps |
| [Event On Movement Landed](../../docs/scripting/class/event-on-movement-landed.md) | node | Feature Test: physics; unit: 1 files | page corrected. run in 3D and 2D, with and without a Rigid Body; page now says it runs once at Play start and that Velocity has no fall speed |
| [Event On Movement Left Ground](../../docs/scripting/class/event-on-movement-left-ground.md) | node | nothing | page corrected. run on ledges, steps, slopes, jumps and teleports; page now names launches and placement in the air |
| [Event On Movement Started](../../docs/scripting/class/event-on-movement-started.md) | node | nothing | fault for the owner. run in 3D and 2D; flickers with Stopped at almost no speed while jumping against a 2D wall without a Rigid Body |
| [Event On Movement Stopped](../../docs/scripting/class/event-on-movement-stopped.md) | node | nothing | fault for the owner. run in 3D and 2D; same flicker as Started; page now names walls and Enabled turned off |
| [Event On Tick](../../docs/scripting/class/event-on-tick.md) | node | Feature Test: ai; unit: 5 files | works. run: every update for a task; as the node starts and then at the interval for a service |
| [Find Path to](../../docs/scripting/class/find-path-to.md) | node | Feature Test: ai; unit: 4 files | fault for the owner. run in 3D and 2D; the ends of the path keep the asked height instead of snapping onto the mesh as the page says |
| [Finish Execute](../../docs/scripting/class/finish-execute.md) | node | Feature Test: ai; unit: 5 files | works. run: success, unconnected counts as failure, no effect in On Abort; the first one wins read with its test |
| [Get Blackboard Value](../../docs/scripting/class/get-blackboard-value.md) | node | Feature Test: ai; unit: 2 files | works. run in an actor graph for Bool, Int, Float, String and Vector3 keys and an unknown key |
| [Get Blackboard](../../docs/scripting/class/get-blackboard.md) | node | unit: 7 files | works. run in a task: a value set in On Abort, and a key without a value |
| [Get Closest Navigable Point](../../docs/scripting/class/get-closest-navigable-point.md) | node | Feature Test: ai; unit: 2 files | works. run in 3D and 2D: snaps within 400, zero vector and Found false on a miss or without a mesh |
| [Get Random Point in Radius](../../docs/scripting/class/get-random-point-in-radius.md) | node | unit: 2 files | works. run in a graph: radius 300, 0 and negative, off the mesh, without a mesh; the even spread read with its tests |
| [Is Path Valid](../../docs/scripting/class/is-path-valid.md) | node | Feature Test: ai; unit: 1 files | works. run in a graph: open, closed, too far, same point, no mesh |
| [Move to](../../docs/scripting/class/move-to.md) | node | browser: p11-ai; Feature Test: two-d; unit: 7 files | fault fixed. run; reported Success under a goal on the floor above or while still falling; page now names the 128 agent limit |
| [Remove Obstacle](../../docs/scripting/class/remove-obstacle.md) | node | unit: 2 files | works. run in a graph: opens the route again; twice or with an unknown ID does nothing |
| [Return Condition](../../docs/scripting/class/return-condition.md) | node | Feature Test: ai; unit: 5 files | works. run: the last answer counts |
| [Set Blackboard Value](../../docs/scripting/class/set-blackboard-value.md) | node | browser: movement-navigation; Feature Test: ai; unit: 2 files | works. run for five key types, wrong types, an unknown key and an unconnected Target, each with its warning |
| [Set Blackboard](../../docs/scripting/class/set-blackboard.md) | node | Feature Test: ai; unit: 8 files | works. run in a task: the next branch reads the value |
| [Stop Movement](../../docs/scripting/class/stop-movement.md) | node | unit: 1 files | works. run on an actor without a Nav Agent; stopping a walk read with its tests |

### Input

| Page | Kind | What checked it before | Result |
| --- | --- | --- | --- |
| [Input](../../docs/input/index.md) | guide | read as a whole | fault fixed. run and in a browser in Play and Preview Build; a right click no longer opens the browser's menu in Preview Build; page corrected on gestures |
| [Mouse look](../../docs/input/mouse-look.md) | guide | read as a whole | works. read, with its browser spec for the graph and the page's own code |
| [Rebinding](../../docs/input/rebinding.md) | guide | read as a whole | works. run: change, export, import into a second session; in a browser in Play and Preview Build the new key works, also after a Scene change |
| [Input Action](../../docs/assets/input-action.md) | asset | browser: input-mode, mouse-look; Feature Test: code, scene-layers and 1 more; unit: 28 files | page corrected. run; two-finger gestures and tilt do not trigger an action the way the page said; editor read with its tests |
| [Input Axis](../../docs/assets/input-axis.md) | asset | browser: input-mode, mouse-look; Feature Test: code, scene-layers and 1 more; unit: 24 files | works. run and in a browser in Play and Preview Build, with a Dead Zone edited in its editor; the other settings read with the editor's tests |
| [2D Joystick](../../docs/components/2d-joystick.md) | component | browser: scene-layer-class-sync-triggers, scene-layer-joystick and 1 more; Feature Test: scene-layers; unit: 22 files | works. in a browser in Play and Preview Build: pushed, held past the edge and released, with black bars; settings read |
| [Add Input Action Binding](../../docs/scripting/class/add-input-action-binding.md) | node | unit: 2 files | works. run: modifiers, mouse button, None, Mouse X, unknown action; in a browser in Play |
| [Add Input Axis Binding](../../docs/scripting/class/add-input-axis-binding.md) | node | unit: 1 files | works. run: component, scale, invert, dead zone of 1 refused, Mouse Y |
| [Calibrate Tilt](../../docs/scripting/class/calibrate-tilt.md) | node | Feature Test: scripting; unit: 1 files | works. run: the node reaches the sensors; the pose itself read, with its tests; no device |
| [Event Input Action](../../docs/scripting/class/event-input-action.md) | node | browser: input-mode, mouse-look and 4 more; Feature Test: scripting; unit: 12 files | page corrected. run and in a browser; a key let go while the game is paused runs no Released, which the page now says; see the report |
| [Event Input Axis](../../docs/scripting/class/event-input-axis.md) | node | browser: input-assets, input-mode and 1 more; Feature Test: scripting; unit: 11 files | page corrected. run and in a browser in Play and Preview Build; an axis let go while the game is paused runs no Released, which the page now says |
| [Event On Any Key Pressed](../../docs/scripting/class/event-on-any-key-pressed.md) | node | browser: scene-change-keeps-shared-assets, scene-layer-post-process-graph and 2 more; unit: 5 files | works. run with a Delay per key; in a browser in Play and Preview Build: keys, mouse buttons, stick, pad buttons, touch |
| [Event On Click](../../docs/scripting/class/event-on-click.md) | node | browser: input-mode, scene-layer-button-states and 1 more; Feature Test: scene-layers; unit: 7 files | fault fixed. losing the window or the gamepad while Activate was held ran On Click; run and in a browser in Play and Preview Build |
| [Event On Gamepad Connected](../../docs/scripting/class/event-on-gamepad-connected.md) | node | unit: 6 files | works. run; in a browser in Play and Preview Build with a stand-in pad |
| [Event On Gamepad Disconnected](../../docs/scripting/class/event-on-gamepad-disconnected.md) | node | unit: 4 files | works. run; in a browser in Play and Preview Build with a stand-in pad |
| [Event On Mouse Enter](../../docs/scripting/class/event-on-mouse-enter.md) | node | nothing | works. in a browser in Play and Preview Build with the mouse |
| [Event On Mouse Leave](../../docs/scripting/class/event-on-mouse-leave.md) | node | nothing | works. in a browser in Play and Preview Build with the mouse |
| [Event On Press End](../../docs/scripting/class/event-on-press-end.md) | node | nothing | works. in a browser in Play and Preview Build, also when released off the button |
| [Event On Press Start](../../docs/scripting/class/event-on-press-start.md) | node | browser: scene-layer-button-states | works. in a browser in Play and Preview Build with the mouse, a key and a pad button |
| [Event On Touch Began](../../docs/scripting/class/event-on-touch-began.md) | node | browser: input-mode, play-touch-trace; Feature Test: scripting; unit: 6 files | works. in a browser in Play and Preview Build with two fingers and the mouse |
| [Event On Touch Ended](../../docs/scripting/class/event-on-touch-ended.md) | node | browser: input-mode; Feature Test: scripting; unit: 4 files | works. in a browser in Play and Preview Build: a lift with a finger and the mouse; a cancel in Play |
| [Event On Touch Moved](../../docs/scripting/class/event-on-touch-moved.md) | node | Feature Test: scripting; unit: 2 files | works. run: several moves in a tick run it once, with the tick's Delta |
| [Export Input Bindings](../../docs/scripting/class/export-input-bindings.md) | node | unit: 2 files | works. run, and in a browser in Play: only the changes are in the text |
| [Find Touch](../../docs/scripting/class/find-touch.md) | node | Feature Test: scripting; unit: 1 files | works. run with two fingers, a cancelled one and numbers no touch has, in 3D and 2D |
| [Get 2D Joystick Movement Vector](../../docs/scripting/class/get-2d-joystick-movement-vector.md) | node | unit: 1 files | works. run with an empty Target; in a browser in Play and Preview Build equal to the Input Axis on the same stick |
| [Get Cursor Position](../../docs/scripting/class/get-cursor-position.md) | node | unit: 2 files | works. in a browser in Play and Preview Build at double pixel density, full view and with black bars |
| [Get Device Motion](../../docs/scripting/class/get-device-motion.md) | node | Feature Test: scripting; unit: 1 files | fault fixed. Rotation Rate was on the wrong axes; fixed, seen in a browser in Play with stand-in sensors; page corrected on where and when it works |
| [Get Input Axis Value](../../docs/scripting/class/get-input-axis-value.md) | node | browser: mouse-look; Feature Test: scripting; unit: 4 files | works. read, with its runtime tests against the event's value |
| [Get Input Bindings](../../docs/scripting/class/get-input-bindings.md) | node | unit: 1 files | works. run, now held by a test: an element passed on to Set Input Axis Binding |
| [Get Input Mode](../../docs/scripting/class/get-input-mode.md) | node | Feature Test: scripting; unit: 1 files | works. read, with its runtime tests |
| [Get Touch Count](../../docs/scripting/class/get-touch-count.md) | node | Feature Test: scripting; unit: 1 files | works. run with none, one, two, a lifted and a cancelled touch |
| [Get Touch](../../docs/scripting/class/get-touch.md) | node | Feature Test: scripting; unit: 1 files | works. run with indexes -1, 0, 1, 2 and 0.5, in 3D and 2D |
| [Hide Cursor](../../docs/scripting/class/hide-cursor.md) | node | browser: mouse-look; unit: 1 files | works. run as far as the command it sends; the cursor itself read, with its tests |
| [Import Input Bindings](../../docs/scripting/class/import-input-bindings.md) | node | unit: 1 files | works. run: empty, broken, foreign and unwired text refused, an empty export accepted, a full one restored |
| [Is Input Action Held](../../docs/scripting/class/is-input-action-held.md) | node | unit: 4 files | works. run: pause and Scene change cases; the rest read, with its runtime tests |
| [Is Mouse Locked](../../docs/scripting/class/is-mouse-locked.md) | node | browser: mouse-look; Feature Test: scripting; unit: 1 files | works. read, with the mouse look browser spec |
| [Is Touch Device](../../docs/scripting/class/is-touch-device.md) | node | Feature Test: scripting; unit: 1 files | works. in a browser in Play and Preview Build with a touch screen; the rest read |
| [Project Cursor to Scene](../../docs/scripting/class/project-cursor-to-scene.md) | node | unit: 3 files | page corrected. run, and in a browser in Play and Preview Build, also with black bars; with no camera possessed it casts through the Layer Camera, not a miss |
| [Project Touch to Scene](../../docs/scripting/class/project-touch-to-scene.md) | node | browser: play-touch-trace; Feature Test: scripting; unit: 2 files | works. run for a finger with no touch; hits read, with the touch trace browser spec |
| [Remove Input Action Binding](../../docs/scripting/class/remove-input-action-binding.md) | node | unit: 1 files | works. run, now held by a test: chords go too, a second removal gives Success off; in a browser in Play and Preview Build |
| [Remove Input Axis Binding](../../docs/scripting/class/remove-input-axis-binding.md) | node | unit: 3 files | works. run |
| [Reset All Input Bindings](../../docs/scripting/class/reset-all-input-bindings.md) | node | unit: 1 files | works. run after several changes |
| [Reset Input Bindings](../../docs/scripting/class/reset-input-bindings.md) | node | unit: 3 files | works. run: restores the authored keys; unknown and unwired inputs give Success off |
| [Set Gamepad Rumble](../../docs/scripting/class/set-gamepad-rumble.md) | node | Feature Test: scripting; unit: 1 files | partly checked. in a browser in Play and Preview Build with a stand-in pad; whether browsers refuse long durations is not checked |
| [Set Input Action Binding](../../docs/scripting/class/set-input-action-binding.md) | node | unit: 2 files | works. run unwired; keys and refusals read, with its tests |
| [Set Input Axis Binding](../../docs/scripting/class/set-input-axis-binding.md) | node | unit: 1 files | works. run, now held by a test: a held key lets go at once, the new key drives the same direction |
| [Set Input Mode](../../docs/scripting/class/set-input-mode.md) | node | browser: graph-compact-nodes, input-mode; Feature Test: scripting; unit: 7 files | works. read, with its runtime tests and browser spec |
| [Set Mouse Lock](../../docs/scripting/class/set-mouse-lock.md) | node | Feature Test: scripting; unit: 1 files | works. run as far as the command it sends; the lock read, with its tests |
| [Show Cursor](../../docs/scripting/class/show-cursor.md) | node | browser: mouse-look; unit: 1 files | works. run as far as the command it sends; the cursor itself read, with its tests |
| [Vibrate Device](../../docs/scripting/class/vibrate-device.md) | node | Feature Test: scripting; unit: 1 files | works. run: the 10 second limit; in a browser in Play and Preview Build with a stand-in for the vibration call |

### Save Game, Scenes, Game Instance, Global Events, timers

| Page | Kind | What checked it before | Result |
| --- | --- | --- | --- |
| [Save Games](../../docs/scripting/save-games.md) | guide | read as a whole | partly checked. run, and in a browser: fields, a saved actor and a level to come back to, the same in Play and Preview Build; settings page not opened |
| [Game Instance and Subsystems](../../docs/scripting/game-instance.md) | guide | read as a whole | works. run: every lifecycle event in the page's order, timers and delays over a Scene change |
| [Events](../../docs/scripting/events.md) | guide | read as a whole | partly checked. read; the runtime rules hold, the editor's menus were not opened |
| [Event Dispatchers](../../docs/scripting/event-dispatchers.md) | guide | read as a whole | works. read the page against the code and the unit tests that run it: order, bound twice, unbound during a Call, destroyed listener, 64 levels |
| [Objects and lifetime](../../docs/scripting/object-lifetime.md) | guide | read as a whole | works. read the page against the code and the unit tests that run it: what keeps an object, the interval, waiting nodes, destroyed references |
| [Scene Scripts](../../docs/scripting/scene-scripts.md) | guide | read as a whole | works. read the page against the code and the unit tests that run it; the editor side by its browser tests, read |
| [Scene Streaming](../../docs/scenes/streaming.md) | guide | read as a whole | works. run through the nodes: loads, unloads, failures, a Scene change, game pause; placement by the unit tests |
| [Scenes](../../docs/scenes/index.md) | guide | read as a whole | partly checked. read; rules at run time hold, the viewport controls were not opened |
| [Save Game](../../docs/assets/save-game.md) | asset | browser: save-game-parity; Feature Test: scripting; unit: 21 files | partly checked. in a browser: Add Field, its type and name; linked Data Definition and the Map settings only by existing tests, not read closely |
| [Global Event](../../docs/assets/global-event.md) | asset | browser: global-event; Feature Test: code, scripting; unit: 21 files | works. read the page against the code and the unit tests that run it: order, called before Begin Play, destroyed or loaded during a call, every kind of receiver |
| [Scene](../../docs/assets/scene.md) | asset | browser: black-bars-world-size, code-components and 61 more; Feature Test: scripting; unit: 129 files | partly checked. read against the code and its tests, not opened in the editor |
| [Save Game](../../docs/components/save-game.md) | component | browser: save-game-parity, save-game-workflow; Feature Test: code, scripting; unit: 34 files | fault for the owner. in a browser: added, Save Hp ticked, restored; spawned actors are saved without being registered, unlike the page |
| [Scene Streaming](../../docs/components/scene-streaming.md) | component | unit: 24 files | page corrected. run, and Target Scene picked in a browser; a new Target Scene needs an unload first, which the page had wrong |
| [Add Days to Date](../../docs/scripting/class/add-days-to-date.md) | node | unit: 1 files | works. read the page against the code and the unit tests that run it: month ends, leap year, month 13, negative days, a date never set |
| [Bind Event to Event Dispatcher](../../docs/scripting/class/bind-event-to-event-dispatcher.md) | node | Feature Test: scene-scripts, scripting and 1 more; unit: 21 files | works. read the page against the code and the unit tests that run it: order, bound twice, unbound during a Call, destroyed listener, 64 levels |
| [Call Custom Event](../../docs/scripting/class/call-custom-event.md) | node | browser: qa-custom-events; Feature Test: scripting; unit: 25 files | works. read the page against the code and the unit tests that run it: empty target, inherited events, a run that waits while the event runs again |
| [Call Event Dispatcher](../../docs/scripting/class/call-event-dispatcher.md) | node | Feature Test: code, scripting; unit: 12 files | works. read the page against the code and the unit tests that run it: order, bound twice, unbound during a Call, destroyed listener, 64 levels |
| [Call Global Event](../../docs/scripting/class/call-global-event.md) | node | browser: global-event; Feature Test: scripting; unit: 9 files | works. read the page against the code and the unit tests that run it: order, called before Begin Play, destroyed or loaded during a call, every kind of receiver |
| [Call Parent Event](../../docs/scripting/class/call-parent-event.md) | node | unit: 19 files | works. read the page against the code and the unit tests that run it: empty target, inherited events, a run that waits while the event runs again |
| [Change Scene](../../docs/scripting/class/change-scene.md) | node | browser: scene-change-keeps-shared-assets; Feature Test: scripting; unit: 8 files | fault fixed. run: none, unknown, missing file, twice in a tick, reload, on every Tick; asking on every Tick restarted the load for ever |
| [Clear and Invalidate Timer by Handle](../../docs/scripting/class/clear-and-invalidate-timer-by-handle.md) | node | unit: 2 files | works. run by the unit tests: the event stops and the Handle variable reads empty; an unconnected Handle does nothing |
| [Clear Timer by Handle](../../docs/scripting/class/clear-timer-by-handle.md) | node | unit: 1 files | works. run in a graph, readouts at every frame: twice in a row, inside the timer's own event, an unconnected Handle |
| [Create Event](../../docs/scripting/class/create-event.md) | node | unit: 12 files | works. read the page against the code and the unit tests that run it: order, bound twice, unbound during a Call, destroyed listener, 64 levels |
| [Days Between Dates](../../docs/scripting/class/days-between-dates.md) | node | unit: 1 files | works. read the page against the code and the unit tests that run it: month ends, leap year, month 13, negative days, a date never set |
| [Delay One Tick](../../docs/scripting/class/delay-one-tick.md) | node | unit: 3 files | works. run: from Event Tick, at dilation 0, in the frame that pauses the game (goes on when it resumes) |
| [Delay](../../docs/scripting/class/delay.md) | node | browser: add-node-search-focus, graph-keyboard-links and 5 more; Feature Test: ai, animation and 7 more; unit: 38 files | works. run: 0, negative, dilation 0 and 8, game paused, over a Scene change in the Game Instance; other rules by the unit tests |
| [Delete Save](../../docs/scripting/class/delete-save.md) | node | unit: 1 files | works. run: slot that never existed, a good slot, a damaged slot then saved again; Load Game then gives missing |
| [Does Timer Exist by Handle](../../docs/scripting/class/does-timer-exist-by-handle.md) | node | unit: 1 files | works. run in a graph, readouts at every frame: set, paused, cleared, ended, inside its own event |
| [Event Begin Play](../../docs/scripting/class/event-begin-play.md) | node | browser: add-node-search-focus, array-by-field-nodes and 26 more; Feature Test: ai, animation and 13 more; unit: 189 files | works. run: over a Scene change and a reload of the same Scene; edges by the unit tests |
| [Event Custom](../../docs/scripting/class/event-custom.md) | node | browser: graph-format-delegate, graph-reroute and 1 more; Feature Test: scene-scripts, scripting and 1 more; unit: 57 files | works. read the page against the code and the unit tests that run it: empty target, inherited events, a run that waits while the event runs again |
| [Event On Actor Destroyed](../../docs/scripting/class/event-on-actor-destroyed.md) | node | Feature Test: timeline; unit: 11 files | works. run: over a Scene change and a reload of the same Scene; edges by the unit tests |
| [Event On End](../../docs/scripting/class/event-on-end.md) | node | browser: save-game-parity; unit: 9 files | works. run: order over Play, a Scene change, a reload of the same Scene and Stop, in the Game Instance and both subsystem kinds |
| [Event On First Scene Loaded](../../docs/scripting/class/event-on-first-scene-loaded.md) | node | browser: save-game-parity, startup-context-loss; Feature Test: scripting; unit: 6 files | works. run: order over Play, a Scene change, a reload of the same Scene and Stop, in the Game Instance and both subsystem kinds |
| [Event On Game Loaded](../../docs/scripting/class/event-on-game-loaded.md) | node | Feature Test: scripting; unit: 3 files | works. read the page against the code and the unit tests that run it: runs on the Game Instance and Game Subsystems only, also when the actors were skipped |
| [Event On Init](../../docs/scripting/class/event-on-init.md) | node | browser: extension-dialogue; Feature Test: scripting; unit: 13 files | works. run: order over Play, a Scene change, a reload of the same Scene and Stop, in the Game Instance and both subsystem kinds |
| [Event On Save Migration](../../docs/scripting/class/event-on-save-migration.md) | node | unit: 3 files | works. run: two steps in order, a missing step, no steps, outside the event, by a Game Instance |
| [Event On Scene Actor Destroyed](../../docs/scripting/class/event-on-scene-actor-destroyed.md) | node | unit: 4 files | works. read the page against the code and the unit tests that run it: order, layers and streamed Scenes, only leaf classes |
| [Event On Scene Actor Spawned](../../docs/scripting/class/event-on-scene-actor-spawned.md) | node | Feature Test: scripting; unit: 5 files | works. read the page against the code and the unit tests that run it: order, layers and streamed Scenes, only leaf classes |
| [Event On Scene Exit](../../docs/scripting/class/event-on-scene-exit.md) | node | unit: 7 files | works. run: order over Play, a Scene change, a reload of the same Scene and Stop, in the Game Instance and both subsystem kinds |
| [Event On Scene Finish Loading](../../docs/scripting/class/event-on-scene-finish-loading.md) | node | unit: 6 files | works. run: order over Play, a Scene change, a reload of the same Scene and Stop, in the Game Instance and both subsystem kinds |
| [Event On Scene Layer Added](../../docs/scripting/class/event-on-scene-layer-added.md) | node | unit: 3 files | works. read the page against the code and the unit tests that run it: order, layers and streamed Scenes, only leaf classes |
| [Event On Scene Layer Removed](../../docs/scripting/class/event-on-scene-layer-removed.md) | node | unit: 3 files | works. read the page against the code and the unit tests that run it: order, layers and streamed Scenes, only leaf classes |
| [Event On Scene Loaded](../../docs/scripting/class/event-on-scene-loaded.md) | node | unit: 5 files | works. run: order over Play, a Scene change, a reload of the same Scene and Stop, in the Game Instance and both subsystem kinds |
| [Event On Scene Start Loading](../../docs/scripting/class/event-on-scene-start-loading.md) | node | unit: 5 files | works. run: order over Play, a Scene change, a reload of the same Scene and Stop, in the Game Instance and both subsystem kinds |
| [Event On Streamed Scene Loaded](../../docs/scripting/class/event-on-streamed-scene-loaded.md) | node | Feature Test: scripting; unit: 3 files | works. read the page against the code and the unit tests that run it: order, layers and streamed Scenes, only leaf classes |
| [Event On Streamed Scene Unloaded](../../docs/scripting/class/event-on-streamed-scene-unloaded.md) | node | Feature Test: scripting; unit: 3 files | works. read the page against the code and the unit tests that run it: order, layers and streamed Scenes, only leaf classes |
| [Event Tick](../../docs/scripting/class/event-tick.md) | node | browser: compiler-results-open, graph-reroute and 16 more; Feature Test: ai, animation and 6 more; unit: 79 files | partly checked. read; Tick Interval rules read in the code and settled by the unit tests, not run on their own |
| [Format Time](../../docs/scripting/class/format-time.md) | node | unit: 1 files | works. read the page against the code and the unit tests that run it: hours past 24, fractions, negative, not a number |
| [Get Asset Load State](../../docs/scripting/class/get-asset-load-state.md) | node | unit: 3 files | works. run with a stand-in for the host's files; Failed and shared holds by the unit tests |
| [Get Current Frame Count](../../docs/scripting/class/get-current-frame-count.md) | node | Feature Test: scripting; unit: 3 files | works. run by the unit tests: game pause, dilation, first frame, after a Delay of 0 |
| [Get Date Now](../../docs/scripting/class/get-date-now.md) | node | Feature Test: scripting; unit: 1 files | works. read the page against the code and the unit tests that run it: leap day, last day of the year, half-hour zone, daylight saving |
| [Get Delta Seconds](../../docs/scripting/class/get-delta-seconds.md) | node | Feature Test: scripting; unit: 3 files | works. read the page against the code and the unit tests that run it: dilation, long frames, before the first frame |
| [Get Frames per Second](../../docs/scripting/class/get-frames-per-second.md) | node | unit: 3 files | works. read the page against the code and the unit tests that run it: dilation, long frames, before the first frame |
| [Get Game Instance](../../docs/scripting/class/get-game-instance.md) | node | Feature Test: scripting; unit: 5 files | works. read the page against the code and the unit tests that run it: order, layers and streamed Scenes, only leaf classes |
| [Get Game Time in Seconds](../../docs/scripting/class/get-game-time-in-seconds.md) | node | Feature Test: animation, physics and 1 more; unit: 3 files | works. run: pause, dilation 0 to 8, over frames; Scene change read in the code |
| [Get Load Handle Progress](../../docs/scripting/class/get-load-handle-progress.md) | node | browser: graph-node-tooltips; unit: 1 files | works. run with a stand-in for the host's files: loading, loaded, released twice, unknown handle, empty list |
| [Get Load Handle State](../../docs/scripting/class/get-load-handle-state.md) | node | unit: 1 files | works. run with a stand-in for the host's files: loading, loaded, released twice, unknown handle, empty list |
| [Get Local Date Now](../../docs/scripting/class/get-local-date-now.md) | node | Feature Test: scripting; unit: 1 files | works. read the page against the code and the unit tests that run it: leap day, last day of the year, half-hour zone, daylight saving |
| [Get Local Time Now](../../docs/scripting/class/get-local-time-now.md) | node | unit: 1 files | works. read the page against the code and the unit tests that run it: leap day, last day of the year, half-hour zone, daylight saving |
| [Get Migration Field](../../docs/scripting/class/get-migration-field.md) | node | unit: 2 files | works. run: two steps in order, a missing step, no steps, outside the event, by a Game Instance |
| [Get Real Time in Seconds](../../docs/scripting/class/get-real-time-in-seconds.md) | node | Feature Test: scripting; unit: 3 files | works. run by the unit tests: game pause, dilation, first frame, after a Delay of 0 |
| [Get Save Data](../../docs/scripting/class/get-save-data.md) | node | nothing | works. run: returns every field by name, before and after New Game and Load Game |
| [Get Save Field](../../docs/scripting/class/get-save-field.md) | node | browser: save-game-workflow; Feature Test: scripting; unit: 12 files | works. run with 19 field types, single, Array and Map, before and after a load |
| [Get Scene Actor Component](../../docs/scripting/class/get-scene-actor-component.md) | node | browser: scene-scripts; unit: 1 files | works. read the page against the code and the unit tests that run it: each layer copy gets its own actor, component and clip |
| [Get Scene Actor](../../docs/scripting/class/get-scene-actor.md) | node | browser: scene-scripts; unit: 3 files | works. read the page against the code and the unit tests that run it: each layer copy gets its own actor, component and clip |
| [Get Scene Load Progress](../../docs/scripting/class/get-scene-load-progress.md) | node | nothing | works. run frame by frame: load, load again, unload, missing files, no target, a Scene change |
| [Get Scene Loading Progress](../../docs/scripting/class/get-scene-loading-progress.md) | node | Feature Test: scripting; unit: 3 files | works. run: each frame of a Scene change, a reload and a load whose file is missing |
| [Get Scene Reference](../../docs/scripting/class/get-scene-reference.md) | node | unit: 6 files | works. run: each frame of a Scene change, a reload and a load whose file is missing |
| [Get Scene State](../../docs/scripting/class/get-scene-state.md) | node | nothing | works. run frame by frame: load, load again, unload, missing files, no target, a Scene change |
| [Get Timeline Clip](../../docs/scripting/class/get-scene-timeline-clip.md) | node | unit: 2 files | works. read the page against the code and the unit tests that run it: each layer copy gets its own actor, component and clip |
| [Get Subsystem](../../docs/scripting/class/get-subsystem.md) | node | Feature Test: scripting; unit: 3 files | works. read the page against the code and the unit tests that run it: order, layers and streamed Scenes, only leaf classes |
| [Get Target Scene Name](../../docs/scripting/class/get-target-scene-name.md) | node | Feature Test: scripting | works. run: names the Target Scene as set now, also while another one is loaded; empty with none |
| [Get Time Dilation](../../docs/scripting/class/get-time-dilation.md) | node | Feature Test: scripting; unit: 2 files | works. run: reads 8 after setting 9, 0 when frozen |
| [Get Time in Milliseconds](../../docs/scripting/class/get-time-in-milliseconds.md) | node | Feature Test: scripting; unit: 1 files | works. read the page against the code and the unit tests that run it: leap day, last day of the year, half-hour zone, daylight saving |
| [Get Time Now](../../docs/scripting/class/get-time-now.md) | node | Feature Test: scripting; unit: 1 files | works. read the page against the code and the unit tests that run it: leap day, last day of the year, half-hour zone, daylight saving |
| [Get Timer Elapsed Time by Handle](../../docs/scripting/class/get-timer-elapsed-time-by-handle.md) | node | unit: 1 files | works. run in a graph, readouts at every frame: start delay, paused, resumed, slow motion, restarted, -1 with no timer |
| [Get Timer Remaining Time by Handle](../../docs/scripting/class/get-timer-remaining-time-by-handle.md) | node | unit: 1 files | works. run in a graph, readouts at every frame: start delay, paused, resumed, slow motion, restarted, -1 with no timer |
| [Global Event](../../docs/scripting/class/global-event.md) | node | browser: global-event; Feature Test: scripting; unit: 6 files | works. read the page against the code and the unit tests that run it: order, called before Begin Play, destroyed or loaded during a call, every kind of receiver |
| [Is Asset Loaded](../../docs/scripting/class/is-asset-loaded.md) | node | unit: 2 files | works. run with a stand-in for the host's files; Failed and shared holds by the unit tests |
| [Is Game Paused](../../docs/scripting/class/is-game-paused.md) | node | Feature Test: scripting; unit: 2 files | works. run: what ticks on pause, timers, delays; sounds by the unit tests |
| [Is Scene Loaded](../../docs/scripting/class/is-scene-loaded.md) | node | Feature Test: scripting | works. run frame by frame: load, load again, unload, missing files, no target, a Scene change |
| [Is Timer Active by Handle](../../docs/scripting/class/is-timer-active-by-handle.md) | node | unit: 1 files | works. run in a graph, readouts at every frame: set, paused, resumed, ended |
| [Is Timer Paused by Handle](../../docs/scripting/class/is-timer-paused-by-handle.md) | node | unit: 1 files | works. run in a graph, readouts at every frame: set, paused, resumed, ended |
| [List Saves](../../docs/scripting/class/list-saves.md) | node | unit: 1 files | works. run: empty, two slots sorted, another profile, a damaged slot listed as corrupt, no default Save Game gives unavailable |
| [Load Asset (Async)](../../docs/scripting/class/load-asset-async.md) | node | unit: 7 files | works. run with a stand-in for the host's files: ready, failed, nothing chosen, an engine Class; blocking holds the game |
| [Load Asset (Blocking)](../../docs/scripting/class/load-asset-blocking.md) | node | unit: 2 files | works. run with a stand-in for the host's files: ready, failed, nothing chosen, an engine Class; blocking holds the game |
| [Load Assets (Async)](../../docs/scripting/class/load-assets-async.md) | node | Feature Test: rendering; unit: 1 files | works. read the page against the code and the unit tests that run its requests |
| [Load Assets (Blocking)](../../docs/scripting/class/load-assets-blocking.md) | node | unit: 1 files | works. read the page against the code and the unit tests that run its requests |
| [Load Class (Async)](../../docs/scripting/class/load-class-async.md) | node | unit: 2 files | works. run with a stand-in for the host's files: ready, failed, nothing chosen, an engine Class; blocking holds the game |
| [Load Class (Blocking)](../../docs/scripting/class/load-class-blocking.md) | node | unit: 2 files | works. run with a stand-in for the host's files: ready, failed, nothing chosen, an engine Class; blocking holds the game |
| [Load Game](../../docs/scripting/class/load-game.md) | node | Feature Test: scripting; unit: 4 files | fault fixed. run: missing, damaged, newer save, other Scene and back; a Class without a script made every load fail |
| [Load Scene (Async)](../../docs/scripting/class/load-scene-async.md) | node | Feature Test: scripting; unit: 2 files | page corrected. run: twice, while unloading, missing files, other Physics World, itself, no target; what a second Load does was missing |
| [Load Scene (Blocking)](../../docs/scripting/class/load-scene-blocking.md) | node | nothing | page corrected. run: twice, while unloading, missing files, other Physics World, itself, no target; what a second Load does was missing |
| [New Game](../../docs/scripting/class/new-game.md) | node | unit: 2 files | works. run: fields back to defaults, spawned actors removed; placed actors read in the unit tests |
| [Pause Timer by Handle](../../docs/scripting/class/pause-timer-by-handle.md) | node | unit: 2 files | works. run in a graph, readouts at every frame: twice, inside its own event, after the timer ended |
| [Quit Game](../../docs/scripting/class/quit-game.md) | node | Feature Test: scripting; unit: 3 files | works. read the page against the code and the unit tests that run it: nodes after it run, the session ends after the frame; app and browser behaviour not run |
| [Register Save Actor](../../docs/scripting/class/register-save-actor.md) | node | unit: 1 files | fault fixed. run over two sessions; registering an actor in the Event Tick that spawned it failed with an error |
| [Register Save Migration](../../docs/scripting/class/register-save-migration.md) | node | unit: 1 files | page corrected. run: gap, registered twice, the current version; the allowed From Version was missing from the page |
| [Release Load Handle](../../docs/scripting/class/release-load-handle.md) | node | unit: 1 files | works. run with a stand-in for the host's files: loading, loaded, released twice, unknown handle, empty list |
| [Request Load (Async)](../../docs/scripting/class/request-load-async.md) | node | unit: 3 files | works. run with a stand-in for the host's files: loading, loaded, released twice, unknown handle, empty list |
| [Retriggerable Delay](../../docs/scripting/class/retriggerable-delay.md) | node | unit: 1 files | works. run: called on three frames in a row runs once after the last; each object on its own by the unit tests |
| [Save Game](../../docs/scripting/class/save-game.md) | node | Feature Test: scripting; unit: 4 files | fault for the owner. run: slots, profiles, two at once, damaged slot, while paused; fails once an Actor Reference field names a destroyed actor |
| [Set Game Paused](../../docs/scripting/class/set-game-paused.md) | node | Feature Test: scripting; unit: 2 files | works. run: what ticks on pause, timers, delays; sounds by the unit tests |
| [Set Migration Field](../../docs/scripting/class/set-migration-field.md) | node | unit: 3 files | fault fixed. run; setting a Class or Asset field to None made the whole load fail |
| [Set Save Field](../../docs/scripting/class/set-save-field.md) | node | browser: save-game-workflow; Feature Test: scripting; unit: 8 files | fault fixed. run with 19 field types, single, Array and Map; a Class or Asset field could not be set to None |
| [Set Time Dilation](../../docs/scripting/class/set-time-dilation.md) | node | Feature Test: scripting; unit: 4 files | works. run: 0, 0.5 and 9 (kept at 8) on timers, delays and game time, from the next frame |
| [Set Timer by Event](../../docs/scripting/class/set-timer-by-event.md) | node | browser: graph-format-delegate; unit: 2 files | works. run: 0 and negative Time, set again, start delay, shorter than a frame (64 runs), dilation, pause, Scene change, destroyed owner |
| [Unbind All Events From Event Dispatcher](../../docs/scripting/class/unbind-all-events-from-event-dispatcher.md) | node | unit: 2 files | works. read the page against the code and the unit tests that run it: order, bound twice, unbound during a Call, destroyed listener, 64 levels |
| [Unbind Event From Event Dispatcher](../../docs/scripting/class/unbind-event-from-event-dispatcher.md) | node | unit: 2 files | works. read the page against the code and the unit tests that run it: order, bound twice, unbound during a Call, destroyed listener, 64 levels |
| [Unload Asset](../../docs/scripting/class/unload-asset.md) | node | unit: 2 files | works. run with a stand-in for the host's files; Failed and shared holds by the unit tests |
| [Unload Scene (Async)](../../docs/scripting/class/unload-scene-async.md) | node | Feature Test: scripting | page corrected. run: while loading, twice, with nothing loaded; that case was missing from the page |
| [Unload Scene (Blocking)](../../docs/scripting/class/unload-scene-blocking.md) | node | nothing | page corrected. run: while loading, twice, with nothing loaded; that case was missing from the page |
| [Unpause Timer by Handle](../../docs/scripting/class/unpause-timer-by-handle.md) | node | unit: 2 files | works. run in a graph, readouts at every frame: counts on from where it stopped, twice in a row |
| [Wait for Load Handle](../../docs/scripting/class/wait-for-load-handle.md) | node | unit: 1 files | works. run with a stand-in for the host's files: loading, loaded, released twice, unknown handle, empty list |

### Audio at run time

| Page | Kind | What checked it before | Result |
| --- | --- | --- | --- |
| [Audio](../../docs/audio/index.md) | guide | read as a whole | fault for the owner. run: with over 32 sounds waiting for the first click the oldest, often the music, are lost; page also corrected |
| [Mixing](../../docs/audio/mixing.md) | guide | read as a whole | page corrected. in a browser: the gain chain, reverb and muffling; the page said set volumes last the whole session |
| [Spatial Audio](../../docs/audio/spatial-audio.md) | guide | read as a whole | works. in a browser: distance, panning, cone, HRTF and Doppler in Play and Preview Build |
| [Audio](../../docs/assets/audio.md) | asset | browser: audio-project, keyboard-main-paths; Feature Test: audio, layout; unit: 84 files | works. in a browser: Volume edited and heard, Decoded and Streamed played; clip weights and random pitch read with their unit tests |
| [Audio Channel](../../docs/assets/audio-channel.md) | asset | browser: p16-audio; Feature Test: audio; unit: 19 files | page corrected. in a browser: volumes, reverb and muffling taken from a parent channel; the page did not say children take its effects |
| [Audio Mixer](../../docs/assets/audio-mixer.md) | asset | browser: p16-audio; Feature Test: audio; unit: 14 files | works. in a browser: Global Volume edited in the Mixer window and heard in Play and Preview Build |
| [Sound Attenuation](../../docs/assets/sound-attenuation.md) | asset | browser: audio-project, p16-audio; Feature Test: audio; unit: 16 files | works. in a browser: Max Radius edited and heard, Linear levels, cone, HRTF; other falloff shapes read with their unit tests |
| [Audio](../../docs/components/audio.md) | component | Feature Test: audio; unit: 43 files | fault fixed. run: a sound played again, or a Scene restarted, during a game pause was heard; the page now says what Loop and Audio change |
| [Event On Audio Finished](../../docs/scripting/class/event-on-audio-finished.md) | node | unit: 5 files | page corrected. in a browser: once per play, never for a loop; the page did not say it never runs for Play Sound |
| [Fade In Sound](../../docs/scripting/class/fade-in-sound.md) | node | unit: 1 files | works. run: zero, negative and long fades, clamped, over a fade out, in slow motion; in a browser: levels in Play and Preview Build |
| [Fade Out Sound](../../docs/scripting/class/fade-out-sound.md) | node | unit: 1 files | works. run: zero, negative, paused, over a fade in; in a browser: levels in Play and Preview Build, also in slow motion |
| [Get Channel Volume](../../docs/scripting/class/get-channel-volume.md) | node | Feature Test: audio | works. read: page against code and the unit tests that cover the mixer, unlisted channels and Scene loads |
| [Get Global Volume](../../docs/scripting/class/get-global-volume.md) | node | Feature Test: audio | works. read: page against code and the unit tests that cover the mixer, the console and Scene loads |
| [Get Sound Pitch](../../docs/scripting/class/get-sound-pitch.md) | node | unit: 1 files | works. run: compiled graphs, clamped at 0.25 and 4, 1 by default, 0 once stopped |
| [Get Sound Volume](../../docs/scripting/class/get-sound-volume.md) | node | unit: 1 files | works. run: compiled graphs before, during and after fades, clamped, paused and stopped |
| [Is Sound Paused](../../docs/scripting/class/is-sound-paused.md) | node | Feature Test: audio | works. run: compiled graphs while playing, paused, resumed, stopped, and with no sound |
| [Is Sound Playing](../../docs/scripting/class/is-sound-playing.md) | node | Feature Test: audio | works. run: compiled graphs while playing, paused, faded out, stopped, and with no sound |
| [Pause Sound](../../docs/scripting/class/pause-sound.md) | node | Feature Test: audio; unit: 1 files | fault fixed. in a browser: a pitched sound or looping Streamed music went on from the wrong place after a pause |
| [Play Sound at Location](../../docs/scripting/class/play-sound-at-location.md) | node | unit: 1 files | works. run: compiled graphs; in a browser: panning and falloff levels in Play and Preview Build |
| [Play Sound](../../docs/scripting/class/play-sound.md) | node | Feature Test: audio; unit: 12 files | page corrected. run and in a browser: twice, no asset, clamping, levels; the page left out that a key press also starts sound |
| [Resume Sound](../../docs/scripting/class/resume-sound.md) | node | unit: 1 files | fault fixed. in a browser: a pitched sound or looping Streamed music went on from the wrong place after a pause |
| [Set Channel Volume](../../docs/scripting/class/set-channel-volume.md) | node | Feature Test: audio; unit: 4 files | page corrected. in a browser: parent and child levels; the page did not say a Scene change undoes it |
| [Set Global Volume](../../docs/scripting/class/set-global-volume.md) | node | unit: 4 files | page corrected. in a browser: levels; the page did not say a Scene change undoes it |
| [Set Sound Pitch](../../docs/scripting/class/set-sound-pitch.md) | node | unit: 1 files | fault fixed. in a browser: a Streamed sound with low pitch and strong Doppler stopped the game for good; now kept in range |
| [Set Sound Volume](../../docs/scripting/class/set-sound-volume.md) | node | unit: 1 files | works. run: clamped, ends a fade, on paused and stopped sounds; in a browser: levels in Play and Preview Build |
| [Stop Sound](../../docs/scripting/class/stop-sound.md) | node | Feature Test: audio | works. run: compiled graphs, twice and with no handle; in a browser: levels in Play and Preview Build |
