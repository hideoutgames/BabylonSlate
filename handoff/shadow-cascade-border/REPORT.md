# Report: the border between the sun's shadow cascades

Branch `agent/shadow-cascade-border-s9c6`, cut from `7a103c31`. Real work: `de1dda57`, a proof and its spec, which state what happens today. **No default and no shader changed.** The candidates are in the commit of this report alone, which is not to be merged. No pull request, no issue. Nothing here is merged.

All pictures are captures of the engine's own view, on software rendering. Written directly, without a sub-agent: finding the right measures took trying them out. Skills used: babylonjs, writing-tests.

## In short

**The reading is right.** The step lies between the first two cascades, 5.9 m from the camera at Medium and 6.8 m at Low. A second, harsher one lies at 17 m at Medium.

**The owner has to choose.** Watch [walk.gif](walk.gif) first: the camera walks from 10 m to 3.5 m, with today beside b20, f and g.

- **f is recommended:** sharp shadows start at 8.5 m instead of 5.9 m, and no border shows. Shadows right in front of the camera get a little softer.
- **g, if nearest shadows must stay as sharp as they are:** no border shows either, but sharp shadows start no sooner.
- **b20 is the cheap one:** the same shadows as today, and the change takes 78 cm of walking instead of 19.

![The scene](scene.png)

## What happens today

| | Medium, 5.9 m | Medium, 17.3 m | Low, 6.8 m |
| --- | --- | --- | --- |
| Shadow edge before the border | 2.2 cm, 2.8 pixels | 4.8 cm | 2.6 cm, 2.8 pixels |
| Shadow edge past it | 4.5 cm, 4.8 pixels | 26 cm | 6.1 cm, 5.6 pixels |
| Step in softness | **2.0 times** | **5.5 times** | **2.4 times** |
| Depth in which it changes | 19 cm | 57 cm | 24 cm |
| Mean jump of a thin shadow | 5% | 14% | 7% |
| Jump at its edges (95th percentile) | 24% | 54% | 31% |
| Contrast of thin shadows kept past it | 89% | 69% | 84% |

An edge's width is from a tenth to nine tenths lit, on a 1024 × 768 or 800 × 600 view. A jump is a share of the whole step from sunlit to shadowed. It is measured with the camera still, reading the same floor once from each cascade, so nothing else counts in it. In a desktop's shape (1280 × 720) the jumps are 6% and 17%.

**It is a step in both softness and detail.** The filter already takes fewer texels in a coarser cascade (5 × 5 in the first, 3 × 3 after it), which is why the first step is 2.0 and not the 2.9 of the texels. It has no smaller kernel to take at 17 m, where the third cascade is also half-size, so there the step is nearly the texels' own.

**Two corrections to the reading.** The strip is 19 cm deep, not 30: its share counts from 2 m on, where the split starts. And the documentation's "edges keep the same softness" does not hold at either border.

**Ruled out.** The scene has a sun alone, so no local light's map takes part, and it lies far inside the shadow distance. With small casters drawn in every cascade the first border does not change at all, and the second hardly (14.4% instead of 14.2%).

## The candidates, at Medium

| | First border | Edge before and past it | Strip | Mean jump, 95th percentile | Edge at 2.5 to 4 m |
| --- | --- | --- | --- | --- | --- |
| Today | 5.9 m | 2.2, 4.5 cm | 19 cm | 5.2%, 24% | 2.2 cm |
| a15, dither 15% | 5.9 m | as today | 58 cm | as today | as today |
| a30, dither 30% | 5.9 m | as today | 117 cm | as today | as today |
| b10, cross-fade 10% | 5.9 m | as today | 39 cm | as today | as today |
| b20, cross-fade 20% | 5.9 m | as today | 78 cm | as today | as today |
| c3, anchor 3 m | 8.0 m | 3.0, 5.4 cm | 25 cm | 5.4%, 25% | 3.0 cm |
| c4, anchor 4 m | 9.9 m | 3.6, 6.3 cm | 29 cm | 5.3%, 23% | 3.7 cm |
| d, matched softness | 5.9 m | 4.2, 4.5 cm | 19 cm | 2.5%, 13% | 2.2 cm |
| e, first cascade to 8.5 m | 8.5 m | 3.2, 4.4 cm | 32 cm | 3.4%, 17% | 3.2 cm |
| **f, recommended** | 8.5 m | 4.4, 4.9 cm | 65 cm | 2.5%, 13% | 3.2 cm |
| g, f with today's borders | 5.9 m | 4.2, 4.5 cm | 39 cm | 2.5%, 13% | 2.2 cm |

At the 17 m border the mean jump is 14% today and with a, b and e, 7.5% with d, and 5% with f and g.

**The first border, each at the same place:**

![Nine candidates at 5.9 m](compare-5.9m.png)

**The second border:**

![Six candidates at 17.3 m](compare-17.3m.png)

![Today, b20, f and g from 20 m to 15 m](walk-17m.png)

**What the nearest shadows lose, at 3 m:**

![Six candidates at 3 m](compare-3m.png)

### a. A wider dithered strip

The line goes, and a band of dots takes its place. Neither MSAA nor FXAA smooths it, as they work on the edges of objects and not inside a surface. In motion the dots stand still on the screen while the shadow moves under them.

![The dither with MSAA and FXAA](compare-antialiasing.png)

### b. A true cross-fade

Clean at any width. The step is as large as today, only slower. The second read costs only inside the strip.

### c. The border farther out

The same step, farther away, for softer shadows everywhere nearer than that. c4 loses the most at 3 m.

### d. Matched softness

From half of a cascade's distance on, the filter widens until its edge is as soft as the next cascade's. The step in softness all but goes. It softens the part from about 3 m to 5.9 m, which is sharp today. At 17 m it goes only part of the way (16 to 26 cm): 25 reads cannot be spread wider without steps in the edge.

### e. A longer first cascade and a shorter second

The first two cascades differ by 2.0 times in texels instead of 2.9, and nothing past 17 m changes. No cost.

### f and g. Combinations

- **f** is e, d and a cross-fade over 10%, and the third cascade at full size, so that the softness can meet at 17 m too.
- **g** is the same without e.

## Cost

Milliseconds of a 1024 × 768 frame on this machine's software rendering, with the floor over most of the view. The mean of two rounds, which differ by up to 12 ms. **They only show which candidates cost anything. A tablet has to be measured before one is built.**

| | Lit pass and the rest, 4 m | Lit pass and the rest, 6 m | Shadow pass, 6 m | Shadow draws, 6 m |
| --- | --- | --- | --- | --- |
| Today | 84 | 71 | 27 | 242 |
| a30 | 86 | 69 | 23 | 242 |
| b10 | 86 | 71 | 22 | 242 |
| b20 | 89 | 74 | 25 | 242 |
| c3 | 86 | 67 | 23 | 127 |
| c4 | 82 | 68 | 22 | 123 |
| d | **104** | **80** | 26 | 242 |
| e | 81 | 68 | 22 | 123 |
| f | **105** | **81** | 34 | 150 |
| g | **109** | **82** | 31 | 242 |

- **a, c and e** cost nothing that can be measured here. a15 was not timed.
- **The matched softness (d, f, g)** is the one real cost: 30 reads at a shadow's edge instead of 9 or 4, and 5 elsewhere instead of 5 or 4. That is 13% to 30% of the lit pass here. A smaller filter would lower it, at the price of a less even edge.
- **The cross-fade** compiles a second copy of the shadow filter. The shader's comments say that a copy adds over a second to a program's link on Direct3D. Built properly, it should go through the loop's one call.
- **Draws:** each caster is drawn in every cascade its shadow can show in. In this scene the casters stand near the border; a real scene differs less.
- **Memory:** the shadow map stays 4096 × 4096 for all. With the third cascade at full size the sun takes 13.6 of its 16.8 million texels instead of 10.5. Two spot lights still fit at 1024, but the six faces of a point light no longer do, so its shadow would drop in size. This is worked out, not measured: the proof used High's larger map for f and g.

## Low, and a desktop's shape

At Low, e and f end the first cascade at 9.9 m instead of 6.8. The mean jump goes from 7.2% to 4.9% with e, and to 2.9% with f; the edge near the camera from 2.6 to 3.8 cm.

![The border at Low](low-border.png)

![The walk at Low](low-walk.png)

![The walk in a desktop's shape](desktop-walk.png)

## Each candidate along the walk, and its own border enlarged

| | Walk | Border |
| --- | --- | --- |
| Today | [walk](walk-today.png) | [border](border-today.png) |
| a15 | [walk](walk-a15.png) | [border](border-a15.png) |
| a30 | [walk](walk-a30.png) | [border](border-a30.png) |
| b10 | [walk](walk-b10.png) | [border](border-b10.png) |
| b20 | [walk](walk-b20.png) | [border](border-b20.png) |
| c3 | [walk](walk-c3.png) | [border](border-c3.png) |
| c4 | [walk](walk-c4.png) | [border](border-c4.png) |
| d | [walk](walk-d.png) | [border](border-d.png) |
| e | [walk](walk-e.png) | [border](border-e.png) |
| f | [walk](walk-f.png) | [border](border-f.png) |
| g | [walk](walk-g.png) | [border](border-g.png) |

## Why f

It answers both halves of what the owner said: the sharp shadows come sooner, and their coming does not show. Its price is an edge of 3.2 cm instead of 2.2 right in front of the camera, and the lit pass. **On High, First Cascade Detail at Twice Map Size would give that sharpness back;** Medium's shadow map has no room for it.

If the lit pass turns out too dear on the tablet, e with b20 is the next best: no measurable cost, a jump of 3.4% instead of 5.2%, spread over more than a metre. It was not drawn together.

## Checks, on `de1dda57`

| Check | Result |
| --- | --- |
| Browser: `shadow-cascade-border` | 3 passed, about 7 s each, with a limit of 120 s |
| Unit tests: the cascade split and the three always run | 71 passed |
| Type checks of the editor's four programs, `pnpm lint:promises`, eslint on the changed files | Pass |
| Policy tests (27), public hygiene | Pass |

The candidates are in `shadow-cascade-candidates.ts` in this commit. They rewrite the shader's text and the map's split from the proof. `make-pictures.spec.ts.txt` made the frames, with `candidates.json`; f is `f3` there.
