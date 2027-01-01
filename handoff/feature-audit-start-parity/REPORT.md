# Audit: the first hour, and the hosts against each other

**State: part 1, the first hour, is done and can be reviewed. Part 2, the hosts, is under way.**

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

## Question for the owner

1. **Should the 2D starter's Class be named Robot?** Its Class and its Scene are both called **main**. "Double-tap the main scene" therefore has two tiles to choose from, told apart only by the small word under the name. In Basic 3D the Class is called **Mannequin**.
   - *Recommended:* name it **Robot**, like its Sprite and its folder.
   - Leave it. The page names the Class now.

Skills used: writing-tests, editor-ui-components, wait-efficiently.
