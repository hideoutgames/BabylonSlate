# A shared load keeps only what its command uses

Branch `agent/shared-load-closure-s8a12`, cut from `109acd9f`. The code's head is `97b2eff8`.

**Take the commits after `109acd9f` one by one, do not merge the branch.** `main` has the source tracker as copies of its commits, so a merge finds the same files added twice. The eleven new commits apply to `main` at `ebeba7f6` without a conflict. On that combination the 11 unit test files that matter most (360 passed, 13 skipped) and the type checks of runtime, player and editor pass; the browser tests were not run there.

**For the owner to know**
- After a Change Scene, an actor that uses one Material of the Scene it left no longer keeps that whole Scene loaded, in Play and in exported games alike. The numbers are below.
- The old Scene goes a little later than at once: after one second and one small load. Without such an actor, a Change Scene does what it did.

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
- **A failed load** leaves the old scope whole and is not tried again. It is one warning in the console, with the asset's name: the way a command's own failed load is reported.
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
| Textures, Models and Materials in the renderer | 12 | 3 | 1 | 12 | 3 | 1 |
| Texture bytes in use | 5,941,924 | 349,524 | 0 | 5,941,924 | 349,524 | 0 |
| Geometry bytes | 25,352 | 912 | 912 | 25,352 | 912 | 912 |
| All texture bytes, with the cache | 5,941,924 | 5,941,924 | 5,941,924 | 5,941,924 | 5,941,924 | 5,941,924 |

The two assets above the control are the actor's Material and its Texture.

- **The renderer's texture bytes** (`accountedBytes()`) cannot show the gain: its cache keeps unused Textures until it needs the room, also when a Scene goes completely. The bytes that something still uses are the ones to compare. I read them with a temporary patch that is not on the branch.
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

- **The mixed run** has 1,500 steps and draws all of these. Each of five outcomes must happen at least twice for each kind of owner: a new load, a move without one, an abort, a failure, and an end within the wait.
- **Broken on purpose, each caught, then restored:** releasing the old scope first (68 cases fail), no abort (7), a retry after a failure (5), no wait (15), a wait that does not look at who is left (9), a load after Stop (3), a late result kept (2). The last two are caught by the unit tests only, since the hosts' own checks cover them in the table.

## Nothing is drawn with a missing asset

`e2e/scene-change-keeps-shared-assets.spec.ts` reads the actor's pixels after every animation frame, from before the Change Scene until at least five seconds after it, in Play and in a Preview Build. Every frame must show the Texture's colour. The actor is rebuilt each tick, so it looks its Material up again. It passed before the change too.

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

## Checks

All on `97b2eff8`.

| Check | Result |
| --- | --- |
| Unit tests: 125 files, all of the player's, those that use the changed files, and the three always-run files | 1,878 passed, 13 skipped |
| Browser, 21 spec files: the new one, scene-streaming, runtime-scene-loading, scene-layer-load-errors, scene-layer-spawn, scene-scripts, p14-export, p14-preview-build, preview-build-preparation, save-game-parity, save-game-workflow, p16-audio, builtin-fonts, font-msdf, p11-ai, p9-content, play-texture-handover, nearest-textures, startup-context-loss, play-worker-failure, p4-play | 69 passed |
| `pnpm test:tooling` | 283 passed |
| Type checks: runtime, assets, player, the editor's four programs | Pass |
| eslint on changed files, `pnpm lint:promises`, and the public hygiene check | Pass |

## Not confirmed

- **A served export** was not measured, nor watched through the Change Scene. A Preview Build was.
- **Frame times** during the new load were not measured. It runs after everything the game waits for.
- **A brief wrong state, by reading:** if an actor ends within about a second of its new load failing in the storage, its asset can read "failed" instead of "unloaded" until the next update.
- **A page that stands still** for more than a second between two messages of one frame could start a load that is aborted right after.
- **Still different, found on the way:** when a Scene's load fails, Play says so in that Scene's load state and the player does not. I left it, since it was not asked for.
- The browser was an older Chromium than the pinned Playwright asks for. WebKit, an iPad and the full CI were not run.

Skills used: writing-tests, wait-efficiently.
