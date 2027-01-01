# Audit of physics, Scenes and projects at run time

**State: both parts are reviewed. Part 1 (physics) is on the clean branch `agent/physics-audit-clean-s15g`. Part 2 (Scenes and projects), the follow-ups to both reviews and the fix for a destroyed parent are on the clean branch `agent/scenes-audit-clean-s15h`, which comes after it: see "After the review of Part 2".**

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

**Players should not have seen it:** the fault needs a runtime without a Scene loader, and Play, a Preview Build and an export all have one. The commit message does not say so.

## Ledger

How I measured the life cycle: two Scenes, a streamed one, a Game Instance, two Game Subsystems, a Scene Subsystem, Scene Scripts, actors with components and an attached actor, each writing down its events.

| Claim | Measured |
| --- | --- |
| Start | Game Subsystems' On Init, the Game Instance's, Scene Start Loading, the Scene Subsystem's On Init, the Scene Script's Begin Play, then each actor with its components. Then Finish Loading, First Scene Loaded and the Scene Subsystem's On Scene Loaded |
| Change Scene | The Scene Subsystem's On End, the Scene Script's Destroyed, On Scene Exit, then each actor's components and the actor. The Game Instance goes on, and First Scene Loaded does not run again. The same for the Scene one is in |
| Two changes in one tick | In Play, a Preview Build and an export the latest wins: Scenes load on demand there. (I had measured a runtime without a Scene loader, where both run.) |
| Stop | The Scene ends as for a change, then the Game Instance's On End, then the Game Subsystems' in reverse. Actors run no Event On Actor Destroyed, components do |
| What a change keeps | The Game Instance with its Delays, a pause, the time dilation. Gone: every actor, also spawned ones |
| Scene Streaming | The actors appear and begin together, then On Streamed Scene Loaded. Unloading removes only them. Destroying the streaming actor unloads its Scene |
| Spawn Actor | From Event Tick the actor enters after the running ticks, in the same frame, and from Begin Play at once. Spawned and destroyed in one tick, it begins once and is destroyed once |
| Destroy Actor | Components first, then the actor, once, also when asked twice. In its own Begin Play too. What it spawns in its Destroyed event begins as usual |
| Deferred spawn | Not found before it is finished. Finished twice: one error |
| References and attached actors | A child of a destroyed actor has no parent any more, and Get Parent says so. It keeps its place since `44eadf3aa3` |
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

## After the review of Part 2

Branch to take: `agent/scenes-audit-clean-s15h`, head `ef7eebcdf4`. It is cut from `agent/physics-audit-clean-s15g` and merges `main` at `5ab9b56261`. It can be merged whole, after that one. `347590769b` is not on it: the physics branch has the same commit as `7a8ca43832`.

| Commit | What |
| --- | --- |
| `6ea4fddb0a`, `35c3380ba5`, `0a6e301650`, `5ad94a31eb` | Part 2's four commits |
| `44eadf3aa3` | An actor keeps its location, rotation and scale in the world when its parent is destroyed |
| `22493fccc5` | A1: a lost End, with a fault that its test found |
| `83bb94afef` | A2: what hit events cost |
| `a1e4c48a90` | A3: the cache for hit paths |
| `ef7eebcdf4` | The settings test covers the rendering settings |

**The destroyed parent.** 12 of its 16 tests failed before: a child at a turned and scaled parent, a child of a child, both destroyed in one tick in either order, a move of the child or the parent in the same tick, and bodies in both physics worlds. A browser test runs the same game in Play, a Preview Build and an export.
- The child is still attached while the parent's Event On Actor Destroyed runs, and what that event does to it stays.
- A Dynamic child goes on from where its body is, with its speed.
- **Not covered:** an actor on a bone. Only the renderer knows where a bone is, so such an actor is left at the destroyed actor's own place, not at the bone. The page says so.
- Actors in a Scene Layer are left out, since their parent lays them out.

**A1.** The test found one more fault: in 3D, an actor that left in the middle of a step's events was forgotten before the step that would report its End, so the trigger never heard it. It is forgotten one step later now. The test fails without either half: in 2D without the one, in 3D without the other. **Destroy Actor** cannot bring it about, as before.

**A2.** For 100 tables asleep on four legs the test counts 100 questions whether a body sleeps and 500 hits in a step. The Collision page and the page of Event On Hit say what bodies at rest cost.

**A3.** The cache is used: while a body on four Colliders slides for a second, all five of its contacts are reported and the engine is not asked once. Without the cache the test fails.

**The settings test** now compares 20 game settings and 12 rendering settings. The rendering settings are compared with what Play's own function gives. The others are compared with a list written after what Play passes on, and the test's name says which they are. The Scene Layers' Post Process stack is the only one left at its default there; another test has it.

`change-scene.md` has the bullet on the pause and `main`'s bullet on sounds.

### Checks at `ef7eebcdf4`

| Check | Result |
| --- | --- |
| All tests of the runtime | 281 files, 4,176 passed, 31 skipped |
| Physics, animation graph, core, nodes, compiler, object model, bridge, input, and the renderer's audio and animation | 342 files, 5,341 passed, 8 skipped |
| Editor, Feature Test, docs, player | 147 files, 2,207 passed, 1 skipped |
| Tooling | 315 of 315 |
| Browser: the destroyed parent in all three hosts, Preview Build, saves and Change Scene, settings in an export | 15 of 15 |
| Types of nine packages, the player and the editor, eslint, public hygiene, import cycles | Clean |

## Follow-ups to the destroyed parent

Branch to take: `agent/scenes-followups-s15l`, head `0119d88c8b`, cut from `ef7eebcdf4`. `41bac6808d` and `8714d89be3` are accepted. `bbcc5853f2` was wrong and `0119d88c8b` mends it, so take both or neither.

**The mend, `0119d88c8b`.** You were right: I worked every local value back from an approximated place, also where nothing was slanted.
- The code compares the child's exact matrix with the location, rotation and scale it keeps. Only when they differ is anything attached to it touched.
- Then only its **location** is put back, from the exact matrix. Its rotation and scale stay as they are. I tried working those back too, for 16 pairs of angles: on average it came no nearer to the old shape than leaving them alone.
- Tests: an unturned rider with a hat turned by 30 degrees, a rider turned by a quarter, and an unturned hat. Every corner and every value stays as it was. All three failed before. A rider slanted by 30, 45 and 60 degrees keeps its place, and so does the hat.
- Left alone, the hat's place would shift by 23 to 44 units in this ride. That shift is gone. The slant itself goes, of the rider and of the hat, and the page says so. **Unreal Engine does not show this**, because it never slants anything: there the hat looks the same before and after, but it never looked slanted either.

Checks at `0119d88c8b`: the runtime and the object model, 300 files, 4,452 passed, 31 skipped. Tooling (315 of 315), types, eslint, public hygiene and import cycles are clean.

What follows was written before that review.

| Commit | What | Its test before |
| --- | --- | --- |
| `41bac6808d` | Parent and child destroyed in one tick, the parent first: the child's Event On Actor Destroyed reads the place it had. It works for a whole chain, and in either order. The wrong comment on Change Scene is gone with the code it described | 1 of 2 |
| `8714d89be3` | The page says that actors in a Scene Layer do not keep their place | |
| `bbcc5853f2` | What is attached to a turned child of an unevenly scaled parent stays in place | 1 |

**The uneven scale was worth it.** The shift was 66 units in my test (a cart three times as long as wide, a rider turned by 45 degrees, a hat 36 units from the rider). Unreal Engine slants nothing, so nothing would move there. Haptic does slant such a child, and the child cannot keep that slant with a location, rotation and scale of its own. So whatever hangs on it, at any depth, is now put back where it stood. Only the slant itself is lost, and the page says so.

Checks at `bbcc5853f2`: the runtime and the object model, 300 files, 4,447 passed, 31 skipped. Types of the runtime, the player and the editor, eslint, tooling (315 of 315), public hygiene and import cycles are clean. The browser tests of a destroyed parent in all three hosts and of Change Scene pass, 2 of 2.

## Questions for the owner

4. **Should Change Scene end a pause and a time dilation?** Both stay today, and a test holds the pause on purpose. So a "Main Menu" button in a pause menu leads to a Scene that stands still, until the game ends the pause itself. The page says so now.
   - *Recommended:* both start afresh with the new Scene, as in Unreal Engine, where they belong to the level.
   - Only the pause ends.
   - Leave it at the page.
5. Answered: an actor keeps its place when its parent is destroyed, as in Unreal Engine. Built in `44eadf3aa3`.
6. **Should an actor's components begin before the actor does?** In Unreal Engine they do, so an actor's own Begin Play finds its components ready. In Haptic the actor begins first and its components right after it, at the start and after Change Scene alike.
   - *Recommended:* as in Unreal Engine. It is a small change, but a game may rely on today's order.
   - Leave it.

Skills used: writing-tests, babylonjs, wait-efficiently.
