# Audit of physics, Scenes and projects at run time

**State: both parts are done. Part 1 (physics) is reviewed, and its fixes are on the clean branch `agent/physics-audit-clean-s15g`. Part 2 (Scenes and projects) is at the end of this report and can be reviewed. Its checks are there too.**

Branch: `agent/feature-audit-physics-scenes-s15a`, cut from `main` at `f78f036949`. It touches nothing that `agent/gameplay-audio-clean-s15b` fixes.

How I measured: a game runs without a browser on the two native physics engines, Havok for 3D and Rapier for 2D. Code in its ticks uses the calls the nodes compile to. Every case ran in both worlds, so a difference between them shows at once.

# Part 1: Physics

## Fixed

| Commit | What was wrong | What happens now | Its test before |
| --- | --- | --- | --- |
| `5c90cc2b37` | **3D:** an actor with two triggers heard every overlap on its first one, once. An enemy's "attack" trigger stayed silent, or its "attack" event ran as someone entered the wide "notice" one. **2D:** a trigger began twice for an actor with two Colliders | A Collider begins with another actor as the first of its shapes enters, and ends as the last leaves | 8 tests |
| `8215125997` | **3D:** On Hit always ran on an actor's first Collider, whichever was touched. **2D:** it ran several times a step for an actor with several Colliders | On Hit runs on the Collider that is touched, once a step for each other actor | 5 tests |
| `80e2979186` | **3D:** a crate asleep on a slope did not feel a new Friction, its own or the slope's, until something touched it | It starts to slide | 2 tests |
| `bee9e0122b` | **2D:** a body at rest with Gravity Scale 0 did not fall once a script set it to 1 | It falls | 1 test |

For the reviewer: the first two change `havok-contacts.ts` most. Havok's events name the shapes that met. For a compound they give a path into it, which Havok itself resolves. That replaces a guess by distance, which only served bodies that host other actors' shapes. An old test had written the fault down (a visitor standing on `own` was reported on `hosted`), so I corrected it.

Pages: `3278d926a7` (solid tiles are an outline) and `68b9b074e0` (a fast 2D body and a thin trigger). `6449373645` adds tests for what the pages claim and nothing held yet.

## Ledger

Both worlds, unless it says otherwise.

| Claim | Measured |
| --- | --- |
| Responses | All 7 pairings of Block, Overlap and Ignore take the weaker one, both ways round, and a change of the masks counts at once |
| Begin and End Overlap | Once each: falling through, starting inside, asleep inside for 5 seconds, teleported out and in, collision off and on, Static and Dynamic again, trigger off and on, destroyed inside, spawned inside (Dynamic, Kinematic, pushed in its Begin Play). An actor destroyed in its own Begin Play raises nothing |
| On Hit | 60 a second on both actors and for each Collider that touches, also asleep. A Kinematic body against a Static one too. None against a trigger |
| Line Trace | Every Channel, Actors to Ignore, the nearest hit, the start inside a body (distance 0, normal backwards), the same start and end (no hit), a miss (zeros) |
| Sphere, Box and Capsule Trace | Distances to the unit, turned shapes, the start inside a body. The Multi traces list each actor once, nearest first, 64 at most |
| Overlap queries | Turned shapes, triggers included. Box at most 64, Sphere no limit (80 of 80) |
| Colliders that ignore everything | Still found by traces and overlaps, as the page says |
| Impulse, Force, Torque | The same at 30, 60 and 144 frames a second: 150, 148 to 150, and the same spin |
| Fast bodies | 2,000, 7,000 and 19,000 units a second against a wall 2 units thick, from three starting points, at 30, 60 and 144 frames a second, in both worlds: stopped in all 54 runs, and no body was past the wall in any frame |
| Friction | The smaller of the two: 3 of 3 pairs. Changed while sliding, it counts at once |
| Restitution | The larger of the two: 0.8 rises to 126 of 128 units, 1 to 194 of 200 |
| Mass | 4 times the mass, a quarter of the speed. The centre of mass follows the solid shapes: a push does not turn a body of two boxes, and it spins about its middle |
| Gravity | Scene gravity of any direction, Gravity Scale 0, 1 and 2, changed at run time |
| Damping | 1 takes 400 to 143 (3D) and 146 (2D) in a second, as it should (147) |
| Limits | 20,000 units a second in 3D, 5,730 degrees a second in 3D and 2,700 in 2D |
| Waking | By an impulse, a velocity, a force, a freed lock, a floor that is moved, destroyed, shrunk, made a trigger or loses its collision, and a joint that ends or is changed |
| Set Motion Type | Kinematic and Static hold the place, Dynamic falls on from rest. A push on a body that is not Dynamic warns once |
| Constraints | Fixed, Ball Socket (length 100.0 of 100), Hinge with limits (45.1 and 45.0 of 45) and without, Distance (150 of 150, in 3D only: 2D has none), Collide Connected, two Dynamic bodies, Set Connected Actor in the game, and the three warnings for a joint that joins nothing |
| Sprite Collision | Box, Circle (radius by the width), Polygon with a corner inwards, Chain, Light Only (never found), Physics Only, a scaled actor, another Sprite set in the game |
| Tilemaps | A body slides over 8 tile seams at exactly its speed and height. A ramp tile, scaled maps, a fast body, Set Tile and Clear Tile under a sleeping body |

Not measured again, since tests hold it already: layers and presets in the editor, Lock Position and Lock Rotation, slow bodies that come to rest, trigger weight, Event Physics Tick, and physics in a Scene Layer. Left out as you asked: pushing by a Kinematic body, Move Character, Ragdoll, Move to.

## After the review

Branch to take: `agent/physics-audit-clean-s15g`, head `7f3435719f`. It is cut from `main`, merges `896d70b58f`, and has the audit's commits and these fixes. It can be merged whole.

| Point | Commit | Result |
| --- | --- | --- |
| B1 | `6b1f033a29` | The query asks from the smaller body again. **The fault itself cannot happen:** Havok's collector has no limit of 16. I asked it for up to 2,500 shapes with room for 16, and it returned them all. Only room for 1 is a real limit. So the tests (20 other shapes, on bodies of their own and on one, in both id orders) passed before too. The comments that named a limit are corrected |
| B2 | `8fdb94b43f` | The five calls use `$setVariableOn` |
| S1, S2, S3 | `820dfc8e89` | See below |
| S4 | `6771403003` | The Code page says it: `hit`, `beginOverlap` and `endOverlap` run for each Collider that touches, in 3D as in 2D. An actor on three Colliders gets three hits a step where it got one |
| S5 | `ff791487d5` | The path is remembered by all 64 bits |
| S6 | `4957b8e054`, `6050315139` | The way back after a refused Friction keeps a Static body's overlaps: the End was lost before. What a new Friction costs is in `physics.md`. The unused field and the old comment are gone |
| S7 | `68fe73cd7c` | Only neighbouring whole tiles are a hollow outline |
| S8 | `c00154d620` | The tests ask the engine whether the body sleeps |

- **S1:** a side that waits for a later Begin now ends after all when that Begin is dropped, and its count goes with the actor. I could not bring the fault about in a game: an actor that **Destroy Actor** removes leaves only after the events of the step, so its second Collider still begins. The test holds that order.
- **S2:** a changed mask or trigger flag ends and begins for both sides, whatever the number of their Colliders. I found a difference between the worlds there: in 3D a change of one Collider restarted the overlaps of the whole body, in 2D only its own. 3D now does as 2D does, also when a Collider is removed.
- **S3:** the step makes no keys for hits, reads no JSON for them, and asks each resting body once whether it sleeps.

Measured with 100 tables on four legs, asleep, with On Hit on every leg (median of 600 steps):

| | Hits a step | Time | Memory | Sleep checks |
| --- | --- | --- | --- | --- |
| `main` with `896d70b58f` | 200 | 0.42 ms | 200 KiB | 100 |
| My first version | 500 | 1.11 ms | 540 KiB | 400 |
| Now | 500 | 0.84 to 0.88 ms | 344 KiB | 100 |

So a step costs twice as much as on `main` in this case, because it raises two and a half times the hits. A single hit costs less than before.

**The limit of 16** in overlaps and Kinematic hits does not exist, on `main` neither. A Kinematic plate on 40 posts reports all 40. There is nothing to fix or to write on a page.

**Follow-ups to the clean gameplay branch** are on `agent/gameplay-followups-s15d`, cut from `62e9cef726`: `f7d0494f12` (R1, the lost pass of a backwards slot animation; 2 tests failed before, and Sync Groups still fire exactly once) and `9f23782e38` (R2, the page).

### Checks at `7f3435719f`

| Check | Result |
| --- | --- |
| All tests of the runtime | 279 files, 4,114 passed, 31 skipped |
| Physics, animation graph, core, nodes, compiler, object model, bridge, input, and the renderer's audio and animation | 341 files, 5,307 passed, 8 skipped |
| Editor, Feature Test, docs, player | 146 files, 2,160 passed, 1 skipped |
| Tooling | 315 of 315 |
| Browser: physics, constraints, tilemaps, touch and click traces, overlaps, Ragdoll, Movement | 22 of 22 |
| Types of nine packages, the player and the editor, eslint, public hygiene, import cycles | Clean |

All ran at `6771403003`, where one editor test failed: it expected a Collider to begin twice for an actor with two Colliders, which is the fault fixed here. `7f3435719f` corrects that test, and the editor group ran again on it. I had not run that group with Part 1.

## Questions for the owner

1. **Should a change of the Scene's gravity wake what is at rest?** A script that turns gravity round leaves every crate that lies still where it is, until something touches it. Both worlds do this, and our pages do not mention it.
   - *Recommended:* wake every Dynamic body when gravity changes. I know of no game that wants it otherwise.
   - Leave it, as Unity does and, as far as I know, Unreal too, and say so on the page.
2. **Should solid tiles be solid inside?** They are an outline, so that bodies slide over tile edges. A body inside them (placed there, or a tile set onto it by Set Tile) sinks to the bottom of the ground, and traces and overlaps find nothing there. The page says so now.
   - *Recommended:* traces and overlaps find the inside too, and bodies stay as they are. This is the small part, and the one that digging and building games meet first.
   - Solid for bodies as well: they are pushed out. This costs more in big maps, and the seams need care.
   - Leave it at the page.
3. **One-way platforms?** Haptic has none, in no page and no setting. Jumping up through a platform needs a script that switches collision layers.
   - *Recommended:* a **One Way** toggle on 2D Colliders and on a Tileset's shapes, as its own task.
   - Leave it out.

# Part 2: Scenes and projects

On `agent/feature-audit-physics-scenes-s15a`, after the physics commits:

| Commit | What |
| --- | --- |
| `4e3bc70363` | The one fault, below |
| `096c1ee71a` | Page: when a deferred spawn enters the game from Event Tick, and that it enters the Scene loaded then |
| `dc27bbeba6` | Page: a pause and the time dilation stay after Change Scene |
| `fdde98b903` | Test: the settings of a package and a Preview Build against Play |

## Fixed

**Begin Play after Change Scene.** At the start of the game each actor begins, then its components, then the next actor. After a script's Change Scene all actors began first and all components after them. So an actor that asks another one's component in its Begin Play found it ready on the first play and not ready once the level was loaded again. Now it is the order of the start, always. The test failed before. Unreal Engine also begins each actor together with its components.

## Ledger

How I measured the life cycle: two Scenes, a streamed one, a Game Instance, two Game Subsystems, a Scene Subsystem, Scene Scripts, actors with components and an attached actor, each writing down its events.

| Claim | Measured |
| --- | --- |
| Start | Game Subsystems' On Init, the Game Instance's, Scene Start Loading, the Scene Subsystem's On Init, the Scene Script's Begin Play, then each actor with its components. Then Finish Loading, First Scene Loaded and the Scene Subsystem's On Scene Loaded |
| Change Scene | The Scene Subsystem's On End, the Scene Script's Destroyed, On Scene Exit, then each actor's components and the actor. The Game Instance goes on, and First Scene Loaded does not run again. The same for the Scene one is in |
| Two changes in one tick | Both run in full, in order |
| Stop | The Scene ends as for a change, then the Game Instance's On End, then the Game Subsystems' in reverse. Actors run no Event On Actor Destroyed, components do |
| What a change keeps | The Game Instance with its Delays, a pause, the time dilation. Gone: every actor, also spawned ones |
| Scene Streaming | The actors appear and begin together, then On Streamed Scene Loaded. Unloading removes only them. Destroying the streaming actor unloads its Scene |
| Spawn Actor | From Event Tick the actor enters after the running ticks, in the same frame, and from Begin Play at once. Spawned and destroyed in one tick, it begins once and is destroyed once |
| Destroy Actor | Components first, then the actor, once, also when asked twice. In its own Begin Play too. What it spawns in its Destroyed event begins as usual |
| Deferred spawn | Not found before it is finished. Finished twice: one error |
| References and attached actors | A child of a destroyed actor has no parent any more, and Get Parent says so |
| Project settings | 18 settings at other values than their defaults reach a package and a Preview Build as Play takes them: frame cap, physics, collision presets, 2D, audio, palettes, focus, fonts, loop detection and touch size |
| Scene settings | By reading: Play and the player give each Scene to the same function of the renderer and to the same runtime. What starts a game is one typed list in which every host has to name every field |
| Preview Build against export | By reading: one player and one exporter. They differ only in the debug tools |

Not measured again, since tests hold them: Actor Tags, destroyed references, collection of created objects, streaming that fails or is cancelled, and plugins that a preset leaves out. Haptic has no Game Mode and no child actors inside a Class.

Of `docs/projects`, most pages are about the editor. I checked what they say about Play and export only.

## Checks of Part 2 at `fdde98b903`

| Check | Result |
| --- | --- |
| All tests of the runtime | 280 files, 4,101 passed, 31 skipped |
| Physics, animation graph, core, nodes, compiler, object model, bridge, input, and the renderer's audio and animation | 341 files, 5,268 passed, 8 skipped |
| Editor, Feature Test, docs, player | 145 files, 2,191 passed, 1 skipped, **1 failed** |
| Tooling | 315 of 315 |
| Browser: Preview Build, settings in an export, saves and Change Scene, Scene modes | 25 of 25 |
| Types of nine packages, the player and the editor, eslint, public hygiene, import cycles | Clean |

The test that failed is the one that expects a Collider to begin twice for an actor with two Colliders. `7f3435719f` on the clean physics branch corrects it. This audit branch has the physics commits as they were before the review, without that correction.

**To take Part 2:** its four commits (`4e3bc70363`, `096c1ee71a`, `dc27bbeba6`, `fdde98b903`) apply without a conflict on `agent/physics-audit-clean-s15g` at `7f3435719f`. I tried it: the tests of Begin Play, Change Scene, streaming, the export and Code events pass there, 114 of 114, the one above among them.

## Questions for the owner

4. **Should Change Scene end a pause and a time dilation?** Both stay today, and a test holds the pause on purpose. So a "Main Menu" button in a pause menu leads to a Scene that stands still, until the game ends the pause itself. The page says so now.
   - *Recommended:* both start afresh with the new Scene, as in Unreal Engine, where they belong to the level.
   - Only the pause ends.
   - Leave it at the page.
5. **Should an actor stay where it is when its parent is destroyed?** Its location now counts from the world's origin, so it can jump. Our page says so and advises to detach it first, which moves it the same way.
   - *Recommended:* it keeps its place in the world, as in Unreal Engine.
   - Leave it.

Skills used: writing-tests, babylonjs, wait-efficiently.
