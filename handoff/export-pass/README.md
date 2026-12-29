# Handoff: exports and 2D (export-pass)

Handoff only. Never merge this folder or its commit. All real work of this role is in `main`; nothing on the branch waits to be merged.

## The task

Two jobs, one after the other:

1. Test 2D, in-game UI (Scene Layers) and publishing by hand, and read the nodes of those areas against their code and pages. Fix plain faults, ask about the rest.
2. Find what works in Play and not in a Preview Build or an exported web game. Then, for each batch of merged branches, run the same pass on the batch and on the `main` it is compared with, and report only what differs. The batch went to CI after this pass.

Rules that applied: work on the own branch only, no pull request, no change to a batch branch, questions to the coordinator, targeted checks only, screenshots and scratch files outside the repository.

## State

| | Commit |
| --- | --- |
| `main`, and the last real commit of `agent/bugsweep-2d-ui-q7m2` | `dc5cba80f3be5f03bc9b0b51ef35d3dd5ca440f8` |
| Last version recorded in all scenes and modes | `05e450f42002cc32083bbabbc051f02fef29ac0b` (the sixth batch before its last fixes; `main` differs from it by no runtime or renderer source, only tests there) |
| Version it was compared with | `3a84cd5a8f2da2f3054c1e47370b3e2790c00381` |

Merged in the last three batches, all accepted:

| Commit | What for |
| --- | --- |
| `cffc7e85` | A package and a Preview Build follow an Animation Event whose Duration changed after its node was placed |
| `e06ec458` | Play no longer waits forever when several actors spawn at once (the default Save Game was read inside a script compile) |
| `d5a61149` | Starter: FT_CodeSpin printed "turns undefined" |
| `9e7e01e7` | The Packaging window lists unsaved documents |
| `2917e947` | Wording of the Startup Scene hint |
| `4a86da28` | Starter: the Save Probe passes on a game's second launch |
| `24e08f22` | Event On Scalability Changed runs for requests only, not at start |
| `ff0f7429` | A departing Scene's layers stop ticking before their actors are removed |
| `8f0bad21` | A Timeline Clip whose bound object was destroyed is not reported as not bound; the starter's FT_HUD stops its clip |
| `79a808a6` | The Scene Layers page says what a layer does while the game leaves its Scene |
| `42d6fe3f` | The mannequin shadow test reads only pixels the body part fills |

Not merged: nothing. The role's own work holds nothing back.

## Open

1. **Should a graph error stop packaging and a Preview Build, as it stops Play? The user decides; nothing is built.**
   - Today, with a Class whose Float output is wired into a Branch's Bool: Play shows Compile Errors, with the buttons Cancel and Play Anyway. For the same project a Preview Build starts at once, and Packaging finishes, both without a warning. Checked once by hand on `7cc0e671`; not run again since.
   - `docs/publishing/index.md` says such an error stops both, "as it stops Play". The test "a rule whose wire does not fit exports, as a Class with one does" in `apps/editor/src/services/export-game.test.ts` holds today's behaviour on purpose. Both are still so on `dc5cba80`.
   - A graph whose code generation fails, a Behaviour Tree error and a Timeline Clip error do stop both.
   - Options: (a) stop both, as the page says (recommended); (b) package, and list the errors under Packaging Warnings and in the Output Log; (c) keep it and correct the page.
   - Next step after a decision for (a): change that test's expectation first, then the check in the export service.
2. **Uncompressed color Textures are darker at a distance than compressed ones.** See the numbers below. `docs/publishing/preview-build.md` says it for a Preview Build. The fix exists on `agent/gltf-conformance-q7m2` at `c08f28f48086a52857cc08882571d11e3fefadd1` (sRGB formats), held for runs on the user's devices.
   - The user must know that it also makes compressed Textures slightly brighter near the camera (171 to 177 in the checker floor).
   - `docs/assets/texture.md` speaks only of compression. A sentence on uncompressed Usages was planned for the next batch and is not written.
3. **The next batch** needs the pass below. Record a new baseline first.
4. Small faults, seen and not fixed, all low:
   - In the touch layout at 1194 px wide, the names of Tilemap layers are cut to "G...". A row wraps its buttons under the name only below 5rem (`packages/editor-kit/src/named-list-editor.tsx`, still so on `dc5cba80`); 8rem in the touch layout, as `pin-list-editor.tsx` has, was recommended and not decided.
   - An open Dropdown list does not highlight the current option. At Touch Target Size 2x a narrow Outliner's search shows only "Se".
   - Increment on a slider with Step 0 moves by 1, the arrow keys by 1/100 of the range; the page does not say so.
   - `e2e/mouse-look.spec.ts` "the view turns with the mouse" failed once in a full run (815 degrees, 1000 expected), passed 4 of 4 alone and in one later run. Cause unknown.

## Run the pass

Needs Node, pnpm, `unzip` and Playwright's Chromium. Everything is written to `$WORK`, by default a folder in the system's temporary directory. Keep the scripts out of the checkout under test: take this folder from the handoff commit, for example

```bash
git worktree add ../handoff agent/bugsweep-2d-ui-q7m2
git worktree add --detach ../base dc5cba80f3be5f03bc9b0b51ef35d3dd5ca440f8
git worktree add --detach ../batch <sha of the batch>
(cd ../handoff && pnpm install --frozen-lockfile)     # patch-colour.mjs and where.mjs read Playwright from here
export WORK=$HOME/haptic-export-pass HAPTIC_RENDER_NATIVE_GPU=1; H=$PWD/../handoff/handoff/export-pass; mkdir -p $WORK
$H/build.sh $PWD/../base  $WORK/art-base               # about 1 minute each
$H/build.sh $PWD/../batch $WORK/art-batch
$H/pass.sh base  $PWD/../base  $WORK/art-base  7811    # 30 to 40 minutes each with software rendering
$H/pass.sh batch $PWD/../batch $WORK/art-batch 7812
```

Use absolute paths, and one port per name: the project is stored for its port, so a later script on the same project needs the same port.

`pass.sh` creates a new Feature Test project with the version's own editor (never open one project in both versions: Textures are encoded at creation), packages it without and with Bundle Debugger, then runs the eight start Scenes in Play, Preview Build, the debugger export and the release export. Each is held at tick 240 through the console's `pause` and `step`, and pictured at 1280 x 720. Then come the functional steps: audio before and after the first click, button, keys, pointer lock, text input, scroll box, console commands, a save read back after a reload, `ft_travel`, `changescene`, `quit`; the iPad landscape profile and the touch joystick in the export. A fifth argument limits the scenes (`FT_Lights,FT_World`); `NOFUNC=1` leaves the functional steps out.

Read the result, in `$WORK`:

```bash
cd $WORK
grep -h wall base/ed.log base/exp.log base/rel.log | cut -c1-400     # ready, log lines, problems, console, failed, 404
node $H/where.mjs base batch                                         # changed share, brighter or darker, the three cells that differ most
node $H/patch-colour.mjs 1140,360,120,90 base/pic-FT_Stress-play.png batch/pic-FT_Stress-play.png
node $H/fcmp.mjs base/func-export.log batch/func-export.log          # steps that differ; also func-ipad, func-preview, func-play
node $H/size.mjs base/export batch/export                            # bytes by kind
$H/times.sh base=$PWD/../base=$WORK/art-base batch=$PWD/../batch=$WORK/art-batch   # with absolute paths, nothing else running
```

- The changed share is taken at 160 x 90; a pixel counts when its mean difference is over 12 of 255. For single pixels compare the pictures at full size.
- `fcmp.mjs` also lists steps where only an accompanying log line differs (the stumbler, the UI cards). Read the answers.
- `func-preview.log` ends with "Frame was detached": the last step, `quit`, closes the frame the script reads. That is not a fault.
- Release exports leave out Development Only nodes such as Print String, so read log lines from the debugger export.

### On the Mac's GPU

`HAPTIC_RENDER_NATIVE_GPU=1` makes `lib.mjs` start full Chromium with the arguments of the `perf-gpu` project (ANGLE on Metal on a Mac). Written from that project's arguments and **never run**: every number here is from Chromium's software renderer on Linux. Therefore:

- Record your own baseline. Pictures from the software renderer will not match a GPU's.
- Compare the baseline with itself first (two runs of the same version) to learn what varies.
- Frame rates, load times and GPU memory mean something only there.

## Numbers

All with software rendering. "1 run" means one recording for each scene, mode and version.

### Pictures, `05e450f4` against `3a84cd5a` (1 run)

| Scene | Play | Preview Build | Debugger export | Release export | Why |
| --- | --- | --- | --- | --- | --- |
| FT_World | 0.0% | 0.0% | 0.1% | 0.0% | |
| FT_Lights, FT_Occlusion | 0.0% | 0.0% | 0.0% | 0.0% | |
| FT_Stress | 1.9% | 2.0% | 2.2% | 1.8% | falling bodies, particles |
| FT_2D | 2.1% | 1.1% | 0.8% | 1.7% | moving things |
| FT_Animation | 9.9% | 0.0% | 8.3% | 8.0% | pose |
| main | 16.4% | 13.4% | 11.3% | 4.9% | moving things |
| FT_Portals | 18.1% | 17.3% | 21.1% | 3.6% | the walker's place |

One version's Play against its own Preview Build differs in the same scenes: main 11%, FT_Animation 9%, FT_Portals 12% (75% on an earlier version), FT_Stress and FT_2D 3%. A small change could hide there; look at the pictures. FT_World, FT_Lights and FT_Occlusion are steady, so anything over 0.2% in them is real.

FT_Stress foliage patch (`1140,360,120,90`): 174,202,206 on `3a84cd5a`, 1 run in each mode. When Foliage was lit from the inside for a time, it read 79,108,125 and FT_World changed by 2.4%.

### Checker floor

A floor with a 512 px image of 2 px black and white checks, unlit, alone in the Scene. Colour at a distance (patch `560,400,160,6`), 1 run each:

| Case | `05e450f4` | `c08f28f4` (sRGB formats) |
| --- | --- | --- |
| Compressed: Play and export | 184,182,178 | 184,182,178 |
| Compressed Texture, Preview Build | 117,115,112 | 185,183,179 |
| Compression held back, Play | 117,115,112 | 185,183,179 |
| Pixel Art, Mipmaps On, all three modes | 117,115,112 | 185,183,179 |

`3a84cd5a` read 117,115,112 in all three modes with the compressed Texture. The starter cannot show this: its 15 compressed Textures are flat swatches and character images. To repeat it (about 5 minutes for a version):

```bash
$H/floor.sh base $PWD/../base $WORK/art-base 7831
```

It prints the patch of every picture: `normal`, `pending` (the server never answers the request for the encoder's script) and `pixel` (Usage and Mipmaps set in the Texture editor).

### Times, 2 runs each on an idle machine

| | `3a84cd5a` | `05e450f4` |
| --- | --- | --- |
| First Play of main until ready | 44.3 and 38.5 s | 42.0 and 39.9 s |
| Packaging | 4.5 and 4.0 s | 4.5 and 5.1 s |
| Creating the project | 6.8 and 6.8 s | 7.4 and 6.8 s |

Package size, 1 run: 30,229,380 bytes unpacked on `3a84cd5a`, 30,234,594 on `05e450f4`.

### Mannequin shadow

`e2e/basic-3d-mannequin-shadow-hosts.spec.ts` failed once in five runs, with 101 of 141 contact samples (0.716, more than 0.8 wanted). Repeats: 4 of 4 passed on the branch and 4 of 4 on `main`. The test freezes the mannequin at any pose; 70 poses in slow motion on `3a84cd5a` gave 101 of 142 at one pose and 0.88 or more at the others. The shadow is whole there: the 40 failing samples lay in one pixel row on the arm's silhouette, a quarter of it sky. The test now needs the centre and all four corners of a pixel on the face.

- After the fix: 36 poses in cel and lit mode (the clip repeats after about 23), 13,096 of 13,096 samples in shadow, none wrongly dark.
- `basic-3d-mannequin-shadows` in all eight combinations of mode and quality, 1 run: contacts 108 of 108 at Low, 111 of 111 at Medium, 86 of 86 at High, 112 of 112 at Ultra, the same in cel. Its edge measure is valid for lit mode only: a cel shadow keeps 36% of the light, which it counts as error. Ultra uses a 4096 shadow map where the spec expects 2048.

The two scratch specs are kept as text so that no tool picks them up. Copy, run, delete:

```bash
cp $H/mannequin-sweep.spec.ts.txt e2e/zz-sweep.spec.ts
cp $H/mannequin-variants.spec.ts.txt e2e/zz-variants.spec.ts
HAPTIC_TEST_PROFILE=shared pnpm test:e2e e2e/zz-sweep.spec.ts e2e/zz-variants.spec.ts --trace off   # about 11 and 4 minutes
rm e2e/zz-sweep.spec.ts e2e/zz-variants.spec.ts
```

The sweep prints a SWEEP line for each pose and saves pictures and samples to `HAPTIC_SWEEP_OUT`. Both honour `HAPTIC_RENDER_NATIVE_GPU=1` as the repository's specs do, which also needs `--config playwright.perf.config.ts --project perf-gpu` and the file's name in that config's `testMatch`.

## Other scripts

They need `TREE`, `ART`, `OUT` and `PORT` as `pass.sh` sets them, with `OUT` a copy of a folder that `make.mjs` has filled.

| Script | What it does |
| --- | --- |
| `travel.mjs 4 play` or `preview` | Leaves main with `ft_travel`, a new session each time, and prints the warnings and errors that follow; `PACK=1` also packages and runs the export. `[]` is right. On the code of `8f0bad21`: 4 runs in Play, 3 in Preview Build, 3 in an export, all clean |
| `lab/build.sh lab.ts <game.json> <files.json>`, then `FILES=<files.json> TICKS=200 node labrun.mjs` | Adds a lab Scene (component values held to their range, collision shapes, traces, Ragdoll, Materials with three Textures) and runs it in the three modes |
| `lab/build.sh fx.ts ...`, then `START=FXLAB TICKS=150 node labrun.mjs` | The same for particles |
| `scal.mjs`, `order.mjs`, `s56.mjs` | On the lab: Event On Scalability Changed, the order in which Textures arrive, unsaved values and Packaged Scalability |
| `imp.mjs` | Imports a Model while Play or a Preview Build prepares |

The lab scripts last ran on `cab7058e` and earlier. The lab sources import workspace code by path, so a later version can need small repairs. `lib.mjs` and the shell scripts were adapted for this folder; what was run again after that is listed under Limits.

## Ruled out and failed

- FT_HUD's "Badge proxy is not bound" was first put down to the departing layer ticking on. Wrong: its looping clip belongs to the Timeline and outlived the HUD. Both were fixed.
- Dark Foliage in the fifth batch: proven by building the batch with one commit's effect switched off; the picture then matched `main`.
- Forced arrival order of Textures in an export (3 orders, 3 s apart): no difference in the Materials.
- Comparing pictures at the same tick does not give the same animation pose: the modes start their clocks at different moments.
- Reading a project folder saved in the browser's storage right after a crash looked like lost files; the cause was Chromium, not the editor.

## Limits

- Chromium with software rendering on Linux only. No real iPad, Safari, gamepad or GPU, no compressed formats of real devices, no sound heard (counters only), no frame rates.
- The Preview Build was not run on the iPad profile.
- The starter uses none of the sixth batch's import features (instancing, sampler settings, specular-glossiness conversion), nor interrupted-move recovery or the accessibility changes, so this pass says nothing about them.
- The starter scenes were not run on `c08f28f4`. Cube textures, read-back, devices without sRGB formats and hard-edged Textures without mipmaps keep the plain upload there and were not tested.
- Run again from this folder on `dc5cba80`, software rendering, 1 run each: `build.sh`; `pass.sh` with FT_Lights and FT_Stress and `NOFUNC=1` (0.0% and 1.5 to 2.4% against the `05e450f4` recordings); `floor.sh` (the same numbers as `05e450f4` above); `where.mjs`, `patch-colour.mjs`, `size.mjs`, `fcmp.mjs`; `func.mjs export` up to and including the save after a reload; `lab/build.sh` for both lab sources; the first poses of the sweep.
- Not run again after they were adapted: the other modes of `func.mjs`, `joy.mjs`, `travel.mjs`, `labrun.mjs`, `scal.mjs`, `order.mjs`, `s56.mjs`, `imp.mjs`, `times.sh`.
