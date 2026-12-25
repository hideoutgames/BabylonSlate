import { expect, test } from "@playwright/test";
import type { runSharedOutlineProof, SharedOutlineProofProgress } from "../apps/editor/src/testing/shared-outline-proof";
import { SOFTWARE_GL_ARGS } from "./software-gl";
import { renderingEvidence } from "./rendering-evidence";

if (process.env.HAPTIC_RENDER_NATIVE_GPU !== "1" || process.env.CI)
  test.use({ launchOptions: { args: SOFTWARE_GL_ARGS } });

test("shared production outlines preserve consumers, occlusion and bounded work", async ({ page }, testInfo) => {
  test.setTimeout(120_000);
  const evidence = renderingEvidence("apps/editor/src/testing/shared-outline-proof.ts");
  await testInfo.attach("shared-outline-run", {
    body: JSON.stringify({ evidence }), contentType: "application/json",
  });
  const errors: string[] = [];
  const diagnostics: Array<{ kind: string; text: string; location?: { url: string; lineNumber: number; columnNumber: number } }> = [];
  const pendingDiagnostics: Promise<void>[] = [];
  const progress: Omit<SharedOutlineProofProgress, "image">[] = [];
  const recordDiagnostic = (entry: typeof diagnostics[number]) => {
    diagnostics.push(entry);
    pendingDiagnostics.push(testInfo.attach(`browser-diagnostic-${diagnostics.length}`, {
      body: JSON.stringify(entry), contentType: "application/json",
    }));
  };
  page.on("pageerror", (error) => {
    errors.push(error.message);
    recordDiagnostic({ kind: "page-error", text: error.message });
  });
  page.on("console", (message) => {
    if (message.type() === "error" || message.type() === "warning")
      recordDiagnostic({ kind: `console-${message.type()}`, text: message.text(), location: message.location() });
  });
  await page.exposeFunction("__hapticSharedOutlineProgress", async (entry: SharedOutlineProofProgress) => {
    const { image, ...record } = entry;
    progress.push(record);
    if (image)
      await testInfo.attach(entry.stage, { body: Buffer.from(image.split(",")[1]!, "base64"), contentType: "image/png" });
    await testInfo.attach(`progress-${progress.length}-${entry.stage}`, {
      body: JSON.stringify(record), contentType: "application/json",
    });
  });
  await page.goto("/?test=1&sharedOutlineProof=1");
  await page.waitForFunction(() => "__hapticSharedOutlineProof" in window);
  const report = await page.evaluate(() => {
    const host = window as unknown as {
      __hapticSharedOutlineProof: typeof runSharedOutlineProof;
      __hapticSharedOutlineProgress: (entry: SharedOutlineProofProgress) => Promise<void>;
    };
    return host.__hapticSharedOutlineProof((entry) => host.__hapticSharedOutlineProgress(entry));
  }).finally(async () => {
    await Promise.all(pendingDiagnostics);
    await testInfo.attach("shared-outline-progress", {
      body: JSON.stringify({ evidence, progress, diagnostics }),
      contentType: "application/json",
    });
  });
  await testInfo.attach("shared-outline-qualification", {
    body: JSON.stringify({ ...report, evidence,
      snapshots: report.snapshots.map((snapshot) => ({ ...snapshot, image: undefined })), errors, diagnostics }),
    contentType: "application/json",
  });
  expect(errors).toEqual([]);
  expect(diagnostics.filter((entry) => entry.kind === "console-error" ||
    /validation error|WebGL.*INVALID_|shader.*(?:error|failed)/i.test(entry.text))).toEqual([]);
  const at = (name: string) => {
    const snapshot = report.snapshots.find((entry) => entry.name === name);
    expect(snapshot, name).toBeDefined();
    return snapshot!;
  };
  const original = at("three-disjoint-instances");
  expect(original.lanes[0]!.red).toBeGreaterThan(0);
  expect(original.lanes[1]!.blue).toBeGreaterThan(0);
  expect(original.lanes[2]!.green).toBeGreaterThan(0);
  // An upright silhouette's stroke is whole pixels but for its four rounded corners. A slanting one's follows the edge
  // between them: its steps are covered in part, and it is as wide as the upright one.
  const slanting = at("slanting-silhouette");
  expect(original.partlyRed).toEqual([4, 0, 0]);
  expect(slanting.partlyRed[0]).toBeGreaterThan(40);
  expect(Math.abs(slanting.redCoverage[0]! / original.redCoverage[0]! - 1)).toBeLessThan(0.1);
  expect(at("upright-again").lanes).toEqual(original.lanes);
  expect(at("blocks-restored").lanes).toEqual(original.lanes);
  const fadeNear = at("fade-near"), fadeMiddle = at("fade-middle"), fadeSubpixel = at("fade-subpixel"), fadeFar = at("fade-far");
  expect(fadeNear.lanes).toEqual(original.lanes);
  expect(fadeMiddle.redCoverage[0]).toBeLessThan(fadeNear.redCoverage[0]!);
  expect(fadeSubpixel.redCoverage[0]).toBeGreaterThan(0);
  expect(fadeSubpixel.redCoverage[0]).toBeLessThan(fadeMiddle.redCoverage[0]!);
  expect(fadeFar.redCoverage).toEqual([0, 0, 0]);
  expect(at("fade-return").lanes).toEqual(original.lanes);
  expect(at("fade-disabled-far").lanes).toEqual(original.lanes);
  for (const snapshot of [fadeMiddle, fadeSubpixel, fadeFar, at("fade-return")]) {
    expect(snapshot.lanes[1]).toEqual(fadeNear.lanes[1]);
    expect(snapshot.lanes[2]).toEqual(fadeNear.lanes[2]);
    expect(snapshot.view).toEqual(fadeNear.view);
    expect(snapshot.renderers).toEqual(fadeNear.renderers);
    expect(snapshot.textures).toEqual(fadeNear.textures);
  }
  const quarter = at("fade-quarter-pixel-shrinking").redCoverage[0]!;
  expect(quarter).toBeGreaterThan(0);
  expect(quarter).toBeLessThan(at("fade-quarter-pixel-near").redCoverage[0]!);
  expect(at("fade-perspective-near").redCoverage.reduce((a, b) => a + b, 0)).toBeGreaterThan(0);
  expect(at("fade-perspective-far").redCoverage).toEqual([0, 0, 0]);
  expect(at("fade-reverse-depth-near").redCoverage.reduce((a, b) => a + b, 0)).toBeGreaterThan(0);
  expect(at("fade-reverse-depth-far").redCoverage).toEqual([0, 0, 0]);
  expect(at("fade-thin-near-and-far").redCoverage[0]).toBeGreaterThan(0);
  expect(at("fade-thin-near-and-far").redCoverage[2]).toBe(0);
  for (const name of ["identical-requests", "all-visibility-groups", "live-component-style-restored", "consumer-order-reversed", "sibling-view-selection-isolated", "sibling-view-disposed", "no-assigned-material-removed"])
    expect(at(name).lanes, name).toEqual(original.lanes);
  const defaultMaterial = at("no-assigned-material-selected");
  expect(defaultMaterial.lanes[1]!.green).toBeGreaterThan(0);
  expect(defaultMaterial.lanes[0]).toEqual(original.lanes[0]);
  expect(defaultMaterial.lanes[2]).toEqual(original.lanes[2]);
  for (const [key, lane, color] of [["global", 0, "red"], ["component", 1, "blue"], ["selection", 2, "green"]] as const) {
    for (const action of ["remove", "dispose"]) {
      const snapshot = at(`${action}-${key}`);
      expect(snapshot.lanes[lane]![color], `${action} ${key}`).toBe(0);
      for (const survivor of [0, 1, 2].filter((index) => index !== lane))
        expect(snapshot.lanes[survivor], `${action} ${key}: survivor ${survivor}`).toEqual(original.lanes[survivor]);
    }
    expect(at(`restore-${key}`).lanes).toEqual(original.lanes);
  }
  const unchanged = at("identical-requests");
  expect(unchanged.renderers).toEqual(original.renderers);
  expect(original.renderers.length).toBeGreaterThan(0);
  expect(unchanged.textures).toEqual(original.textures);
  expect(unchanged.owner).toEqual(original.owner);
  expect(unchanged.view).toEqual(original.view);
  const edited = at("live-component-color-and-width");
  expect(edited.lanes[1]!.blue).toBe(0);
  expect(edited.lanes[1]!.red).toBeGreaterThan(original.lanes[1]!.blue);
  expect(edited.lanes[0]).toEqual(original.lanes[0]);
  expect(edited.lanes[2]).toEqual(original.lanes[2]);
  expect(edited.renderers).toEqual(original.renderers);
  expect(edited.textures).toEqual(original.textures);
  expect(edited.owner).toEqual(original.owner);
  const beforeResize = at("all-visibility-groups");
  for (let cycle = 0; cycle < 3; cycle++) {
    expect(at(`resize-${cycle}-larger`).drawingBuffer).toEqual({ width: 320, height: 160 });
    const restored = at(`resize-${cycle}-restored`);
    expect(restored.drawingBuffer).toEqual({ width: 240, height: 120 });
    expect(restored.lanes).toEqual(beforeResize.lanes);
    expect(restored.reservations).toEqual(beforeResize.reservations);
    expect(restored.owner.instanceBufferBytes).toBe(beforeResize.owner.instanceBufferBytes);
  }
  expect(at("membership-order-reversed").lanes).toEqual(at("overlap-with-global").lanes);
  expect(at("same-instance-selection-wins").lanes[1]!.green).toBeGreaterThan(0);
  expect(at("same-instance-selection-wins").lanes[1]!.blue).toBe(0);
  expect(at("same-instance-component-survives").lanes[1]!.blue).toBeGreaterThan(0);
  expect(at("same-instance-component-survives").lanes[1]!.green).toBe(0);
  expect(at("same-instance-global-revealed").lanes[1]!.red).toBeGreaterThan(0);
  expect(at("same-instance-global-revealed").lanes[1]!.blue).toBe(0);

  const strict = at("strict-full-and-partial-occlusion");
  expect(strict.lanes[0]!.red).toBe(0);
  expect(strict.lanes[2]!.red).toBe(0);
  expect(strict.lanes[1]!.red).toBeGreaterThan(0);
  expect(strict.coveredPartialRed).toBe(0);
  expect(strict.coveredBoundaryRed).toBe(0);
  const through = at("through-component-keeps-global-strict");
  expect(through.lanes[2]!.blue).toBeGreaterThan(0);
  expect(through.lanes[0]!.red).toBe(0);
  expect(through.lanes[1]).toEqual(strict.lanes[1]);
  expect(through.coveredPartialRed).toBe(0);
  expect(at("through-component-removed").lanes).toEqual(strict.lanes);
  expect(at("occluders-removed").lanes).toEqual(at("same-instance-global-revealed").lanes);
  const close = at("close-partial-occluder");
  expect(close.lanes[1]!.red).toBeGreaterThan(0);
  expect(close.coveredBoundaryRed).toBe(0);
  expect(close.coveredPartialRed).toBe(0);
  expect(at("close-partial-occluder-removed").lanes).toEqual(at("occluders-removed").lanes);
  // An outline closes along the floor its shape stands on: the floor takes nothing from it.
  const covered = (name: string) => at(name).redCoverage.reduce((sum, lane) => sum + lane, 0);
  expect(covered("standing-on-nothing")).toBeGreaterThan(300);
  expect(covered("standing-on-a-floor") / covered("standing-on-nothing")).toBeGreaterThan(0.97);
  expect(at("standing-removed").lanes).toEqual(at("occluders-removed").lanes);
  // A shape's own parts draw no line inside it, only its silhouette.
  expect(at("parts-of-one-shape").middleRed).toBe(0);
  expect(covered("parts-of-one-shape")).toBeGreaterThan(300);
  expect(at("parts-removed").lanes).toEqual(at("occluders-removed").lanes);
  expect(report.highIdentities).toEqual([2048, 2049, 65_535]);
  expect(at("high-identity-colors").lanes).toEqual(original.lanes);
  expect(at("high-identity-component-removed").lanes[0]).toEqual(original.lanes[0]);
  expect(at("high-identity-component-removed").lanes[1]!.red).toBeGreaterThan(0);
  expect(at("high-identity-component-removed").lanes[1]!.blue).toBe(0);
  expect(at("high-identity-component-removed").lanes[2]).toEqual(original.lanes[2]);

  const baseline = at("disabled-baseline"), retired = at("all-disabled-retired"), steady = at("all-disabled-steady");
  expect(retired.lanes).toEqual(baseline.lanes);
  expect(retired.tasks).toEqual(baseline.tasks);
  expect(retired.draws).toBe(baseline.draws);
  expect(retired.reservations).toEqual(baseline.reservations);
  expect(retired.owner.instanceBufferBytes).toBe(0);
  expect(retired.owner.sourceCount).toBe(0);
  expect(retired.outline).toEqual({ drawingPassCount: 0, depthCopies: 0 });
  expect(steady.tasks).toEqual(retired.tasks);
  expect(steady.renderers).toEqual(retired.renderers);
  expect(steady.textures).toEqual(retired.textures);
  expect(steady.reservations).toEqual(retired.reservations);
  const styles = at("forty-eight-independent-styles"), fewerStyles = at("style-count-baseline");
  expect(styles.objectRenderers).toBe(fewerStyles.objectRenderers);
  expect(styles.outline).toEqual(fewerStyles.outline);
  // A mask for each of the three groups, one small pass that marks the blocks with a silhouette, and the composition.
  expect(at("all-visibility-groups").outline).toEqual({ drawingPassCount: 5, depthCopies: 0 });
  for (const snapshot of report.snapshots) {
    expect(snapshot.outline.drawingPassCount, snapshot.name).toBeLessThanOrEqual(5);
  }
  // Instanced actors keep their outlines over a lost and restored context.
  expect(at("before-context-loss").lanes).toEqual(original.lanes);
  expect(at("context-restored").lanes).toEqual(original.lanes);
  expect(report.unpresentedRetirement.preparedPath).toBe("frameGraph");
  expect(report.unpresentedRetirement.allocated.reservedBytes).toBeGreaterThan(report.unpresentedRetirement.before.reservedBytes);
  expect(report.unpresentedRetirement.after).toEqual(report.unpresentedRetirement.before);
  expect(report.unpresentedRetirement.retainedRenderers).toBe(0);
});

// The stroke searches for a silhouette only in the blocks of its masks that hold one or lie beside one
// (`SHARED_OUTLINE_TILES_SHADER`). That may leave out work, never a pixel: every state's image is the one a search at
// every pixel draws, also where a silhouette lies on a block's border or runs past the view's edge.
test("the marked blocks change no pixel of any outline", async ({ browser }, testInfo) => {
  test.setTimeout(240_000);
  const run = async (everyBlockMarked: boolean) => {
    const page = await browser.newPage();
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto("/?test=1&sharedOutlineProof=1");
    await page.waitForFunction(() => "__hapticSharedOutlineProof" in window);
    const report = await page.evaluate((marked) => (window as unknown as { __hapticSharedOutlineProof: typeof runSharedOutlineProof })
      .__hapticSharedOutlineProof(undefined, { everyBlockMarked: marked }), everyBlockMarked);
    await page.close();
    expect(errors).toEqual([]);
    return report.snapshots;
  };
  const everywhere = await run(true), marked = await run(false);
  expect(marked.map((snapshot) => snapshot.name)).toEqual(everywhere.map((snapshot) => snapshot.name));
  const differing = marked.filter((snapshot, index) => snapshot.image !== everywhere[index]!.image).map((snapshot) => snapshot.name);
  for (const name of differing) for (const [kind, snapshots] of [["everywhere", everywhere], ["marked", marked]] as const)
    await testInfo.attach(`${name}-${kind}`, { body: Buffer.from(snapshots.find((snapshot) => snapshot.name === name)!.image.split(",")[1]!, "base64"), contentType: "image/png" });
  expect(differing).toEqual([]);
  // The states drawn are the ones meant: a stroke shows at the block borders and at the view's edge.
  for (const name of ["block-border-0-width-2", "block-border-0-width-6", "view-corner-width-6", "view-edge-width-6"])
    expect(marked.find((snapshot) => snapshot.name === name)!.lanes.reduce((sum, lane) => sum + lane.blue, 0), name).toBeGreaterThan(50);
});

// A game's world view starts its strict mask from the scene's depth and draws only the outlined meshes and the
// occluders that depth lacks. What it shows must be what the mask's own occluder draws showed, under the same
// anti-aliasing: FXAA reads a settings chain's depth, MSAA the view's own pair's, resolved by sample.
for (const antiAliasing of ["fxaa", "msaa4"] as const) {
  test(`a strict outline mask seeded from the scene's depth shows what its own occluders showed: ${antiAliasing}`, async ({ browser }, testInfo) => {
    test.setTimeout(240_000);
    const run = async (overSceneDepth: boolean) => {
      const page = await browser.newPage();
      const errors: string[] = [];
      page.on("pageerror", (error) => errors.push(error.message));
      page.on("console", (message) => {
        if (message.type() === "error" && /validation error|WebGL.*INVALID_|shader.*(?:error|failed)/i.test(message.text()))
          errors.push(message.text());
      });
      await page.goto("/?test=1&sharedOutlineProof=1");
      await page.waitForFunction(() => "__hapticSharedOutlineProof" in window);
      const report = await page.evaluate(([antiAliasing, overSceneDepth]) => {
        const host = window as unknown as { __hapticSharedOutlineProof: typeof runSharedOutlineProof };
        return host.__hapticSharedOutlineProof(undefined, { antiAliasing, overSceneDepth });
      }, [antiAliasing, overSceneDepth] as const);
      await page.close();
      expect(errors).toEqual([]);
      return report;
    };
    const own = await run(false), seeded = await run(true);
    expect(seeded.snapshots.map((snapshot) => snapshot.name)).toEqual(own.snapshots.map((snapshot) => snapshot.name));
    // A single-sample scene depth is the mask's own pixels, so every stage's image is the same. A multisampled one
    // resolves to one sample's depth per pixel, and the mask takes the farthest of its neighbours': where outlined meshes
    // abut, a corner pixel's stroke may take the neighbour's colour, and a stroke may run one pixel over the edge of an
    // occluder without an outline, a handful of pixels in a stage. Nothing else an occluder hides may show.
    const exact = antiAliasing === "fxaa";
    const differing: string[] = [];
    for (const [index, before] of own.snapshots.entries()) {
      const after = seeded.snapshots[index]!;
      if (after.image !== before.image) {
        differing.push(before.name);
        await testInfo.attach(`${before.name}-own`, { body: Buffer.from(before.image.split(",")[1]!, "base64"), contentType: "image/png" });
        await testInfo.attach(`${before.name}-seeded`, { body: Buffer.from(after.image.split(",")[1]!, "base64"), contentType: "image/png" });
      }
      for (const [lane, counts] of before.lanes.entries())
        for (const color of ["red", "green", "blue"] as const)
          expect(Math.abs(after.lanes[lane]![color] - counts[color]), `${before.name}: lane ${lane} ${color}`).toBeLessThanOrEqual(exact ? 0 : 8);
      expect(after.coveredPartialRed, before.name).toBe(before.coveredPartialRed);
      expect(after.coveredBoundaryRed, before.name).toBe(before.coveredBoundaryRed);
    }
    expect(differing.length, differing.join(", ")).toBeLessThanOrEqual(exact ? 0 : 6);
    const at = (report: typeof own, name: string) => report.snapshots.find((snapshot) => snapshot.name === name)!;
    // A multisampled depth holds one sample's surface per pixel, not the one at its centre, beside every step in depth. A
    // shape's own parts must not hide each other's pixels from the mask for it, which dotted their seams (133 pixels
    // here): at most a few where the gap between two parts is a pixel wide.
    expect(at(seeded, "parts-of-one-shape").middleRed).toBeLessThanOrEqual(exact ? 0 : 8);
    // The seeded runs did take the scene's depth: the strict mask's pass draws one depth copy, which stands in for
    // the occluders' draws (two boxes here, so no fewer draws; a scene's worth in a game).
    for (const name of ["strict-full-and-partial-occlusion", "close-partial-occluder"]) {
      expect(at(own, name).outline.depthCopies, name).toBe(0);
      expect(at(seeded, name).outline, name).toEqual({ ...at(own, name).outline, depthCopies: 1 });
      expect(at(seeded, name).draws, name).toBeLessThanOrEqual(at(own, name).draws);
    }
  });
}

