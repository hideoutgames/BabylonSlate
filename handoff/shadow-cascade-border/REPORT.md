# Report: the sun's shadow cascades hand over without a visible step

Branch `agent/shadow-cascade-border-s9c6`, on `de1dda57`. **To take:** `de1dda57`, `d4ea8978` and `ff167ddb` (documentation). **To leave out:** the three commits whose message starts "Handoff only": the old report, the commit that takes it out again (no history was rewritten), and this one. No pull request, no issue. Nothing here is merged.

All pictures are captures of the engine's own view and every number is from software rendering; no graphics card or tablet was measured. Written directly, without a sub-agent: each step depended on what the last picture showed. Skills used: babylonjs, writing-tests.

## In short

**Candidate f is built, with one part decided by measurement: Medium's third cascade stays half-size.** Watch [walk.gif](walk.gif) first.

- **The first border no longer shows** at any level. At Medium it moves from 5.9 m to 8.5 m, and the jump there falls from 5.2% to 2.6%, over 65 cm instead of 19.
- **The 17 m border at Medium is softened, not removed:** 14.2% to 8.9%. With a full-size third cascade it would be about 5%.
- **The lit pass takes 10 to 18% longer.** The program count and link time are unchanged.
- **To know before merging:** the price near the camera also falls on High and Ultra (below), which the first report did not show.

![Medium, before and after](walk-first-border.png)

## 1. The split

The first cascade ends 1.445 times farther out than the log split puts it, at most half way (in the logarithm) to the second's end. No other end moves.

| Level | First cascade ends, before | After | Second ends (as before) | Shadow edge at the nearest, before | After |
| --- | --- | --- | --- | --- | --- |
| Low | 6.8 m | 9.9 m | 23.4 m | 2.6 cm | 3.8 cm |
| Medium | 5.9 m | 8.5 m | 17.3 m | 2.2 cm | 3.3 cm |
| High | 6.7 m | 9.7 m | 22.4 m | 2.9 cm | 4.2 cm |
| Ultra | 7.5 m | 10.9 m | 28.3 m | 1.7 cm | 2.4 cm |

- **The eye stays inside the first cascade's sphere:** a later end only adds room. A test holds it at each level.
- **Fallbacks are as before:** an orthographic camera, a narrow view, and a range too short keep the even split. They are decided on the unstretched end. A single cascade is not touched.

![High, before and after](walk-high.png)

![Low, before and after](walk-low.png)

![At 3 m, Medium: the price near the camera](near-3m.png)

## 2 and 3. Matched softness and the cross-fade

Mean jump of a thin shadow at each border, with the 95th percentile, as a share of the whole step from sunlit to shadowed:

| Level | First border, before | After | Second border, before | After |
| --- | --- | --- | --- | --- |
| Low | 7.2%, 31% | 3.2%, 14% | 8.2%, 33% | 7.8%, 31% |
| Medium | 5.2%, 24% | 2.6%, 13% | 14.2%, 54% | 8.9%, 32% |
| High | 6.1%, 26% | 2.5%, 12% | 9.0%, 35% | 7.0%, 26% |
| Ultra | 4.8%, 23% | 2.4%, 13% | 17.3%, 63% | 14.6%, 43% |

The strips are 65 to 89 cm deep at the first border (19 to 28 before) and 88 to 174 cm at the second (57 to 104). **Low's and Ultra's second borders gain little** beyond the longer strip.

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
| Automatic bias | From each cascade's own texels, so the first's grows by nearly half. Sculpted ground at 7 and 14 m showed no false shadow. |
| Screen-Space Shadows | Take the new ends. Their assumed thickness still steps there, as before: it follows the texels, not the widening. |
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
| Browser: Medium at 8.5 m, Medium at 17.3 m, Low at 9.9 m | about 9 to 11 s each, limit 120 s |
| Unit: each level's ends, a single cascade, a short range, the softening, the readout | milliseconds each |

The browser tests state bounds: a mean jump under 3.5%, 13% and 4% (measured there 2.6%, 11.3% and 3.1%), and an edge at most 1.25, 3 and 1.25 times as wide past the border (1.08, 2.7 and 1.20). They run at 800 × 600, where the 17 m figure is higher.

Changed because the split moved: the end in `cascade-shimmer.spec.ts` and one caster's place in `shadow-caster-reach.test.ts`.

**Checks run:** 773 unit tests in the changed files with the always-run files; the shadow, light, water, reflection, mirror, CEL and render target specs (29 passed, 1 skipped on this platform, on the final code); type checks of the renderer and the editor, eslint, tooling tests (283) and hygiene.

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

Compare with the same steps on `main`, standing 4 m from a shadow on open ground.
