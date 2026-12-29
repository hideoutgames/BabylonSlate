# The source tracker, shared

Branch `agent/arch-source-tracker-s8a10`, cut from `cf40343c`, the code's head of `agent/arch-frame-unify-s8a9`. All three steps are built. The code's head is `ce6b2652`, which adds only a test's time limit to `b9d66d08`. The batch branch was still at `e29ccdd1` when the last commit was made.

**For the owner to know**
- **Play can hold more memory than before.** When a command shares what a Scene holds, the whole Scene's assets stay until that command's actor is gone, also after a Change Scene. Exported games already did this.
- **Assets saved during Play are still loaded again.** This is one exception more than the player has: without it, a later load would have shown the old version.

## Where the hosts differ

**The three decided ones, now alike**

| What | Before | Now |
| --- | --- | --- |
| Scripts after a load | The player sent the whole list | Both send the scripts that changed and name those that stay |
| A command's load that a held Scene, preload or voice covers | Play loaded its own | Both share, with the player's exceptions |
| A failed preload | The player gave the error with ids | Both name the assets asked for and the cause. Only Play gives the place in a graph |

**Found beyond those, all kept**

| # | Case | Play | Player | What a user could see | I would keep |
| --- | --- | --- | --- | --- | --- |
| 1 | A second preload under a name in use | Keeps the first | Drops it and loads again | Nothing: the game never repeats a name | Play's |
| 2 | What waits for a preload (dropping the first Scene's sources) | Runs before the preload's answer | Runs after it | Nothing | Either |
| 3 | A preload that fails | Says "unloaded", then "failed" | Says "failed" | A script that reads the state in that moment | The player's |
| 4 | When the first Scene's sources go | At the second Scene that becomes active, also when that is the first Scene again | At the first Scene that is not the startup one | A game that reloads its first Scene loads that Scene's Classes again in Play | The player's |
| 5 | An asset saved while the game runs | A later load reads the new one | Cannot happen | The new version, in Play | Both |
| 6 | A failure in preparing for the renderer, after the files were read | Gives only the error | Names the assets too | The id of the asset in Play's message | The player's |
| 7 | A lost graphics context in a Scene's load | Keeps everything until the overlay stops the session | Lets go of everything at once | Nothing | Both |

1 and 2 are arguments of `createAssetPreloadHost`, 5 is part of what Play's loader returns, and the others are in the hosts.

## Steps

| Step | Commit | What |
| --- | --- | --- |
| The table | `89f17ca4` | `asset-source-cases.ts`: 20 cases, 21 with the mixed run that came with step 3, run by `boot.sources.test.ts` and `play-session.sources.test.ts`. Both unchanged hosts passed it, with their own results where they differ. |
| 1. Load states | `91144fc8` | `createAssetStatePublisher`: only the states that changed are sent |
| 1. Scripts | `5e7b14b9` | `createScriptUnion`, Play's code moved, now used by the player too |
| 2. Preloads | `7626a07d` | `createAssetPreloadHost`: names, progress, drops, failures and answers |
| 2. Failures | `c9dfbd11` | The player's label and reason, without ids. A download the connection cut says so, where it said "Failed to fetch". |
| 3. Scopes, the player | `a242f1c0` | `createSourceScopes`, the player's code moved |
| 3. Scopes, Play | `b9d66d08` | Play shares through the same part |
| Time limit | `ce6b2652` | 30 s for the mixed run, for the slow CI runner |

**What stays in each host:** its loader, its book-keeping of states, and the first Scene's sources.

**One small change in the player beyond the plan:** a preload dropped while its scripts are on their way lets go once they have arrived, as Play does. Before, it let go at once and then a second time.

## What is held around each release

The table checks each row in both hosts. "Command" is an actor's use of an asset another owner loaded.

| Release | Held before | Held after |
| --- | --- | --- |
| Change Scene | Scene, its Class and Texture, a command on the Texture | All of it, until the command ends. Then nothing. |
| A stream leaves | Two streams of one Scene | What the other holds. Nothing after both. |
| A preload is dropped | Preload, a command on part of it | All of it, until the command ends. Then nothing. |
| A preload is dropped while it loads | Nothing yet | Nothing, also once its files arrive |
| A voice ends | Two voices of one sound, a command on its attenuation | What the other voice or the command holds. Then nothing. |
| A Scene fails to load | A preload | The preload, untouched |
| Stop, with a load under way | Preload, Scene | Nothing |
| Lost graphics in a Scene's load | Scene | Player: nothing. Play: nothing once stopped. |

## How I know nothing is freed early

- **A long mixed run** in the table does 80 loads and releases of preloads, commands, voices and Scenes in a fixed drawn order. After every one, everything still in use must be loaded; at the end nothing may be left. It passed on both hosts before the change, and passes after it.
- **A command's load can only share what covers it.** In Play the held set comes from the loader's own walk of what each asset requires, so an asset in it has everything it requires in it too.
- **I broke it on purpose:** with a scope freed by its first user, 5 cases fail in each host, the mixed run among them. With the saved-asset rule taken out, its two tests fail.
- **What it cannot show:** the table's loader and renderer are stand-ins. That a shared asset still draws after its first owner left is shown only by the browser specs that change and stream Scenes.

## Tests

| Test | Time | Failed first |
| --- | --- | --- |
| The table's 21 cases, in each host | 0.27 s for the mixed run, limit 30 s; 0.16 s or less for the others | The changed ones: scripts in the player, failures in the player, sharing in Play (2) |
| `source-scopes.test.ts`, 2 cases | under 0.01 s | New part |
| `play-session-sources.test.ts`: an asset saved during Play loads again for a command | 0.05 s | With the rule taken out |
| `play-asset-sources.test.ts`: one more expectation, what a save makes out of date | Part of an existing case | New function |
| `artifact.test.ts`: a download the connection cut | under 0.01 s | Yes |
| `asset-names.test.ts`: the reason without ids | under 0.01 s | New function |

Two expectations of `boot.test.ts` changed: a failed preload now carries the asset's name. Every other case of `boot.test.ts` and `play-session-sources.test.ts` passed unchanged after each step, each in its own host on the shared parts. I did not run one host's file against the other host; the table does that.

## Checks

On `b9d66d08`. The table passed again on `ce6b2652`, 42 tests.

| Check | Result |
| --- | --- |
| Unit tests: 118 files, all of the player's, those that use the changed files, and the three always-run files | 1,732 passed, 12 skipped |
| Browser, 20 spec files: scene-streaming, runtime-scene-loading, scene-layer-load-errors, scene-layer-spawn, scene-scripts, p14-export, p14-preview-build, preview-build-preparation, save-game-parity, save-game-workflow, p16-audio, builtin-fonts, font-msdf, p11-ai, p9-content, play-texture-handover, nearest-textures, startup-context-loss, play-worker-failure, p4-play | 67 passed |
| Type checks: runtime, assets, player, the editor's four programs | Pass |
| eslint on changed files, and `pnpm lint:promises` | 0 problems |
| Policy tests (33) and the public hygiene check | Pass |

- **Preloads** have no spec of their own. `runtime-scene-loading` and `scene-layer-load-errors` use them.

## Not confirmed

- **Time and memory:** not measured. That Play does less work per command follows from the loads it no longer makes.
- **A real download failure** was tried only in the unit test.
- **The browser** was an older Chromium than the pinned Playwright asks for. WebKit, an iPad and the full CI were not run.

Skills used: writing-tests, wait-efficiently. The babylonjs skill was not loaded, since no rendering code changed.
