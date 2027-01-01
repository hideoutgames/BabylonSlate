# Audit: the first hour, and the hosts against each other

**State: part 1 is reviewed and on the clean branch `agent/start-audit-clean-s15t`: see "After the review" at the end of part 1. Part 2, the hosts, is done and can be reviewed: see "Part 2".**

Branch: `agent/feature-audit-start-parity-s15o`, cut from `main` at `0434b61e37`.

# Part 1: The first hour

**The pages are right.** I found no fault in the editor here. Every step of `docs/start` exists under the name the page gives, and does what the page says. Five places on the pages were out of date.

## Corrected

| Page | What |
| --- | --- |
| Keyboard Shortcuts | **Reset Layout** was missing. It has no shortcut of its own, but **Keybinds** lists it |
| The Editor at a Glance | The **Assets** window was missing from the windows of a scene, and **Packaging**, **Project Browser** and **Documentation** from the Settings menu |
| Your First Project | The robot of Basic 2D stands below the middle of the view, not where the camera looks |
| Your First Project | **Soak** was missing from the modes of the Feature Test Check |

## Tests

| Test | What it follows | Time |
| --- | --- | --- |
| `e2e/docs-first-project.spec.ts` | Get Started and Your First Project: each starter created, opened, played and stopped, the dialog's steps and options, the empty name, Unsaved Documents, Save All, the card's actions, selecting | 42 s |
| `e2e/docs-editor-tour.spec.ts` | The tour: toolbar, modes, menus, windows, Focus, a sum in a number field, tabs, the status bar, the phone | 34 s |
| `e2e/docs-install-units.spec.ts` | The account menu and window as a guest, gravity, a new camera's clip planes | 17 s |
| `apps/editor/src/lib/shortcuts-page.test.ts` | Every shortcut on the page against the editor's own list, both ways. It failed for **Reset Layout** | under 1 s |

They wait on states, never on a time.

## Ledger

| Page | Result |
| --- | --- |
| All seven pages | 70 links lead to a page and a heading that exist. Of 294 names in bold, all exist in the editor, apart from 5 examples |
| Basic 3D | The main Scene has the Mannequin, sky, sun, camera and floor. A tap selects the Mannequin and the Inspector lists its components. Play shows it, lit and standing on the floor |
| Basic 2D | The robot and the camera. Play shows the robot |
| Blank | One empty Scene. Play shows an empty picture, as it should |
| Feature Test | Listed only with Debug Mode on. Created, and the Quick check passes its Scene in a minute. I did this by hand, not in a test |
| Loading | **Creating Project…** with a percent, **Opening Project…**, **Preparing Editor…** |
| Touch Gestures | No new test: 22 browser tests already use touch, and the viewport's gestures have tests of their own. I matched the page with them by their titles only |

**Not covered:** the iPad, iPhone, Android and desktop apps (signing in, updates, folders, Remote projects). Nor what needs an account: subscribing, changing a profile, deleting an account. The dialog here shows **Hosting** in the browser, because test builds allow source control there.

## After the review

Branch to take: `agent/start-audit-clean-s15t`, head `87b701f5eb`, cut from `main` at `6f16bc89bb`. It has the four commits of this part and the four below, and nothing under `handoff/`.

| Point | Commit | Result |
| --- | --- | --- |
| The Robot | `3be7fe5d44` | Basic 2D's Class is named **Robot** from the start: `assets/Robot.class.hasset`. Your First Project names it. The Feature Test rule does not, and no picture shows the tile. The test failed first. Seven test files that opened the old name open the new one |
| 6 | `f71280217d` | The actor first stands there as an empty stand-in. The test waits until the Model has taken its place and two more frames are drawn, and then clicks. Blank has to tick and to present a frame that is all black. A game that draws nothing gives no frame, so it fails now |
| 7 | `4cfe640a9d` | Each menu is waited for until it has the items of the page, and after Esc until it is gone |
| The two wordings | `87b701f5eb` | The comment on `settle`, and the Destroy Actor page with the 12 degrees |

**Five runs in a row** of `e2e/docs-first-project.spec.ts` and `e2e/docs-editor-tour.spec.ts` together: 5 of 5 passed, 6 tests each time.

| Check at `87b701f5eb` | Result |
| --- | --- |
| Every test of a 2D starter, the project service, scaffolds, docs, and those on parents and destroyed actors | 57 files, 1,213 passed, 1 skipped |
| Tooling | 316 of 316 |
| Browser: install and units, the built-in Fonts | 4 of 4 |
| Types of the runtime, the player and the editor, eslint, public hygiene, import cycles | Clean |

Skills used: writing-tests, editor-ui-components, wait-efficiently.

# Part 2: The hosts against each other

**A Preview Build and both packages agree in everything I compared.** Editor Play agrees too, but for one difference that no page named. I found no other fault.

Each test plays one game in four hosts: Play, a Preview Build, a package with the debugger and a plain one. The packages are the ones the **Packaging** window downloads, opened from a server.

## Ledger

| Area | Compared | Result | Test |
| --- | --- | --- | --- |
| Keyboard | One key, two at once, Space, Tab, an arrow, F5 and slash, and keys held as the window loses the keyboard | The same | `hosts-input.spec.ts` |
| Mouse | Position, left and right button, hidden cursor, mouse lock on and off | The same | the same |
| Gamepad | A stick and its dead zone, a button, and unplugged. A gamepad made by the test | The same | the same |
| Rebinding | Jump moved to J, exported, and reset | The same | the same |
| Touch | One finger, two, a move, both lifted | The same | the same |
| Audio | Loudness measured in the output: mixer, channel and sound volumes, pause, a 3D sound half way and close, left and right, **Set Game Paused**, a hidden page | The same | `audio-output.spec.ts`, which ran in Play alone before |
| Saves | Two slots, two profiles, one written twice, one deleted, New Game, after a restart | The same | `hosts-saves-timing.spec.ts` |
| Timing | Game time against real time at speeds 1, 0.5 and 2. A tab in the background stands still and comes back without a jump | The same | the same |
| Scene Layers, controls | First focus, arrows, Shift and Tab, Enter, clicks, a drag on a slider, a check box, a list, typing | The same | `hosts-layers.spec.ts` |
| Scene Layers, layout | Three window shapes, with elements anchored to two corners and across | The pictures are equal byte for byte | the same |
| Loading | A Class on demand, one that does not exist, a level in and out, **Change Scene** to a wrong name, away and back | The same, in the same order | `hosts-loading.spec.ts` |
| Settings | Frame cap, physics rate, cel shading, resolution, black bars, pixelated, anti-aliasing, contrast, environment light; and in the Scene: color, fog, gravity, exposure, shadows | The same fall, step and limit, and equal pictures | `hosts-settings.spec.ts` |
| Every project setting in a package | 20 game settings and 12 of rendering | Already held by a test from the Scenes audit | `export-game-artifact.test.ts` |
| The Feature Test project | Every line that it prints in 45 seconds, in Play, a Preview Build and a package with the debugger | The same 49 lines, no errors. Done by hand | none |

**Pauses:** a tab in the background was made by telling the page that it is hidden, and audio by the page's own signal. I did not switch real browser tabs.

## The one difference

**A Class that a script names only by text.** In `ctx.spawnActorAsync("Crate")` nothing else refers to the Class. Play spawns it. A Preview Build and both packages fail with "Class Crate is missing from the asset catalog". Packaging says so nowhere, so a game can work in Play and break when it ships. The page on publishing says it now. See the question.

## Pages corrected

| Page | What |
| --- | --- |
| Publishing | The Class named only by text |
| Get Real Time in Seconds | It said that only the editor's **Pause** stops it. A hidden tab and an app in the background do too |
| Audio | **Set Game Paused** holds sounds too, apart from those of an object with **Tick on Pause** |

## Differences of Play that pages already name

- **Esc** belongs to the editor in Play, and to the game elsewhere.
- Play and a Preview Build share their saves, which a package does not.

## Not covered

- The desktop, Android and iOS apps, real gamepads, and Safari and Firefox.
- Input: wheel, rumble, motion, and two gamepads.
- Audio: reverb, occlusion, and a device that interrupts the sound.
- Every Scene setting one by one. Nine are in the test. Water, pixel art, post-process passes and 2D bounds are not.
- The Feature Test's other Scenes. I played its main one.

## Question for the owner

1. **Should Play refuse a Class that the package would not have?** Today it spawns it, so the developer learns of it only after packaging.
   - *Recommended:* Play spawns it and warns once, with the name of the Class and what to do. Asset queries in Play do the same for a folder that is not packaged.
   - Play fails as the package does. Safest, but a quick try in a script would need a reference first.
   - Leave it, as the page says it now.

## Checks

| Check | Result |
| --- | --- |
| Five runs in a row of the six browser files, 9 tests each | 5 of 5 passed, about 6 minutes each |
| Types of the editor and the browser tests, eslint, tooling (316 of 316), public hygiene | Clean |

Part 2 changes no code of the engine or the editor, only tests and pages.

Skills used: writing-tests, wait-efficiently.
