# Report: the sun's shadow cascades hand over without a visible step

**Done:** the build and all seven points of its review; point 2 is measured and described, not built, as asked.
**In the middle of:** nothing.
**Left:** the tablet measurement, with a camera looking straight down in it, and a word on [the cost from above](#the-cost-from-above).

Branch `agent/shadow-cascade-border-s9c6`. **To take:** `de1dda57`, `d4ea8978`, `ff167ddb`, and the review's `88136289`, `51210570`, `b4cd64b4`, `2ec7cafb`, `2a1e97fc`, `fe47f0f6`, `f2ad1e2f`. **To leave out:** the four commits whose message starts "Handoff only". No pull request, no issue. Nothing here is merged.

**For the pull request's text:** the shadow pictures of the Feature Test's scenes change with the split, though no authored value changed.

All pictures are captures of the engine's own view and every number is from software rendering; no graphics card or tablet was measured. Written directly, without a sub-agent: each step depended on what the last picture showed. Skills used: babylonjs, writing-tests.

## In short

**Candidate f is built, with one part decided by measurement: Medium's third cascade stays half-size.** Watch [walk.gif](walk.gif) first.

- **The first border no longer shows** at any level. At Medium it moves from 5.9 m to 8.5 m, and the jump there falls from 5.2% to 2.6%, over 65 cm instead of 19.
- **The 17 m border at Medium is softened, not removed:** 14.2% to 8.9%. With a full-size third cascade it would be about 5%.
- **The lit pass takes 10 to 18% longer on the walk, and up to 80% longer straight down from 8 m.** The program count and link time are unchanged.
- **To know before merging:** the price near the camera also falls on High and Ultra (below), which the first report did not show.

![Medium, before and after](walk-first-border.png)

## The review's points

| Point | Outcome |
| --- | --- |
| 1. The first eight reads | Right: they were not a chessboard. Now they are, and a test pins the cells. `88136289` |
| 2. The cost from above | Right, and worse than thought: measured below. Nothing built |
| 3. The filter's reach | Both readers follow each cascade's own reach. `51210570` |
| 4. Low's fallback | Decided on the stretched end, so **Low keeps the even split**. `b4cd64b4` |
| 5. The spec and the page | High's and Ultra's first border added; the page says Medium's second can still be seen. `fe47f0f6`, `f2ad1e2f` |
| 6. The readout with Contact Hardening | Prints its reads: at most 32, 48 or 96. `2ec7cafb` |
| 7. Comments | Corrected. `2a1e97fc` |

**1.** Nine thin poles at many angles, the camera walking through both bands. Pixels off by 2 or more of 255 from the answer of all sixteen reads:

| Camera at | 8.0 m | 8.3 m | 15.5 m | 16.2 m | 16.9 m | 17.25 m |
| --- | --- | --- | --- | --- | --- | --- |
| First build | 23 | 47 | 9 | 21 | 17 | 12 |
| Chessboard | 0 | 1 | 0 | 3 | 7 | 6 |

The largest error fell from 7 to 3. The reads are also laid out without a lookup per read, which costs less for the same picture.

![The poles](poles.png)

![Where the picture differs from all sixteen reads](tap-pattern.png)

**3.** Bare sculpted ground in both bands, at Medium and High. On rolling ground there was no false shadow even before. On steep ridges a few creases were darker, by at most 11 of 255, and following the reach removes most: at Medium 11 m ahead, pixels more than 3 darker fell from 49 to 12, and 21 m ahead from 90 to 25. The price: the ground's own faint shadows get a little lighter there.

![Steep ridges at 16.5 m](sculpted-ground.png)

**4.** Low's first cascade now ends at 8.7 m, not at the 9.9 m chosen with candidate f, and its second at 22.0 m instead of 23.4. Both are finer for it: 109 texels a metre near the camera instead of 99.

### The cost from above

The bands follow the distance along the view, so a camera high above the ground can have the whole picture in one, and a top-down game stays there. Lit pass at Medium, milliseconds on software rendering:

| Camera | Before | As it is now | With the option |
| --- | --- | --- | --- |
| Straight down from 5 m | 85 | 91 | 97 |
| Straight down from 7.5 m | 80 | 118 (+48%) | 95 (+19%) |
| Straight down from 8.2 m | 78 | 142 (+82%) | 95 (+22%) |
| Straight down from 16.8 m | 85 | 139 (+64%) | 143 (+68%) |
| 45 degrees, 8 m from its ground point | 79 | 96 (+22%) | 93 (+18%) |

One run each, so differences under some 8% say nothing. The first build took 173 ms at 8.2 m, against 86 before in that run.

What lowers it:

- **a. The option in the table (recommended).** Two changes in the shader. Boxes of up to 7 texels, which is all of the first cascade's, take nine reads, five of them deciding, as the filter without widening does. And where a pixel is wholly lit or shadowed, the strip's second read is left out if the two cascades' edges match. The poles differ in at most 3 pixels at the first border more than now, by up to 7 of 255. It leaves the second border's cost as it is. Ready as [cheaper-filter-option.patch.txt](cheaper-filter-option.patch.txt); not in the branch, and its tests would have to be written.
- **b. Both everywhere, the second border too.** 98 ms at 16.8 m against 92 before in that run. But at the 17 m border up to 250 pixels of the poles then differ, by up to 11, since the edges do not match there.
- **c. Five reads decide for every box.** As cheap at 8.2 m, but the specks of the first build come back.
- **d. Leave it.** The walk costs what section 8 says; a top-down game at these heights pays up to 80% more for its lit pass.

## 1. The split

The first cascade ends 1.445 times farther out than the log split puts it, at most half way (in the logarithm) to the second's end. No other end moves, but Low's, which keeps the even split (point 4 above).

| Level | First cascade ends, before | After | Second ends (as before) | Shadow edge at the nearest, before | After |
| --- | --- | --- | --- | --- | --- |
| Low | 6.8 m | 8.7 m | 22.0 m (23.4 before) | 2.6 cm | 3.4 cm |
| Medium | 5.9 m | 8.5 m | 17.3 m | 2.2 cm | 3.3 cm |
| High | 6.7 m | 9.7 m | 22.4 m | 2.9 cm | 4.2 cm |
| Ultra | 7.5 m | 10.9 m | 28.3 m | 1.7 cm | 2.4 cm |

- **The eye stays inside the first cascade's sphere:** a later end only adds room. A test holds it at each level.
- **Fallbacks are as before:** an orthographic camera, a narrow view, and a range too short keep the even split. They are decided on the stretched end. A single cascade is not touched.

![High, before and after](walk-high.png)

![Low, before and after](walk-low.png)

![At 3 m, Medium: the price near the camera](near-3m.png)

## 2 and 3. Matched softness and the cross-fade

Mean jump of a thin shadow at each border, with the 95th percentile, as a share of the whole step from sunlit to shadowed:

| Level | First border, before | After | Second border, before | After |
| --- | --- | --- | --- | --- |
| Low | 7.2%, 31% | 3.7%, 17% | 8.2%, 33% | not measured since point 4 |
| Medium | 5.2%, 24% | 2.6%, 13% | 14.2%, 54% | 8.9%, 32% |
| High | 6.1%, 26% | 2.5%, 12% | 9.0%, 35% | 7.0%, 26% |
| Ultra | 4.8%, 23% | 2.4%, 13% | 17.3%, 63% | 14.6%, 43% |

The strips are 65 to 89 cm deep at the first border (19 to 28 before) and 88 to 174 cm at the second (57 to 104). **Ultra's second border gains little** beyond the longer strip.

**The filter.** Instead of 25 taps it takes sixteen, weighted so that together they form an exact box of any width up to 7 texels, stretched to at most 10.5. Eight taps come first and decide whether the rest are read, so a pixel off a shadow's edge costs 8 reads and one at an edge 16 (30 in the first report's version).

**What was tried to make it cheaper**, lit pass at 6 m and 4 m, two runs each:

| Variant | Lit pass, 6 m | 4 m | Verdict |
| --- | --- | --- | --- |
| No widening | 73, 75 ms | 94, 95 ms | the border shows |
| Widening from 50% of the cascade | 92, 99 | 111, 115 | hides it |
| From 70% | 84, 87 | 101, 103 | hides it |
| From 80% | 79, 83 | 96, 98 | hides it |
| **From 85%, built** | 76, 79 | 94, 99 | hides it, same jump |
| From 90% | 78, 79 | 93, 100 | no cheaper, the jump grows to 3.0% |
| Four taps decide instead of eight (from 70%) | 86, 88 | 95, 106 | no clear gain, dark specks in thin shadows |
| Stretched to 14 texels (from 70%) | 86, 87 | 102, 104 | 7.4% at 17 m instead of 8.8%, but grain in thin shadows |

A rotated pattern was not built: it turns the edge into noise, and the engine has no temporal filter to remove it.

![When the widening starts, at 17 m](widening-start.png)

![Eight or four taps to decide](early-exit.png)

**The cross-fade** covers the last 10% of a cascade's length, through the light loop's one shadow call: the loop has a second turn for the sun, as CEL's had. It replaces the dither.

## 4. The third cascade at Medium

**Kept half-size.** At 17 m the mean jump on three view sizes is:

| | 800 × 600 | 1024 × 768 | 1600 × 1200 |
| --- | --- | --- | --- |
| Before | 15.8% | 14.2% | 15.3% |
| Half-size | 11.4% | 8.7% | 9.0% |
| Full-size | 7.1% | 5.2% | 5.1% |

(Widening from 70%; from 85% the half-size figure is 0.2 points higher.)

By eye the walk is nearly as good: before, the shadow breaks into dashes at 17 m, and with either variant it does not. By the numbers full-size is better, so this is a judgement. What decided it is what full-size costs, measured on the maps as admitted:

| Shadowed lights at Medium | Third half-size | Third full-size |
| --- | --- | --- |
| Sun and one point light | sun 2048, point 1024 | **sun 1024**, point 1024 |
| Sun and two point lights | sun 1024, points 1024 | the same |
| Sun and two spot lights | sun 2048, spots 1024 | the same |

So it is not the point light's map that would shrink, as the first report supposed. The whole sun would halve as soon as one point light casts a shadow, and every shadow near the camera with it. To choose full-size anyway, set `SHADOW_HALF_TILE_CASCADES.medium` to 1 in `packages/core/src/shadows.ts` and the table in `shadows.md`. As kept, the levels' table did not change; the page has a new table of where each cascade ends.

![The 17 m border three ways](third-cascade.png)

![Medium's second border, before and after](walk-second-border.png)

## 5. What reads the cascades

| Reader | At the border now |
| --- | --- |
| Casters' reach test | Follows the longer strip by itself; its margin now covers the widened filter. |
| Smallest far caster | Judged by each cascade's own texels. The first cascade has no such rule and now reaches farther. |
| Automatic bias | From each cascade's own texels, so the first's grows by nearly half. Sculpted ground is set in by as much as the cascade's filter reaches. |
| Screen-Space Shadows | Take the new ends. Their assumed thickness still steps there, as before, by the filter's reach in each. |
| High and Full captures, Reflection Shadows | Own maps with the same split, softening and mix. A capture with one cascade has no border. |
| Fast captures and probes | Read the main camera's map, so they get the same. |
| Water, Low filter quality | Only mix the two cascades: no softening. |
| CEL | Mixed before the hard edge is drawn, as before, over the longer strip. |
| Contact Hardening | Only mixes; the penumbra keeps its own size. |
| Volumetric fog | Mixed before; the strip is longer. |

The rows on Screen-Space Shadows, captures, water, CEL, Contact Hardening and fog are read from the code. Their specs pass, but no picture was taken of the border in them.

## 6. Tests

| Test | Local time |
| --- | --- |
| Browser: the first border at each level, and Medium's second | about 7 to 9 s each, limit 120 s |
| Unit: each level's ends, a single cascade, a short range, the softening, the readout | milliseconds each |

The browser tests state bounds:

| Border | Mean jump, bound (measured) | Edge past it, times as wide, bound (measured) |
| --- | --- | --- |
| Medium, first | 3.5% (2.5%) | 1.3 (1.14) |
| Medium, second | 13% (11.3%) | 3 (2.7) |
| Low, first | 4% (3.5%) | 1.5 (1.40) |
| High, first | 3.5% (2.8%) | 1.3 (1.14) |
| Ultra, first | 3.5% (2.4%) | 1.3 (1.27) |

 They run at 800 × 600, where the 17 m figure is higher.

Changed because the split moved: the end in `cascade-shimmer.spec.ts` and one caster's place in `shadow-caster-reach.test.ts`.

**Checks run on the final code:** 775 unit tests in the changed files with the always-run files; the border spec (5 passed) and the shadow, light, water reflection, mirror, CEL and render target specs (18 passed, 1 skipped on this platform); type checks of the renderer and the editor, eslint, tooling tests (283) and hygiene.

## 7. Pages

`shadows.md` (the split, a table of ends, the softness sentence), `console.md` and the render reference. No shadow value of the Feature Test's scenes changed, so it stays as it is.

## 8. Cost

Medium, 1024 × 768 with MSAA, median of three runs, on software rendering:

| | Before | After |
| --- | --- | --- |
| Lit pass, camera at 6 m | 69.5 ms | 76.7 ms |
| Lit pass, 4 m | 80.9 ms | 95.6 ms |
| Sun's shadow passes, 6 m | 22 ms | 23 ms |
| Sun's shadow passes, 4 m | 24 ms | 20 ms |
| Shadow draws, 6 m and 4 m | 242, 123 | 153, 123 |
| Programs, and their link time | 6, 38 ms | 6, 36 ms |
| Shadow map memory | | the same |

The draws at 6 m fall because the thin casters now stand in fewer cascades there. Direct3D's link time was not measured; the shader still calls the filter once.

**On the tablet.** The branch installs as it stands. In the console:

- `lightsdebug on` lists for the sun each cascade's end, texels per metre and reads per pixel, and from which distance it widens. Medium shows about `8.5 m @ 116/m, 9 taps (16 from 7.2 m)`; the texels depend on the view's shape. This readout is new.
- `worlddebug shadowtaps off` draws without any shadow read: the difference in frame time is the filter's whole cost.
- `shadowdebug sunpasses off` keeps the maps as they are, for the shadow pass's cost.
- `quality shadows low` or `medium` changes the level.

Compare with the same steps on `main`, standing 4 m from a shadow on open ground, and again looking straight down from 7.5 and 8.2 m.
