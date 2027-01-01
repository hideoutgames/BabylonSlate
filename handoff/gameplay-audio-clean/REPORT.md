# One clean branch: the five answers, the audio, camera and input audit, and the review's fixes

**State: finished. The complete checks passed at the head `62e9cef726`.**

Branch: `agent/gameplay-audio-clean-s15b`. It starts at `4847161212` (the five answers), merges the reviewed scripting commit `896d70b58f`, and has the audit's ten commits and the fixes below. It can be merged whole. No report is on it. It replaces `agent/gameplay-decisions-2-s14a`.

## The merge

`8102f1dd06`, resolved as the review said. A load's warning about an emptied variable names the variable as its Class does, not by the key its value is kept under.

## Fixes of the review

| Point | Commit | What happens now | Its test before |
| --- | --- | --- | --- |
| F1 | `f934048edf` | The Change Scene page says that volumes stay until the game ends | Page |
| F2, F6 | `2cb538dfe4` | The Timeline page says which clips play on in a pause and where a backwards clip stops. The reference has no rate that is never negative | Page |
| F3 | `12a26d710c` | A state's Speed takes a rate below 0 | The Inspector kept the old value |
| F4, the page only | `01591a64dd` | The Save Games page names both changes to a Class that still stop a load, and that an actor destroyed before the load is left out | Page |
| F5 | `b739da2aa7` | A clip that has not played yet, or was stopped, starts at the end it comes from in every Loop Mode: by Auto Play, Play, Reverse, Play From Start and Reverse From End. Set Position still decides where it starts | On Looped and the key at 0 came first, and Ping Pong ran forwards |
| F7 | `f9412490f7` | A backwards Sync Group counts a pass that lands exactly on 0 | 0 passes of 4. With the count alone every event fired twice, so the sweep was mended with it |
| F8 | `5ec439312e` | A clock that does not move keeps its frame and counts nothing | It jumped to the first frame |
| F9 | `cb1dc4796c` | At a rate of 0 the time facts count the way the clip last played, for clips, Blend Spaces and Sync Groups. On the pages of Exit Time Reached and Get Remaining Ratio | They counted forwards: 3 tests |
| F10 | `9fc60555bb` | The comment no longer speaks of Unreal. The report on the five answers is corrected | Comment |
| F11 | `ba1e258f99` | Warnings name an actor as "Chest (Guard)", by name and Class. New Game has its own sentence | Ids, and "The loaded save" |
| Pause page | `ba9da20d5d` | A character with Movement can turn in a pause but stays where it is | Page |
| Ended slot plays | `d599e07d80` | A pause forgets those of actors that tick on pause. It keeps those of actors it stops: their scripts still ask once the game goes on | They piled up |
| S2 | `62e9cef726` | The browser test waits for the loaded game, with 30 seconds for the two polls | The test itself |
| S3 | `c49d81e775` | A voice held since its start begins at its latest volume | It began at its first one |
| S4 | `8157eaeee4` | A world shake is measured from the Camera component in view. This also mends a camera on a Spring Arm, which was measured from its actor | The actor's place counted |
| S5 | `a8183ba764` | Held does not run for a tap shorter than a tick, and Started has the last value of its tick away from rest | Page |

The ledger of the audit is corrected for Doppler, Max Concurrent Voices, the world shake and a stick after a loss of focus.

## For the owner to know

- The Timeline nodes **Reverse** and **Play** start a Loop or Ping Pong clip that lies at its start after a Stop from the end it comes from. Before, they did this for Once clips only.
- F4 stays open, as you said: a deleted Class of a spawned actor, and a placed actor of another Class, still refuse the whole save.

## Checks at `62e9cef726`

| Check | Result |
| --- | --- |
| All tests of the runtime | 276 files, 4,063 passed, 31 skipped |
| Animation graph, core, nodes, compiler, object model, bridge, input, physics, and the renderer's audio and animation | 342 files, 5,322 passed, 8 skipped |
| Editor (timelines, code, scripts, animation, input), the Feature Test with its gate, docs, player | 146 files, 2,161 passed, 1 skipped |
| Tooling | 315 of 315 |
| Browser: the two changed specs, audio, saves, navigation, Behaviour Tree, animation, Timeline Clips, input | 31 of 31 |
| Types of nine packages, the player and the editor, eslint, public hygiene, import cycles | Clean |

Skills used: writing-tests, babylonjs, wait-efficiently, editor-ui-components for the Inspector's Speed.
