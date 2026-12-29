import { expect, test } from "@playwright/test";
import type { runGpuPickProof } from "../apps/editor/src/testing/gpu-pick-proof";
import { SOFTWARE_GL_ARGS } from "./software-gl";

if (process.env.HAPTIC_RENDER_NATIVE_GPU !== "1" || process.env.CI)
  test.use({ launchOptions: { args: SOFTWARE_GL_ARGS } });

// `editor` renders like the editor viewport of a project with Large World Rendering on: a floating-origin engine with the gizmo's utility layer
// drawn after the scene each frame, which leaves Babylon's floating-origin context on the gizmo scene.
const VARIANTS = {
  bare: "1×1 GPU object-ID pick follows drawn geometry at any pixel",
  editor: "1×1 GPU object-ID pick follows drawn geometry at any pixel with Large World Rendering's floating origin and the gizmo layer",
} as const;

for (const variant of ["bare", "editor"] as const) test(VARIANTS[variant], async ({ page }) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/?test=1&gpuPickProof=1");
  await page.waitForFunction(() => "__gpuPickProof" in window);
  const report = await page.evaluate((variant) => (window as unknown as {
    __gpuPickProof: typeof runGpuPickProof;
  }).__gpuPickProof(variant), variant);
  expect(errors).toEqual([]);
  // The editor variant must really be floating-origin with a floating-origin gizmo scene, or it proves nothing the bare one does not.
  if (variant === "editor") expect(report.floatingOriginWithGizmoLayer).toBe(true);
  for (const projection of ["orthographic", "perspective"] as const) {
    const picks = report[projection];
    expect(picks.plain, projection).toEqual({ gpu: "Plain", cpu: "Plain" });
    // The CPU ray tests bind-pose positions; the GPU pass sees the drawn box.
    expect(picks.displacedDrawn, projection).toEqual({ gpu: "Displaced", cpu: null });
    expect(picks.displacedBindPose, projection).toEqual({ gpu: null, cpu: "Displaced" });
    expect(picks.background, projection).toEqual({ gpu: null, cpu: null });
    // Corner pixels: a wrong pick projection or read-back row hits another corner.
    expect(picks.topLeft, projection).toEqual({ gpu: "Top Left", cpu: "Top Left" });
    expect(picks.topRight, projection).toEqual({ gpu: "Top Right", cpu: "Top Right" });
    expect(picks.bottomLeft, projection).toEqual({ gpu: "Bottom Left", cpu: "Bottom Left" });
    expect(picks.bottomRightDisplaced, projection).toEqual({ gpu: "Displaced Corner", cpu: null });
    expect(picks.displacedCornerBindPose, projection).toEqual({ gpu: null, cpu: "Displaced Corner" });
    // Far draws after Near on the same edge pixel; depth keeps Near.
    expect(picks.leftEdgeOccluded, projection).toEqual({ gpu: "Near", cpu: "Near" });
    // A pickable mesh hidden through visibility is picked, as by the CPU ray, rather than hiding the box behind it.
    expect(picks.hiddenProxy, projection).toEqual({ gpu: "Hidden Proxy", cpu: "Hidden Proxy" });
    // A one-sided plane mirrored by a Lattice is picked where its outside shows, and not through its inside.
    expect(picks.mirroredFront, projection).toBe("Mirrored Front");
    expect(picks.mirroredBack, projection).toBeNull();
  }
  // Taps right after in-place changes still select the mesh in front.
  expect(report.inPlace.before).toEqual({ gpu: "Plain", cpu: "Plain" });
  expect(report.inPlace.afterMarkDirty).toEqual({ gpu: "Plain", cpu: "Plain" });
  expect(report.inPlace.afterVertexColors).toEqual({ gpu: "Plain", cpu: "Plain" });
  // The pick renders only the tapped pixel: no full-view (240×160) targets.
  expect(report.pickTargetSizes).toEqual(["1x1"]);
});
