# The source tracker, shared

Branch `agent/arch-source-tracker-s8a11`, cut from the batch branch at `b936b850`, which is in `main` now. It holds the first round, two fix rounds after reviews, and the owner's decision that Play follows the exported game. The code's head is `109acd9f`. It merges into `main` without a conflict.

The branch also has the previous version of this report in the middle (`5e3c3a94`), since I did not force-push. Leave that commit out.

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

**Three more, where Play now follows the exported game**

| Case | Play before | Both now | Commit |
| --- | --- | --- | --- |
| 3. A preload that fails | Said "unloaded", then "failed" | "failed" only | `6cb1e34d` |
| 6. A failure in preparing for the renderer, after the files were read | Gave only the error, so the message showed an id | Name the assets asked for | `d0ff7913` |
| 4. The game loads its first Scene again | Let go of what it started with, so its Classes loaded again | Keep it until the game goes to another Scene | `0c47acc1` |

- **None costs Play load time.** Nothing of them runs while Play starts. 3 and 6 are on the failure path. 4 is one check when a Scene becomes active.
- **Case 4 keeps the rule for saved assets.** If anything Play started with was saved since, Play lets go of it as it loads the Scene again, as before.
- **A fault this showed, also corrected:** loading the first Scene again drew its environment from the copy Play started with, not from the one just loaded. A saved change to the Scene showed in the game, but not in its lighting, until the next time.

**Kept**

| # | Case | Play | Player | What a user could see |
| --- | --- | --- | --- | --- |
| 1 | A second preload under a name in use | Keeps the first | Drops it and loads again | Nothing: the game never repeats a name |
| 2 | What waits for a preload (dropping the first Scene's sources) | Runs before the preload's answer | Runs after it | Nothing |
| 5 | An asset saved while the game runs | A later load reads the new one | Cannot happen | The new version, in Play |
| 7 | A lost graphics context in a Scene's load | Keeps everything until the overlay stops the session | Lets go of everything at once | Nothing |

1 and 2 are arguments of `createAssetPreloadHost`, 5 is part of what Play's loader returns (`PlaySourceCoverage`), and 7 is in the hosts.

## Steps

| Step | Commit | What |
| --- | --- | --- |
| The table | `a9985866` | `asset-source-cases.ts`: 20 cases, 27 after the fix round, 30 now, run by `boot.sources.test.ts` and `play-session.sources.test.ts`. Both unchanged hosts passed it, with their own results where they differ. |
| 1. Load states | `489929a4` | `createAssetStatePublisher`: only the states that changed are sent |
| 1. Scripts | `3b0d088a` | `createScriptUnion`, Play's code moved, now used by the player too |
| 2. Preloads | `4105bab5` | `createAssetPreloadHost`: names, progress, drops, failures and answers |
| 2. Failures | `acdb1e94` | The player's label and reason, without ids. A download the connection cut says so, where it said "Failed to fetch". |
| 3. Scopes, the player | `bd71d875` | `createSourceScopes`, the player's code moved |
| 3. Scopes, Play | `b9a032a6` | Play shares through the same part |
| Time limit | `7f0f5805` | For the mixed run, for the slow CI runner |

**What stays in each host:** its loader, its book-keeping of states, and the first Scene's sources.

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

## The first fix round

| Item | Commit | What |
| --- | --- | --- |
| 1. The table | `16ca44af`, `e7e75b41`, `ed766e78` | See below. The second and third only make it faster. |
| 2. The download message | `7af20276` | `Texture "Bricks" could not be downloaded (Failed to fetch).`: what is known, and what the browser says. The same when the file breaks off within its body. More in the second round. |
| 3. Ids | `cdd04e03` | Removed, see below |
| 4. Reference | `0688fba0` | `bridge.md` names `sourceScopes`, and says what each host tells a new receiver |
| 5. Work per command | `7e906de0` | What a load needs and the list of Classes are each built once per call. Each host keeps one list of its Classes until they change; the player compares its live list with it. Nothing runs per frame. |
| 6. Comments | `8ef70371` | Tightened where the check was weak, see below |

**The table**
- **It counts both sides.** The storage and the renderer stand-ins keep one entry per load. After every step of every case, all that is in use must be in both, and nothing may be released twice. After every case the page is stopped, and both must be empty.
- **Loads can finish after they were dropped,** in the storage, in the renderer or while the game takes its scripts. That runs for preloads, Scenes, commands and a Stop. A test of its own holds that the preload part lets go of a load that ends after its drop.
- **The mixed run** has 160 steps. Commands mostly use what a Scene, stream, preload or voice holds, and those mostly leave first. A quarter of the steps release something while a load is under way. The load states are checked after each step.
- **The empty assertions are gone:** each case now checks a state the game was told, and that a command shared.

**Broken on purpose, then restored**

| Break | What fails |
| --- | --- |
| A scope goes with its owner | 5 cases in each host, the mixed run among them |
| The player never releases what the renderer holds | 24 cases, the mixed run among them |
| The player releases it twice | 24 of its 27 cases |
| A load that ends after its preload was dropped is kept | The preload part's own test |

**Ids (item 3).** I removed them rather than reword the comments, since the owner's decision was the user's terms:
- An asset without a name reads by its type, `Texture without a name`. One that is not in the export reads `an asset this game does not include`.
- Every id in a reason that the export can name becomes that name, for all errors, through the function the error screen uses.
- One kind can remain: an id in some other part's text that the export cannot name. Nothing can tell it from a word. The comments say so.

**Comments and checks (item 6)**
- **Fonts and Models in Play** were looked up in the packaged list, which can be empty. The type now comes from the registry with the prepared assets. A preparation that does not say what it covers is never shared.
- **`dependencies`** holds the registry's edges. A Font that only a text names is held without one, by whoever holds that text.
- **Voices** are not prepared for drawing. A sound requires only its channel, attenuation and curve, so nothing of it is drawn.
- **A Code asset's `.ts`** saved on its own is not seen. The loads that ask are for Textures, Materials, Models and particles, which no source is part of.

## The second fix round

| Item | Commit | What |
| --- | --- | --- |
| 1. The count of the mixed run | `1e2feb8c` | It counts an owner whose own load is still held after it left, which only a sharing command can cause. On the old draw that gives 7, 4, 3 and 0 for preloads, voices, Scenes and streams, as the review found. The new draw gives 2, 3, 3 and 4, and the run requires 2 of each. One more case has a command outlive a stream. |
| 2. Generated files | `2f51cafa` | They are named by what they were made for: `Compiled Script of Class "Enemy"`. No internal type is shown, and no type twice. |
| 3. Unknown scripts | `92036bae` | Their list equals no other again |
| 4. Download messages | `f6b3fe87` | A refusal gives its status, for every status: `could not be downloaded: where the game is hosted, its data file … was not handed out (HTTP 403).` A short file reads `arrived incomplete: … ended after 0 of 1 bytes.` A body that is already broken no longer hides the reason. |
| 5. Assertions | `21342308` | Both events must be there before their order is compared. `state()` knows only what was said since the case began, and the mixed run requires "ready" before "unloaded". |
| 6. Coverage | `8b3031a1` | Required by type, so a loader without it does not compile. The comment names synced instances, texts' Fonts and the lookup Texture. |

## Everything else that changed

Beyond the three approved changes:

| Change | Who | Why |
| --- | --- | --- |
| A dropped preload lets go after its scripts were delivered, not at once | Player | One order for both hosts. Before, it released at once and then a second time. |
| A game without a loader answers a preload at once and does not mark its assets failed | Player | Play's rule. Every exported game has a loader, so no game reaches it. |
| The fields of a preload command are taken as they come | Player | The bridge's types guarantee them, and Play never converted them |
| A command whose actor is already gone is refused before anything is shared or loaded | Both | A share needs no wait in which to notice it |
| A failed, refused or short download reads differently | Player | See item 2 of the first round and item 4 of the second. **It reaches every load of an exported game,** also its start and its error screen, not only preloads. |
| Ids become names in a failed preload's reason, whatever failed | Player | Item 3 |
| The first Scene loaded again is drawn from what that load read | Play | See case 4 |
| The first Scene's sources also go if the very first Scene that becomes active is another one | Play | The player's rule. I know of no game that does this. |
| `AssetLoadError` has a `reason` | Assets | The message without the ids at its start |

## What it would take to keep only what a command uses

For the owner to decide. Today a command that shares a Scene keeps all of it until its actor is gone.

Neither step is built, as asked.

- **The small step:** let a share take the smallest scope that covers it, not the oldest. A preload of the Class would then win over the Scene. This is a few lines in `source-scopes.ts` for both hosts. It does not help when only the Scene holds the asset.
- **The full step:** when an owner leaves and commands still use its scope, load just what they use, then let go of the whole scope.
  - The shared part would keep each user's asset ids, and get one new function from its host: load these ids.
  - **In the player** it is a load of assets that are still in memory, plus one renderer preparation of those already on the GPU.
  - **In Play** the same load also packs its content again. An asset saved meanwhile would come in its new version, so either the picture changes at that moment or that scope stays whole.
  - Both scopes are held until the new one is ready. If it fails, the old one stays.
- **Cost:** one extra load each time such an owner leaves, and a new state between the two scopes, where a Stop, a second leave or a failure can fall. The table can hold these cases.
- **I would do** the small step first, and measure a game that changes Scenes before the full one.

## Tests

| Test | Time | Failed first |
| --- | --- | --- |
| The table: 29 cases in both hosts, and one more in Play | 0.14 s for the mixed run, limit 60 s; under 0.15 s for the others | Cases 3, 4 and 6 in Play; the rest with the breaks above |
| `play-scene-readiness.test.ts`: the first Scene as it was loaded again | under 0.01 s | Yes |
| `asset-names.test.ts`, 3 cases | under 0.01 s | The one on generated files, yes |
| `script-union.test.ts` | under 0.01 s | Yes |
| `artifact.test.ts`: a download that fails, 6 cases | under 0.01 s each | The three new ones: refused, short, broken at its start. All six now hold that a cancelled load says so. |
| `asset-preload-host.test.ts` | 0.05 s | With the break above |
| `source-scopes.test.ts`, 3 cases | under 0.01 s | New part |
| `play-session-sources.test.ts`: an asset saved during Play loads again for a command | 0.05 s | With the rule taken out |
| `play-asset-sources.test.ts`: what a save makes out of date, in an existing case | 0.01 s | New function |

With the new draw, a scope that goes with its owner fails 6 cases in each host, the mixed run and the stream case among them.

## Checks

The browser specs and the type checks ran on `109acd9f`, the unit and tooling tests on `0c47acc1`. The commit between them replaces one call in the table, which the runtime and the player could not compile, and the table passed again on it.

| Check | Result |
| --- | --- |
| Unit tests: 124 files, all of the player's, those that use the changed files, and the three always-run files | 1,796 passed, 13 skipped |
| Browser, 20 spec files: scene-streaming, runtime-scene-loading, scene-layer-load-errors, scene-layer-spawn, scene-scripts, p14-export, p14-preview-build, preview-build-preparation, save-game-parity, save-game-workflow, p16-audio, builtin-fonts, font-msdf, p11-ai, p9-content, play-texture-handover, nearest-textures, startup-context-loss, play-worker-failure, p4-play | 67 passed |
| `pnpm test:tooling` | 283 passed |
| Type checks: runtime, assets, player, the editor's four programs | Pass |
| eslint on changed files | 0 errors. Two warnings on lines this branch did not change, in `play-overlay.tsx` and `play-context.tsx`. |
| `pnpm lint:promises`, and the public hygiene check | Pass |

- **Preloads** have no browser spec of their own. `runtime-scene-loading` and `scene-layer-load-errors` use them.

## Not confirmed

- **Loading the first Scene again in Play** was checked in unit tests. I know of no browser spec that saves an asset and then does it.
- **The stricter table did not run on the hosts as they were before the move.** The first one did. What it holds beyond that is shown for the shared parts only.
- **Time and memory:** not measured. That Play does less work per command follows from the loads it no longer makes.
- **A real download failure** was tried only in the unit test.
- **The stand-ins:** that a shared asset still draws after its first owner left is shown only by the browser specs that change and stream Scenes.
- **The player's stand-in loader** has to say when an asset left it, as the real one does, or the game is told "ready" for a dropped load. No test runs the real loader through these cases.
- **The browser** was an older Chromium than the pinned Playwright asks for. WebKit, an iPad and the full CI were not run.

Skills used: writing-tests, wait-efficiently. The babylonjs skill was not loaded, since no rendering code changed.
