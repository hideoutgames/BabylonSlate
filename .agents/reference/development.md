# Development

Commands and environments for working on Haptic from this repository.

## Commands

```bash
pnpm install
pnpm dev                 # editor dev server, localhost:5173 only
pnpm dev --host          # also expose it on the local network (opt-in)
pnpm docs:dev            # docs site from docs/, served at /docs/
pnpm --filter docs-site build  # docs site for the editor's Documentation tab (pnpm dev serves it)
pnpm test <files>        # focused unit tests (always name files; see testing.md)
pnpm build:pages         # production editor with its bundled docs site, as deployed to GitHub Pages
```

`pnpm dev` first bundles the player (`vite build`, with the player build's own checks), which the dev server serves at `/player/` for Preview Build and Export, and does not type-check it: the IDE, `pnpm typecheck --filter player` and the CI typecheck report type errors.

`pnpm dev` serves the documentation site's last build (`apps/docs/.vitepress/dist`) at `/docs/` for the Documentation tab; until `pnpm --filter docs-site build` has built it for that base, the tab shows that command instead ([documentation](architecture/documentation.md#bundled-site)).

Local verification policy and the full command list: [testing.md](testing.md).

## Pages preview

- Pushes to `main` deploy the editor to `https://hideoutgames.github.io/BabylonSlate/` with its bundled docs site at `/BabylonSlate/docs/` (`.github/workflows/preview.yml`): the editor build builds the site for that base and copies it into its output.
- The Pages build is the production editor (`VITE_TEST_MODE=false`): it has no test-mode storage or test hooks and ignores `?test=1`. Test mode (no folder prompts, Create Project prefills TestProject) is for the dev server (`?test=1`) and Playwright builds.
- The production editor chunks differently from the test-mode builds the browser tests load, so a chunk fault can reach Pages with every e2e shard green. Preview fails the deploy, and Verify's `static` job fails, when a built chunk reads a binding across a chunk import cycle while it evaluates ([bundle rules](architecture.md#bundle-chunk-and-worker-rules)); after `pnpm build:pages`, `node scripts/chunk-cycles.mjs apps/editor/dist` runs the same check. `pnpm test:e2e` runs it on each test-mode build it makes, before publishing it ([testing.md](testing.md#local-test-execution)).
- The docs site writes `sitemap.xml` and each page's canonical, OpenGraph and Twitter tags with its Pages URL (`SITE_URL` in `apps/docs/.vitepress/config.ts`), whatever base a build uses. It has no `robots.txt`: crawlers read one only at the host root, which a project Pages site cannot serve.
- Pages source must stay **GitHub Actions**. Switching it to "Deploy from a `/docs` folder" would replace the editor with Jekyll-rendered Markdown.
- If the Preview workflow fails with a 404 deployment error, Pages is not enabled: Settings → Pages → Source: GitHub Actions, then re-run Preview.

## Physical iPad on the local network

1. `pnpm dev --host` (player: `pnpm --filter player dev --host`; port 5174).
2. Open the printed Network URL in Safari on the iPad; allow incoming connections in the firewall.
3. Stop the server when done. Never use `--host` on untrusted networks.

A plain-HTTP LAN origin is not a secure context: service workers and the cross-origin isolation shim behave differently from the HTTPS Pages preview.

## Manual iPad checklist (about 5 minutes)

1. Homepage in test mode (dev server with `?test=1`); Create Project prefills TestProject.
2. Toolbar: Save All, Undo/Redo, Play, Windows, Focus, Search, Settings.
3. Scene viewport (2D/3D toggle) and graph document tabs.
4. Content Browser lists project assets.
5. Play overlay opens and closes with **Stop**.
6. Long-press a tab header to drag panels.
7. Two-finger pan/orbit in the viewport; pan/pinch on a graph.
8. iOS app only (no browser shows it): close the app, hold the iPad upright, start it, then turn it to landscape. Open a project: the toolbar's **Debug** menu opens downwards with every item on screen, and a long-press menu near the bottom edge stays on screen.
9. On-screen keyboard, in Safari and in the iOS app: in a Class, add an event, an Event Dispatcher, a variable and a function low in the **Class** window. Each name field shows above the keyboard at once, and the editor goes back when the keyboard closes. Tap a text field low in the **Inspector**: it moves once, not twice.

## Display refresh rate on iOS (ProMotion)

- Every web view frame (`requestAnimationFrame`, so the editor, Play and packaged games) runs at up to 60 fps in the iOS and iPadOS apps, also on 120 Hz ProMotion displays, and at up to 30 in Low Power Mode or under heavy thermal throttling. WebKit's `PreferPageRenderingUpdatesNear60FPSEnabled` preference is on by default outside visionOS (it picks the whole division of the display rate nearest 60), and no public `WKWebView`, `WKPreferences`, `WKWebpagePreferences` or Info.plist setting turns it off. Safari's **Feature Flags** toggle reaches Safari only.
- Do not add the private `WKPreferences` `_features` / `_setEnabled:forFeature:` SPI, `WKWebView` SPI or user-default overrides that change it: private API risks App Store rejection. Driving the game from a native `CADisplayLink` at 120 Hz would only run logic frames the web view never shows.
- Engine side, every rate is handled: `FrameDeltaSmoother` keeps a finer measured interval when the display slows to a whole multiple of it (120 to 60, 60 to 30 in Low Power Mode) and measures a faster rate again within about a second (`frame-signal.test.ts`).
- Electron and Chromium follow the display's refresh rate, including macOS ProMotion; Android's WebView follows the rate Android gives the window, which the shells do not request.

Device check (record the device, OS version and each rate read):

1. Read the rate with every cap above 120, so a cap cannot hide it. Editor: **Engine Settings > Viewport**: **Viewport Frame Cap (FPS)** 240 and **Half Rate When Idle** off, then the viewport's **Show FPS** while orbiting. Play: the project's **Play Frame Cap** 240 (or `framecap 240`) and the Play toolbar's **Stats**. Packaged game: **Project Settings > Export > Bundle Debugger** on and an Execute Console Command node running `framecap 240` and `showfps` on start. Safari Web Inspector (a Mac's Develop menu) attached to the editor app can also count `requestAnimationFrame` callbacks over a few seconds.
2. ProMotion iPad Pro and iPhone Pro, Low Power Mode off: expect 60 in the editor viewport, Play and the packaged game; Low Power Mode on: expect 30. Toggle Low Power Mode during Play: the frame rate follows and Delta Seconds stays steady (no jump in movement speed).
3. 60 Hz iPad: 60, and 30 in Low Power Mode.

## Device checks for the frame model

CI runs fixed `tick()` frames on software GL and has no 60 or 120 Hz display, so none of the per-frame logic, frame signal or physics interpolation behaviour ([bridge](architecture/bridge.md#frame-signals), [physics](architecture/physics.md#tick-and-sync)) is measured there. After changing it, play the Feature Test starter's main scene on real hardware (Safari Web Inspector attached for the console and timelines; `possess "Tick Showcase Camera"` in the console frames the Physics zone's tick showcase, with `FT_HUD`'s frame meter over it) and check each row on each device: the baseline 60 Hz A16 iPad, a 120 Hz ProMotion iPad, and each again in Low Power Mode, where WebKit may throttle animation frames (often to 30 Hz). The iOS and iPadOS web view presents at most 60 fps even on ProMotion, so the rows that name 120 Hz need the desktop app on a high-refresh display.

| Check | Pass |
| --- | --- |
| Frame rate | With Play Frame Cap at Display Refresh Rate, **Stats** fps matches the rate the host presents: 60 on every iPhone and iPad, ProMotion included ([Display refresh rate on iOS](#display-refresh-rate-on-ios-promotion)), and the panel's own rate (60, 120, 144) in the desktop app on a high-refresh display. It holds steady at whatever rate Low Power Mode allows; `framecap 60` on a 120 Hz desktop display holds an even 60. |
| Frame signal pairing | No frame-signal stall warning in the Output Log. A Profiler recording's **Completed Game-Frame Interval** median equals the refresh interval and its tick count equals its frame count (one logic frame per presented frame). |
| Constant Delta Seconds | `FT_PhysSpring`'s line reads `ran 60 Event Physics Ticks over 60 frames` at 60 Hz, about 120 frames at 120 Hz and about 30 at 30 Hz; a temporary Print of Get Delta Seconds shows the same value every frame (0.0167, 0.0083 or 0.0333), not alternating, with and without cross-origin isolation. |
| Script-set values | The Physics zone's `FT_PhysTickMeter` glow and `FT_HUD`'s `FT_UIFrameMeter` bar sweep without steps or stutter, one sweep every 4 s at every rate. |
| Physics interpolation | `FT_PhysSpring`'s ball bobs smoothly and the dropped box falls and settles on the stack without judder at 120 Hz; a follow camera on a body (the Mannequin pushed into the Physics zone) does not shake. |
| Physics rate | The spring's bob period and the stack's fall take the same time at 60 Hz, 120 Hz and in Low Power Mode. |
| Shared memory in WKWebView | Safari's Web Inspector console reports `crossOriginIsolated` true and `typeof SharedArrayBuffer` `"function"`; in the iOS app on iOS 27 the first is true and the second `"undefined"`, and on iOS 26 false and `"undefined"` (expected, not run on iOS 26) ([threading model](engine-plan.md#threading-model)). Where memory cannot be shared, Play still runs (the transferable snapshot path), and the rows above still pass. |
| Heat and battery | Ten minutes at 120 Hz: no thermal throttling warning, and **Stats** script and physics times stay under the 7.3 ms frame budget. |

## Native storage checks (device or simulator)

CI compiles the storage plugins but runs no native code; check these by hand after changing them ([binary storage transport](architecture/vfs.md#binary-storage-transport)):

1. Create, save, close and reopen a project with a large asset (tens of MB): it round-trips, and Safari or Chrome remote inspection shows `haptic-storage://` (iOS) or `/_haptic_storage/` (Android) requests rather than base64 plugin calls.
2. iOS Files app, On My iPad > Haptic: projects appear; `__haptic_derived__` does not. In the app container, `Library/Application Support/Haptic` exists and is excluded from backup.
3. A project in a chosen iCloud Drive folder with an evicted file: opening it downloads the file without a stall of several seconds per file.
4. Open a chosen folder, return to the Homepage, open another: both work, and repeated switching never ends in **Reconnect Project**.
5. Kill the app during a save: the file holds the old or the new contents, never a truncated one, and no `.haptic-<uuid>.tmp` appears in the Content Browser.
6. Peak memory while opening and saving the large asset (Xcode memory gauge, Android Studio profiler) stays near twice the file size.

## Native shells (Capacitor)

```bash
pnpm --filter editor ios:sync && pnpm --filter editor exec cap open ios          # needs a Mac with Xcode
pnpm --filter editor android:sync && pnpm --filter editor exec cap open android  # needs the Android SDK
```

- `ios:sync` / `android:sync` build the editor (with the embedded player) and run `cap sync`. `ios:sync` then restores the custom Secrets, ScopedStorage, AudioLifecycle, Memory, DeviceState, FileExport and AuthSession plugin classes in `capacitor.config.json`: never run `cap sync ios` directly.
- `--demo` (`pnpm --filter editor ios:sync --demo`, `android:sync --demo`) builds with `VITE_MOBILE_DEMO=true`, so the app skips the required sign-in for simulator and emulator testing. A later sync without it restores sign-in; distribution builds refuse it. For `ios:build` / `android:build`, set `VITE_MOBILE_DEMO=true` in the environment.
- Social sign-in returns through `haptic://sso-callback` ([accounts](architecture/accounts.md#social-sign-in)): simulator and emulator builds receive it, the Electron app only when packaged on macOS and Linux, and every Clerk instance needs the redirect on its mobile SSO allowlist.
- `ios:build` / `android:build` add an unsigned simulator build / debug APK. Signing, archives and uploads are distribution operations: [distribution.md](distribution.md) and [the distribution rule](../rules/distribution.md).

## Automated checks on a device

Runs a Feature Test check ([modes](feature-test.md#on-device-check-and-benchmark)) on an iPad without touching it. The Mac and the app talk only through files in the app's data container, under `Library/Application Support/Haptic/Automation/`.

### From the Mac

```bash
pnpm --filter editor ios:device                        # build this checkout as "Haptic Dev" and install it
pnpm ipad:check --check benchmark                      # run a check, bring the report back
pnpm ipad:check --check benchmark --wait-for-thermal nominal --baseline .cache/ipad/<earlier run>
```

Once per iPad and Mac: pair the iPad over the cable, turn on Developer Mode on the iPad (Settings > Privacy & Security), and sign in to an Apple account that can provision apps in Xcode (Settings > Accounts). Keep the iPad unlocked for the whole run: a locked iPad starts no app and suspends a running one. The Ruby in `.ruby-version` must come first on `PATH` (`ios:sync` runs CocoaPods through Bundler, and Capacitor's sync first installs whatever `Gemfile.lock` names and that Ruby lacks).

**The iPad**: `--device <name or id>` or `HAPTIC_IOS_DEVICE`, else the only paired iPad in reach. Both commands refuse anything but a physical iPad.

**`ios:device`** ([`ios-device.mjs`](../../apps/editor/scripts/ios-device.mjs)) runs `ios:sync --demo` (no sign-in), builds Release for the iPad with automatic development signing into `.cache/ios-device/`, checks the built app's identity and entitlements, installs it, and writes the commit, whether the tree was dirty and the time to `.cache/ios-device/installed.json`.

- The app is separate from the TestFlight one: display name Haptic Dev, bundle ID `no.hideout.babylonslate.dev`, its own projects. The project's `HAPTIC_DISPLAY_NAME`, `HAPTIC_BUNDLE_ID` and `HAPTIC_ENTITLEMENTS` build settings are overridden on the command line; every other build keeps their defaults.
- `AppDevelopment.entitlements` is `App.entitlements` without push. It keeps the memory entitlements, which change what a benchmark measures. No iOS build declares the `haptic://` scheme.
- The signing team is private and never in the project: `--team` or `HAPTIC_IOS_TEAM`, else the only team of Xcode's accounts.

**`ipad:check`** ([`ipad-check.mjs`](../../scripts/ipad-check.mjs)) writes `request.json`, restarts the app, follows `runs/<id>/status.json` every 5 s and copies `report.txt`, `report.json` and `status.json` to `.cache/ipad/<id>/` (`--out`), with a `run.json` of its own: the outcome, whether and when the app was off the screen, the longest gap between two statuses, other apps that started meanwhile (`otherApps`, by name; `devicectl` gives no start times, so the processes are compared every 30 s), the thermal states it saw, and the `installed` commit from `.cache/ios-device/installed.json` (a development build reports no commit itself; null when the app on the iPad was not installed from this checkout).

| Option | For |
| --- | --- |
| `--check quick\|full\|benchmark\|breakdown\|profile\|soak` | Required |
| `--minutes`, `--scene`, `--quality low\|medium\|high\|ultra`, `--row-seconds` | `soak` |
| `--memory`, `--no-memory` | The footprint of the app's web content and GPU processes at each row, and its growth in MiB a minute (on by default for a `soak`): `xctrace`'s Activity Monitor ([`ios-memory.mjs`](../../scripts/ios-memory.mjs)), the only reading of them there is. The trace, which lists every process, is deleted after each. One short run does not judge a fix: three 5-minute runs of `main` in one build gave +17, +83 and +128 MiB a minute, so take 15 minutes or several runs. Under a soak's rows, each thread's full garbage collections (`collections`, which every soak turns on) are listed with the web process's footprint in the readings around each: `--row-seconds 15` reads it often enough |
| `--drop-editor-world-during-play` | Any check: turns Engine Settings' **Drop Editor World During Simulation and Play** on for this run only, so the page holds the game's world alone. The report's `Automated run` line says whether a run had it on, asked for or not, and `--baseline` warns when only one of two runs had |
| `--no-probes`, `--restart-play-at <minutes>` | `soak`: leave out the GPU-busy fences and synthetic loads, to tell a slowdown from what measuring it costs; stop Play and start it again in the same page, to tell Play's state from the page's |
| `--breakdown-method`, `--all-scenes` | `breakdown` |
| `--repeat <n>` | `benchmark`: runs it `n` times (30 at most), each from nominal heat, in numbered folders, and gives each scene's and profile's median, range and every sample. Use it for any figure to quote: an A16 iPad whose GPU is left idle between frames slows it down some seconds in, so the same build runs a scene at one of two speeds and one 5 s sample can read 60% slower. Samples that fall into two groups are marked `TWO SPEEDS`, never averaged. Each run's rate over its window's last second is listed too, here and with `--baseline`: the iPad can slow down inside a window, so a difference in the averages alone may only be when it did ([reading a Benchmark](feature-test.md#on-device-check-and-benchmark)) |
| `--scenes <a,b>` | `benchmark`, `full`: only these scenes |
| `--tiers <low,medium>` | `benchmark`: only these profiles |
| `--commands "<line>"` (repeatable) | Console lines to run first, to measure a suspect. `gpuprobe on` adds each Benchmark row's passes and GPU time per stage instead |
| `--wait-for-thermal nominal\|fair`, `--max-wait-minutes` (20) | Let the iPad cool down before the check |
| `--timeout-minutes` | Limit from launch to the end; the default depends on the check and includes the soak and the wait |
| `--baseline <folder>` | Compare with an earlier run's folder: a Benchmark's medians (a difference counts only past both sides' own ranges, with three samples a side, between the faster groups where there are two); fps, p95 and GPU busy per scene and row of other checks; for a Soak also CPU, both synthetic loads, heat and battery per row, the first three and last three rows, and each thermal state change. Warns when the runs started, or a row ran, at different heat, or when Play ran under different frame caps (Automatic is 30 on an iPad; `--commands "framecap 0"` runs a check at the display's rate) |
| `--allow-interrupted` | Compare although one of the two runs was interrupted; refused without it |
| `--bundle-id` | Another build of the app |

| Exit code | Meaning |
| --- | --- |
| 0 | Finished |
| 1, 2 | Unexpected failure; wrong arguments |
| 3, 4, 5 | No iPad; locked; app not installed |
| 6 | Request not picked up within 60 s: the build has no automation or is a release build |
| 7 | No heartbeat for 60 s: the app was started once more, without a request, to write the report of the run that stopped |
| 8 | Not finished in time (the check may still be running) |
| 9, 10 | The check failed; the app stopped during it (new crash logs of our app and WebKit and memory-kill logs, `JetsamEvent`, are copied beside the report; another app's never) |
| 11 | iPad unreachable for 60 s |
| 12 | Finished, but interrupted: the app was off the screen for part of it (another app came to the front), so it is no measurement |

**TestFlight**: a test-channel TestFlight build also honours request files, and its container is reachable the same way (`--bundle-id no.hideout.babylonslate`); a release build ignores them. It measures only merged, uploaded builds. These tools never install over, remove or write to the TestFlight app beyond its Automation folder.

**`devicectl`** is used only through [`ios-device-control.mjs`](../../scripts/ios-device-control.mjs). Never pass `--remove-existing-content` to `device copy to`: it emptied the whole container, not only the destination folder. No command deletes a single file, so a request nobody picked up is overwritten with `{}`, which the app deletes unanswered.

### In the app

A computer starts a [Feature Test check](feature-test.md#on-device-check-and-benchmark) on an iPad or iPhone with no tap: it writes `request.json`, launches the app and reads the run's folder until its status ends. Everything is in the app's data container under `Library/Application Support/Haptic/Automation/` (`createAutomationStorage`). Only the iOS app in a build outside distribution or a test-channel build looks there; a release-channel build never does, and Android has no such folder.

`request.json`:

```json
{
  "id": "soak-1",
  "check": "soak",
  "options": { "soak": { "scene": "main", "minutes": 15, "rowSeconds": 30, "quality": "medium" } },
  "waitForThermal": { "state": "nominal", "maxMinutes": 10 }
}
```

| Field | Value |
| --- | --- |
| `id` | `^[a-z0-9-]{1,40}$`; `invalid` is reserved |
| `check` | `quick`, `full`, `benchmark`, `breakdown`, `profile` or `soak` |
| `options.breakdownMethod`, `options.allScenes` | A Breakdown's method (`add-one`, `remove-one`, `water`, `shadows`) and whether it plays every scene |
| `options.dropEditorWorldDuringPlay` | Sets Engine Settings' **Drop Editor World During Simulation and Play** (`true` or `false`) for the run, before its project opens. The app's own value is put back when the run ends or fails, or at the next launch after a crash. Without the option the app's own value stands |
| `options.soak` | `scene` (a check scene's name, `main`), `minutes` (1 to 60, 15), `rowSeconds` (10 or more, 30), `quality` (`low` to `ultra`; none runs no tier command), `probes` (false: no GPU-busy fences or synthetic loads), `restartPlayAtMinutes` (1 to 60) |
| `options.scenes`, `options.tiers`, `options.commands` | A Benchmark's or Full's scenes, a Benchmark's profiles, and console lines run before Play is measured and again after each profile's own commands (`FeatureTestCheckNarrowing`). The report says `NOT A PLAIN CHECK` with them and each line's answer; `gpuprobe on` instead runs a Profile's GPU probes on each Benchmark row |
| `waitForThermal` | Waits on the Homepage until the thermal state is `state` (`nominal` or `fair`) or cooler, for `maxMinutes` at most. Where the host reports no thermal state the check starts at once and says so |

- **When**: once per launch, as the Homepage loads its project list, so the app must be past sign-in (a signed-in user or a `--demo` build). A request that arrives later waits for the next launch.
- **Validation** ([`feature-test-automation-request.ts`](../../apps/editor/src/lib/feature-test-automation-request.ts)): a wrong type, an unknown check, scene or field, or a number out of range refuses the request: `runs/invalid/status.json` says why with state `failed`, and the request is deleted. An empty object `{}` is a withdrawn request: deleted with no answer.
- **`runs/<id>/request.json`**: the request is moved here before anything else, so a crash never runs it twice. An earlier run's results under the same id are deleted.
- **`runs/<id>/status.json`**: `{ id, state, stage, updatedAt, startedAt, thermal, lowPowerMode, error? }`, replaced atomically at each stage and every 5 s. `state` is `starting`, `waiting-thermal`, `running`, `finished`, `failed` or `crashed`. `updatedAt` changes with every write: judge a live run by that, not by comparing clocks. The app's main thread writes it, so a long scene load can delay a write past 10 s: allow a minute before calling a run dead.
- **Results**, written before the state becomes `finished` or `failed`: `report.txt`, the text **Copy Report** gives, and `report.json`, `{ request, build, thermalAtStart, report }`, where `report` is the `FeatureTestCheckReport` the text is rendered from (null when the check never started). Sweep rows are in `report.scenes[].play.benchmark`, a Soak's in `report.scenes[].play.soak.rows`. `report.automation.hidden` lists when the app was off the screen, `{ atMs, ms }` from the start of the run (`ms` null while it lasts): such a run is no measurement.
- **Pictures**: each Benchmark row keeps the frame presented after its window, `runs/<id>/pictures/<scene>-<profile>.jpg`, named by the row's `picture`.
- **`finished`** means the check ran to its end, whatever it found: failed scenes are in the report. A cancelled check, a project that did not open and a Soak that ended early are `failed`, with `error`.
- **Crash**: at the next launch, a run whose state never ended becomes `crashed`, and `report.txt` and `report.json` hold what the unfinished check had kept, its rows so far included (`report.unfinished` marks it; no `report.json` when it had kept nothing). A web page the system killed reloads by itself, so this can come seconds after the crash, with no launch.
- **Cause of a crash**: `WebProcessWatch` ([`BabylonSlateDeviceStatePlugin.swift`](../../apps/editor/ios/App/App/BabylonSlateDeviceStatePlugin.swift)) stands before Capacitor's navigation delegate and notes `webViewWebContentProcessDidTerminate` in the app process's memory, which the reloaded page reads. So the status and report say as a fact whether the system terminated the web content process, the whole app stopped, or the page was only reloaded; iOS gives no reason for a termination.
- **Screen**: kept on from the moment the request is taken. The computer cannot unlock the device or wake it before that.

## Desktop host (Electron)

```bash
VITE_BASE_PATH=/ pnpm --filter editor build   # once, and after editor changes
pnpm --filter desktop dev                      # -- --renderer <dir> stages another build; other arguments go to Electron
```

- `dev` ([`scripts/dev.mjs`](../../apps/desktop/scripts/dev.mjs)) runs `build:host` (which also stages `dist/host/icon.png`, a copy of `build/icon.png`), stages `dist/dev/app/` (`host/`, `renderer/` through `stageRenderer` without the distribution `build-manifest.json`, `package.json` with `productName: "Haptic"`) and starts Electron on it. Everything is under the ignored `dist/`.
- macOS: it runs `dist/dev/Haptic.app`, a copy of `Electron.app` with `CFBundleName`/`CFBundleDisplayName` Haptic, bundle ID `no.hideout.babylonslate.dev` (never the installed app's), `electron.icns` converted from `build/icon.png` with `sips` and `iconutil`, and an ad-hoc signature (`codesign --force --deep --sign -`). Rebuilt when Electron, the icon or the script changes. Helper apps keep Electron's names (Activity Monitor shows **Electron Helper**). Without the copy, the bold menu-bar title and the Dock tooltip read Electron: they come from the bundle's `Info.plist`, and `app.setName` does not change the name the OS uses.
- Windows and Linux run `node_modules/electron`'s binary. The window icon is `host/icon.png` and the name Haptic (`desktop-shell.ts` `hostIdentity`). Not changeable at runtime: on Windows the taskbar group, pinned shortcut and Task Manager name and icon come from `electron.exe`'s resources (Electron); on Linux Wayland the dock name and icon come from a `.desktop` file matching the app ID (`haptic`, from `productName`), which an unpackaged run has none of; X11 uses the window class (`haptic`/`Haptic`) and the window icon.
- Electron derives an unpackaged run's `userData` folder and its macOS Safe Storage keychain item (`<name> Safe Storage`, account `<name> Key`, fixed once the main script has run, before `will-finish-launching`) from the run's `package.json` name. The host pins `userData` and calls `app.setName("Haptic")` only at `will-finish-launching`, so renaming moves neither. `dev` names the run `Haptic Development`: `<appData>/Haptic Development` and `Haptic Development Safe Storage`, never an installed Haptic's projects, settings, secrets or keychain item. `--user-data-dir=<dir>` overrides the folder.
- Each rebuilt `Haptic.app` has a new ad-hoc signature, so macOS asks once for access to the keychain item (**Always Allow**). Until answered, the main process is blocked in a synchronous keychain call and ignores SIGINT and SIGTERM; `dev` forwards Ctrl+C and kills the run after 5 seconds.
- Packaged builds take name and icon from electron-builder (`productName`, `build/icon.png`; the Windows exe keeps resource editing through `signExecutable: false`).
- Editor menu (`editorMenuTemplate`): macOS has the app menu, **Edit**, **View** (**Actual Size**, **Zoom In**, **Zoom Out**, the only **Toggle Full Screen**; `NSFullScreenMenuItemEverywhere` is registered false so AppKit adds no second one) and **Window** (with **Close Window**); Windows and Linux a visible **Edit**, **View** (F11 full screen) and **Window** (**Minimize**, **Close**). Only unpackaged runs add **Developer** (**Reload**, **Force Reload**, **Toggle Developer Tools**: Alt+Cmd+I on macOS, Ctrl+Shift+I elsewhere); packaged builds have no item or accelerator for them. Exported games keep their own menu (`game-host.ts`).
