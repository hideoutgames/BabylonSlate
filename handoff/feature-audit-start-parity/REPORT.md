# Audit: the first hour, and the hosts against each other

**State: part 1 is reviewed and on the clean branch `agent/start-audit-clean-s15t`: see "After the review" at the end of part 1. Part 2, the hosts, is under way.**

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
