# A shared load keeps only what its command uses

Branch `agent/shared-load-closure-s8a12`. The code's head is `4f2a1cd2`.

**What to take now:** `2d527b78`, `b135dd94`, `872a25b2` and `4f2a1cd2`, after `c5e89c0f`. Leave out the three commits that start "Handoff only": `5af5c720`, `b9735403` and this one.

**For the owner to know**
- After a Change Scene, an actor that uses one Material of the Scene it left no longer keeps that whole Scene loaded, in Play and in exported games alike. The numbers are below.
- The old Scene goes a little later than at once: after one second and one small load. Without such an actor, a Change Scene does what it did.

## The third review: four points

| Point | Commit | What |
| --- | --- | --- |
| 1. The excuse | `2d527b78` | Below |
| 2. The counts | `2d527b78` for "failed", `b135dd94` for "moved" | A failure counts only when it is this scope's own load. A move counts only when the scope goes in the moment its wait ends: nothing can have loaded by then, and no command ended. |
| 3. The spec's wait | `872a25b2` | 60 seconds, as every other poll. **The 22 and 29 seconds were the whole test.** The wait itself took 2.7 and 2.9 seconds in Play and 1.6 and 2.1 seconds in a Preview Build, two runs each. |
| 4. Wording | `872a25b2`, `4f2a1cd2` | The spec's comment, `source-scopes.ts` and `exporter.md` |

**1. The excuse.** `loadFailed` now also gets the scope that stays whole. It is one more argument, which neither host uses. Both test files run the real `createSourceScopes` through a thin wrapper that tells the table which scope that was. Only that one may hold what nobody uses, and only while a command uses some of it. Its later failures excuse nothing more. Each other load the storage holds is checked by itself.

To prove it I let a Scene's load leak whenever another scope had failed. The new table stops at the step where it happens (step 340). The old one excused it for 25 steps.

## The second review: seven points

| Point | Commit | What |
| --- | --- | --- |
| 1. A failed hand-over | `9fe654b3` | Below |
| 2. The browser spec | `b040b4c2` | Below |
| 3. The table | `0daf40a6`, `c5e89c0f` | Below |
| 4. Play without `getAssetLoadState` | `96bc5bef` | It publishes without the option: the asset asked for says failed, what it requires says unloaded |
| 5. The "failed" that stood too long | `d46e68c2` | The storage says when it forgets a failure, and Play corrects the state then. The player listens too: until now it waited for the next asset that left. |
| 6. The wait and Stop | `feaea786` | Stop clears every wait and none starts after it. The reference says what a failed and an unfinished hand-over do, and that the second is wall time. |
| 7. "Ready" during the wait | none | Below |

**1. A failed hand-over.** A scope whose own load failed is given to no new command and to no other scope's commands. It is tried again when one of its commands ends or when another scope is handed over, three times in all, and never by a timer of its own. In your sequence, P now gets its own load of the Material, and Scene A is tried again in the same turn. Each failed try is one warning. After the third, the scope stays until its last command ends.

**2. The browser spec.** It waits until the renderer holds one Texture, two Materials and no Model (the actor's own), then for 20 more frames. The Hall held five, seven and one. The counts are a new `sources` entry in the renderer's diagnostics, which both hosts' test builds already expose. Its time limit and what it took are in the third review above. With the hand-over switched off it fails in both hosts.

**3. The table.**
- The Change Scene without a surviving command holds after each step that no timer is pending. A timer started there on purpose fails it.
- The mixed run reads each outcome from what the page holds: whether the scope went, when, and whether a load was started and completed. The run's own model only draws what happens next.
- A scope kept after its last command fails the run.
- With nine other seeds nothing was held wrongly, but an outcome came up less than twice in each, so those runs fail on that count. A change that shifts the run may need another seed.

**7. Can a Class spawned during the wait lose its content?** By reading, yes, but only for a moment and rarely. I did not reproduce it.
- **How:** the last Goblin dies while another actor still shows its Texture, so the Goblin's scope waits and the game still reads "ready". A new Goblin spawned in that second enters play at once, and its own preload starts. If the hand-over ends before that preload does, the old scope goes.
- **What is lost:** what only the game holds, such as its Behaviour Tree and Animation Graph. They come back when the preload is ready, so the AI starts over. What is drawn stays: the new actor's commands share the old scope and are handed over with it.
- **Why it is rare:** the hand-over loads at background priority, after the preload. The preload finds its files in memory, so only a long shader preparation can make it the later one.
- **What would close it:** release a handed-over scope through `afterReliant` of the preload host, which already holds the first Scene's sources until such preloads end. That is one new option of the shared part and one line in each host. The scope would stay until those preloads end. I recommend it, and left it out as you asked.

## The five review points

| Point | Commit | What |
| --- | --- | --- |
| 1. A failed preload's requirements | `873ca148` | Play fails only the assets asked for. What they require says loading, then unloaded, as in the player. The loader tells the session what an asset requires before it reads its files. |
| 2. A stale load | `873ca148`, case in `e35309c3` | The same rule fixes it: what a preload prepares reads loading, whatever another load of it says. The case fails on the old code. |
| 3. Names | `41987468` | Whole ids only, the longest first, with the type before them in either case. The four examples are tests. |
| 4. Two assertions | `02f89073` | They ask for "ready", and for at least one message |
| 5. The comment | `82670061` | A reload keeps what Play started with |
| Labels for every loader error | `7e5998f9` | From the game's catalog. Without one it reads "an asset of this project". |

## The two steps

| Step | Commit | What |
| --- | --- | --- |
| Small | `1083c2bd` | A command shares the scope with the fewest assets that covers it, the oldest of equal ones |
| Load and hold apart | `a5996114` | In both hosts, with no change in what they do |
| Full | `51b734df` | When the last owner leaves, the commands that stay get a load of only what they use |
| The wait | `8b9cea45` | That load starts only a second after the owner left |
| Browser spec | `97b2eff8` | An actor's pixels through a Change Scene |

**The rules of the full step**
- **Both are held until the new one is ready.** The commands move to it, and then the old scope goes.
- **One load for each distinct list of assets.** One for all would again keep one actor's assets for another, and one failure would keep everything. Commands with the same list share a load.
- **No load where none is needed:** another held scope covers the command, so it moves there; or the commands together use all of the old scope.
- **A new command** may share the old scope during the wait. Once the loads run, it loads its own.
- **An actor that ends** aborts its load. If the load ends all the same, it is let go of at once.
- **A failed load** leaves the old scope whole. The second review above says when it is tried again. Each failure is one warning in the console, with the asset's name.
- **Stop** starts no load.

**Why the wait.** My review found that the first version loaded for nothing. When a script destroys an actor, the page hears that its Class load is dropped before it hears that the actor is gone. Each such actor would have started a load and aborted it. The orders are held by a test now. The loader keeps a released asset for about a second as well.

**Where it differs from the plan**
- The loader says "loading" or "failed" for the newest load of an asset, also while another load holds it. Both hosts now keep "ready" for what is held. Otherwise the game would have taken an asset in use for an unloaded one.
- Two commands that together use all of a scope are looked at again when one of them ends.
- An asset saved during Play comes in its new version with the new load, as decided.

## Memory after a Change Scene

One actor outlives the first Scene and uses one of its Materials with a Texture. The Scene also has four Textures with their Materials, and a Model. Read once a second until ten readings in a row were equal; three runs in each host, all three the same. The control is the same game with nothing given to the actor.

| After the Change Scene | Play before | Play after | Play control | Preview Build before | Preview Build after | Preview Build control |
| --- | --- | --- | --- | --- | --- | --- |
| Assets the game was told are ready | 16 | 6 | 4 | 25 | 12 | 10 |
| Assets a load holds | 18 | 7 | 5 | 25 | 12 | 10 |
| Textures and Materials in the renderer | 12 | 3 | 1 | 12 | 3 | 1 |
| Texture bytes in use | 5,941,924 | 349,524 | 0 | 5,941,924 | 349,524 | 0 |
| Geometry bytes | 25,352 | 912 | 912 | 25,352 | 912 | 912 |
| All texture bytes, with the cache | 5,941,924 | 5,941,924 | 5,941,924 | 5,941,924 | 5,941,924 | 5,941,924 |

The two assets above the control are the actor's Material and its Texture.

- **The renderer's texture bytes** (`accountedBytes()`) cannot show the gain: its cache keeps unused Textures until it needs the room, also when a Scene goes completely. The bytes that something still uses are the ones to compare. I read them with a temporary patch that is not on the branch.
- **Correction:** the first report called one row "Textures, Models and Materials". It did not count the Model. The spec now counts it: one in the Hall, none after.
- **These numbers** are from `97b2eff8` and were not measured again.
- **The second host** is a Preview Build, which runs the player.

## The table of the in-between state

Every step checks what the storage and the renderer hold, in both hosts.

| Case | Result |
| --- | --- |
| Stop between the two scopes, in the storage or the renderer, with a load that obeys the abort or ends anyway | Nothing stays |
| A second owner leaves before the first new load is ready | Each is handed over by itself |
| The actor ends while its load runs | Nothing stays, also when the load ends anyway |
| The new load fails, in the storage or the renderer | The old scope stays, one warning, states stay ready |
| A new command arrives meanwhile | It loads its own; both ends in either order |
| Two commands with different assets, and with the same | One load each; one load |
| Another scope covers the command | It moves, no load |
| The commands use all of the scope | No load |
| An actor's Class load is dropped and the actor goes right after | No load |
| Change Scene without a command that stays | The same loads and releases in the same order as before the change |

- **The mixed run** has 1,500 steps and draws nearly all of these. Each of five outcomes must happen at least twice for each kind of owner: a new load, a move without one, an abort, a failure, and an end within the wait.
- **Broken on purpose in the first round, each caught, then restored:** releasing the old scope first (68 cases fail), no abort (7), no wait (15), a wait that does not look at who is left (9), a load after Stop (3), a late result kept (2). The last two are caught by the unit tests only, since the hosts' own checks cover them in the table.

## Nothing is drawn with a missing asset

`e2e/scene-change-keeps-shared-assets.spec.ts` reads the actor's pixels after every animation frame, from before the Change Scene until the renderer holds only the actor's own, in Play and in a Preview Build. Every frame must show the Texture's colour. The actor is rebuilt each tick, so it looks its Material up again. The pixels alone passed before the change too; the counts do not.

It catches both breaks I asked for: assets freed under the actor, and a gap of two frames. A gap between two drawn frames cannot be seen.

## Tests

| Test | Time | Failed first |
| --- | --- | --- |
| The table's new cases, in each host | 2 to 13 ms | On the breaks above; those of the wait before it was built |
| The mixed run | 1.05 s in the player, 0.62 s in Play, limit 60 s | On the breaks above |
| `source-scopes.test.ts`, new cases | under 0.01 s | Step 1's before it was built, the others on the breaks |
| `release-order.test.ts`, 2 cases | 0.04 and 0.17 s | No: they hold the order the runtime has |
| The states of a failed preload's requirements, and the stale load | under 0.02 s | Yes, in Play |
| `asset-names.test.ts`: whole ids | under 0.01 s | Yes |
| `play-session-sources.test.ts`: the label | under 0.01 s | Yes |

New in this round, each seen to fail first, or on a break where marked:

| Test | Time |
| --- | --- |
| The table, in each host: a scope that failed takes in nothing and is tried again with another's | 2 to 7 ms |
| The table: three tries in all, and one that succeeds | 6 to 12 ms |
| The table: "failed" ends when the storage forgets it (failed first in Play; the player's stand-in already gave the notice) | 4 to 10 ms |
| The table: a Change Scene starts no timer (on a break) | 3 to 11 ms |
| The table: the mixed run (on breaks: no moves, a scope kept after its last command) | 1.0 s in the player, 0.56 s in Play |
| `source-scopes.test.ts`: the failed scope (2 cases), and Stop clears the wait (on a break) | 1 ms |
| `play-session-sources.test.ts`: a failed preload without the option | 52 ms |
| `asset-loading-service.test.ts` and `artifact.test.ts`: the notice of a forgotten failure (on a break) | 4 and 8 ms |

## Checks

| Check | On | Result |
| --- | --- | --- |
| The table in both hosts and the unit tests of the changed files, 11 files | `4f2a1cd2` | 352 passed, 1 skipped |
| The new browser spec, twice in each host | `4f2a1cd2` | 4 passed |
| `pnpm test:tooling` | `4f2a1cd2` | 283 passed |
| Type checks: runtime, player, the editor's four programs | `4f2a1cd2` | Pass |
| eslint on changed files, and the public hygiene check | `4f2a1cd2` | Pass |
| All 21 browser spec files | `c5e89c0f` | 69 passed |
| Unit tests, 131 files | `0daf40a6` | 1,915 passed, 13 skipped |

The spec ran with one line added that prints how long the wait took. That line is not on the branch.

## Known limits

- **Three tries for each scope, for good.** They are never reset. A try is spent whenever a command of the scope ends or any scope's wait ends, also when the cause is still there. A graphics context lost for a few seconds can spend all three.
- **No second try when nothing happens.** With one surviving command and nothing else ending or being handed over, the first failure stands.
- **What a user would see:** the old Scene stays loaded as long as that actor lives, as before this change. The game looks the same and holds more memory, with a warning in the console for each failed load.

## Not confirmed

- **A served export** was not measured, nor watched through the Change Scene. A Preview Build was.
- **Frame times** during the new load were not measured. It runs after everything the game waits for.
- **A page that stands still** for more than a second between two messages of one frame could start a load that is aborted right after.
- **Still different, found on the way:** when a Scene's load fails, Play says so in that Scene's load state and the player does not. I left it, since it was not asked for.
- The browser was an older Chromium than the pinned Playwright asks for. WebKit, an iPad and the full CI were not run.

Skills used: writing-tests, wait-efficiently.
