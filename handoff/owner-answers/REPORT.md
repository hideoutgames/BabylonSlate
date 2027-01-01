# The owner's answers, built

Each has a clean branch of its own from `main` at `1381a5cead`, with nothing under `handoff/`.

# 1. Change Scene ends a pause

**State: done and can be reviewed.** Branch `agent/change-scene-pause-s15v`, head `8bc714f330`, two commits.

**What happens now:** the pause of **Set Game Paused** ends once the last Scene is gone and before the next one's Begin Play. The time dilation stays.

| Case | Result |
| --- | --- |
| The new Scene | What ticks on pause and what was held both run. **Is Game Paused** is false on Begin Play already |
| The Game Instance paused the game | The pause ends too, and the Game Instance ticks again |
| The new Scene pauses the game on its own Begin Play | It stays paused |
| While the files of the new Scene load | The last Scene stays paused |
| The files do not come | The last Scene stays paused |
| A level streams in or out | The pause stays |
| A key held since before the pause | Does nothing until it is pressed anew, as at any resume |
| Play, a Preview Build, both packages | The same |

One detail: a sound that the new Scene plays as it begins is held until the next tick, about a sixtieth of a second.

**Tests:** six in `packages/runtime/src/change-scene-pause.test.ts`. Four failed first. The two that did not, the streamed level and the Scene that pauses itself, guard what must stay. The test that held the old rule (sounds of a Scene loaded again) holds the new one. The browser test `e2e/hosts-change-scene-pause.spec.ts` failed first, and passed 5 of 5 runs in a row after.

**Pages:** Change Scene, Set Game Paused, and the scripting reference.

`e2e/four-hosts.ts` comes from the audit branch, which has the same file.

| Check at `8bc714f330` | Result |
| --- | --- |
| All tests of the runtime | 284 files, 4,208 passed, 31 skipped |
| Eleven more packages, or the parts of them that concern games | 380 files, 6,087 passed, 8 skipped |
| Editor (Play, Simulation, scripts), Feature Test, docs, player | 160 files, 2,537 passed, 13 skipped |
| Tooling | 316 of 316 |
| Browser: this one, loading, streaming, saves across Scenes | 5 of 5 |
| Types of the runtime, the player and the editor, eslint, public hygiene, import cycles | Clean |

# 2. Saves skip a Class that changed

Under way.

# 3. Components begin before their actor

Not begun.

Skills used: writing-tests, wait-efficiently.
