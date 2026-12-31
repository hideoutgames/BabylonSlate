import { Material } from "@babylonjs/core/Materials/material";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { installAssetBytes } from "@haptic/assets";
import { installTextureBytes } from "./mesh-assets";
import { afterEach, expect, it, vi } from "vitest";
import { identityTransform, parseText2DProperties, setCustomEasingCurves } from "@haptic/core";
import { createTestEngine } from "./test-support/test-engine";
import { unlitBinding } from "./unlit-material-blocks";
import { isUnlitMaterial } from "./unlit-material";
import { createText2DMesh, updateText2DAppear, updateText2DLetterPoses } from "./text2d-mesh";
import { applyAssignMaterial, applyAssignMesh, applyComponentTransformsCommand, applyOverlayVisualStyleCommand, applyText2DAppearCommand, applyText2DEffectsPausedCommand, createSnapshotSceneBinding, createPlayMesh, playComponentMeshName, retirePlaySlot, type AssignMeshPart } from "./snapshot-apply";
import { applyOverlayVisualStyle, overlayVisualStyle } from "./overlay-visual-style";
import { openRenderChangeReader, RenderChange } from "./render-change-journal";
import type { GlyphMetricsProvider } from "./text2d-layout";
import { ResourceCache } from "./resource-cache";
import { encodeParentedAnimatedTriangleGlb } from "./glb-test-fixtures";
import * as modelContainer from "./model-container";

const handles: ReturnType<typeof createTestEngine>[] = [];
afterEach(() => { vi.restoreAllMocks(); for (const handle of handles.splice(0)) { handle.scene.dispose(); handle.engine.dispose(); } });
function host() { const handle = createTestEngine(); handles.push(handle); return handle; }
const metrics: GlyphMetricsProvider = {
  measureGlyph: (_ch, style) => ({ width: style.size / 200, height: style.size / 100, advance: style.size / 200, bearingX: 0, bearingY: 0, source: "bitmap" }),
  measureImage: (_guid, size) => ({ width: size / 100, height: size / 100 }),
};
/** The same glyphs measured in layer units, which are pixels, as a real text is: slides and letter poses are pixels too. */
const pixelMetrics: GlyphMetricsProvider = {
  measureGlyph: (_ch, style) => ({ width: style.size / 2, height: style.size, advance: style.size / 2, bearingX: 0, bearingY: 0, source: "bitmap" }),
  measureImage: (_guid, size) => ({ width: size, height: size }),
};

it("reveals formatted glyphs, images and underlines together while preserving stacked effects", () => {
  const { scene } = host();
  const resourceCache = new ResourceCache();
  scene.onDisposeObservable.addOnce(() => resourceCache.dispose());
  const root = createText2DMesh(scene, "rich", {
    text: "[u][color=red][b][wave=2][rotate=45]A[img=photo]B[/rotate][/wave][/b][/color][/u]",
    size: 32, appearModes: ["fade", "scale", "slide"], appearTransition: "linear",
    appearInterval: 0.1, appearDuration: 0.2, appearStart: "hidden",
  }, { resourceCache, textureBytes: installTextureBytes(new Map([["photo", new Uint8Array([1, 2, 3])]])) }, { rich: true, metrics: pixelMetrics });
  const children = root.getChildMeshes();
  const [a, image, b] = children.slice(0, 3);
  const underlines = children.filter((child) => child.name.includes(":underline:"));
  expect(children).toHaveLength(6);
  expect(children.every((child) => child.visibility === 0)).toBe(true);
  updateText2DAppear(root, 1);
  root.metadata.tickText2DEffects(0.7);
  const rest = children.map((child) => ({ y: child.position.y, rotation: child.rotation.z }));
  updateText2DAppear(root, 0.5); // 0.2s of a 0.4s timeline: A finished, image halfway, B waiting.
  expect(a!.visibility).toBe(1);
  expect(image!.visibility).toBeCloseTo(0.5);
  expect(unlitBinding(image!).texture).toBeTruthy();
  for (const child of children) {
    expect(child.material!.needAlphaBlendingForMesh(child)).toBe(true);
    // Fade must preserve low alpha instead of discarding it at the cutout threshold.
    const discards = isUnlitMaterial(child.material) ? unlitBinding(child).cutoff > 0 : child.material!.transparencyMode !== Material.MATERIAL_ALPHABLEND;
    expect(discards, child.name).toBe(false);
  }
  expect(b!.visibility).toBe(0);
  expect(image!.scaling.x).toBeCloseTo(0.5);
  // Slide: half of the 32 px image's height below rest.
  expect(image!.position.y).toBeCloseTo(rest[1]!.y - 16);
  expect(image!.rotation.z).toBeCloseTo(rest[1]!.rotation);
  expect(image!.rotation.z).not.toBe(0);
  expect(underlines.map((line) => line.visibility)).toEqual([1, 0.5, 0]);
  updateText2DAppear(root, 1);
  expect(children.every((child) => child.visibility === 1)).toBe(true);
  expect(image!.scaling.x).toBe(1);
  expect(image!.position.y).toBeCloseTo(rest[1]!.y);
});

it("poses scripted letters on top of the reveal and returns them to rest when the poses clear", () => {
  const { scene } = host();
  const root = createText2DMesh(scene, "scripted", {
    text: "A[fx=Tilt]B[/fx]", size: 32, appearModes: ["fade", "class:Rise"], appearTransition: "linear",
    appearInterval: 0, appearDuration: 1, appearStart: "hidden",
  }, undefined, { rich: true, metrics: pixelMetrics });
  const [a, b] = root.getChildMeshes();
  updateText2DAppear(root, 0.5);
  const rest = (mesh: typeof a) => ({ x: mesh!.position.x, y: mesh!.position.y, scaleX: mesh!.scaling.x, scaleY: mesh!.scaling.y, rotation: mesh!.rotation.z });
  const restA = rest(a), restB = rest(b);
  // B: 50 px right and 25 px down (layer units are pixels), twice as wide, half as tall, a quarter turn, half opacity.
  updateText2DLetterPoses(root, [0, 0, 1, 1, 0, 1, 1, 1, 1, 50, -25, 2, 0.5, 90, 0.5, 1, 1, 1]);
  expect(rest(a)).toEqual(restA);
  expect(a!.visibility).toBeCloseTo(0.5);
  expect(b!.position.x).toBeCloseTo(restB.x + 50);
  expect(b!.position.y).toBeCloseTo(restB.y - 25);
  expect(b!.scaling.x).toBeCloseTo(restB.scaleX * 2);
  expect(b!.scaling.y).toBeCloseTo(restB.scaleY * 0.5);
  expect(b!.rotation.z).toBeCloseTo(restB.rotation + Math.PI / 2);
  expect(b!.visibility).toBeCloseTo(0.25);
  // The reveal moves on under the same poses.
  updateText2DAppear(root, 1);
  expect(b!.visibility).toBeCloseTo(0.5);
  expect(b!.position.x).toBeCloseTo(restB.x + 50);
  for (const cleared of [[1, 2, 3], []]) {
    updateText2DLetterPoses(root, [0, 0, 1, 1, 0, 1, 1, 1, 1, 50, -25, 2, 0.5, 90, 0.5, 1, 1, 1]);
    updateText2DLetterPoses(root, cleared);
    expect(rest(b)).toEqual(restB);
    expect(b!.visibility).toBe(1);
  }
  // A text that only tags letters, with no Appear Modes, still poses them, and starts from the poses it is built with.
  const tagged = createText2DMesh(scene, "tagged", { text: "A[fx=Tilt]B[/fx]", size: 32, letterPoses: [0, 0, 1, 1, 0, 1, 1, 1, 1, 0, 0, 1, 1, 90, 1, 1, 1, 1] }, undefined, { rich: true, metrics });
  expect(tagged.getChildMeshes().map((mesh) => Number(mesh.rotation.z.toFixed(4)))).toEqual([0, Number((Math.PI / 2).toFixed(4))]);
});

it("tints a scripted letter on top of its component's style, before or after the style, and shares the style again at white", () => {
  const { scene } = host();
  const reader = openRenderChangeReader(scene, RenderChange.Style);
  // B starts red-orange (Tint 1, 0.5, 0) and is built before the component's style is first applied.
  const root = createText2DMesh(scene, "tinted", {
    text: "A[fx=Tilt]B[/fx]", size: 32, opacity: 0.5, tint: [0.5, 1, 1, 0.8],
    letterPoses: [0, 0, 1, 1, 0, 1, 1, 1, 1, 0, 0, 1, 1, 0, 1, 1, 0.5, 0],
  }, undefined, { rich: true, metrics });
  const [a, b] = root.getChildMeshes();
  expect(overlayVisualStyle(a)).toBe(overlayVisualStyle(root));
  expect(overlayVisualStyle(b)).toEqual({ opacity: 0.5, tint: [0.5, 0.5, 0, 0.8] });
  // A later component style composes with the letter's Tint; its opacity and alpha are the component's.
  applyOverlayVisualStyle(root, { opacity: 0.25, tint: [1, 0.5, 1, 1] });
  expect(overlayVisualStyle(b)).toEqual({ opacity: 0.25, tint: [1, 0.25, 0, 1] });
  // The draw reads one combined style until either side changes.
  expect(overlayVisualStyle(b)).toBe(overlayVisualStyle(b));
  const restB = { x: b!.position.x, y: b!.position.y, scaleX: b!.scaling.x, rotation: b!.rotation.z, visibility: b!.visibility };
  reader.drain(() => {});
  const changed: unknown[] = [];
  updateText2DLetterPoses(root, [0, 0, 1, 1, 0, 1, 1, 1, 1, 0, 0, 1, 1, 0, 1, 0, 1, 1]);
  reader.drain((node) => changed.push(node));
  // Only B's tint changed: it is journaled as a style change, and its pose is untouched.
  expect(changed).toEqual([b]);
  expect(overlayVisualStyle(b)).toEqual({ opacity: 0.25, tint: [0, 0.5, 1, 1] });
  expect({ x: b!.position.x, y: b!.position.y, scaleX: b!.scaling.x, rotation: b!.rotation.z, visibility: b!.visibility }).toEqual(restB);
  // White returns B to the component's own binding.
  updateText2DLetterPoses(root, []);
  expect(overlayVisualStyle(b)).toBe(overlayVisualStyle(root));
  applyOverlayVisualStyle(root, { opacity: 1, tint: [0.2, 0.4, 0.6, 1] });
  expect(overlayVisualStyle(b)).toEqual({ opacity: 1, tint: [0.2, 0.4, 0.6, 1] });
  root.dispose();
  expect(overlayVisualStyle(b)).toEqual({ opacity: 1, tint: [1, 1, 1, 1] });
  reader.dispose();
});

it("reveals all characters simultaneously with zero interval and reverses the same poses", () => {
  const { scene } = host();
  const root = createText2DMesh(scene, "together", {
    text: "[b]AB[/b][img=photo]", appearModes: ["fade", "scale"],
    appearTransition: "cubicOut", appearInterval: 0, appearDuration: 1,
  }, undefined, { rich: true, metrics });
  updateText2DAppear(root, 0.5);
  for (const child of root.getChildMeshes()) {
    expect(child.visibility).toBeCloseTo(0.875);
    expect(child.scaling.x).toBeCloseTo(0.875);
  }
  updateText2DAppear(root, 0);
  expect(root.getChildMeshes().every((child) => child.visibility === 0)).toBe(true);
});

it("holds the reveal through a pause: the letters after it stay hidden until it ends", () => {
  const { scene } = host();
  // A at 0 s, B at 1.1 s (a 1 s pause), each for 0.2 s, then a 0.5 s trailing pause: a 1.8 s timeline.
  const root = createText2DMesh(scene, "paused", {
    text: "A[pause=1]B[pause=0.5]", size: 32, appearModes: ["fade"], appearTransition: "linear",
    appearInterval: 0.1, appearDuration: 0.2, appearStart: "hidden",
  }, undefined, { rich: true, metrics });
  const [a, b] = root.getChildMeshes();
  const at = (seconds: number) => { updateText2DAppear(root, seconds / 1.8); return [a!.visibility, b!.visibility].map((value) => Number(value.toFixed(6))); };
  expect(at(0.1)).toEqual([0.5, 0]);
  expect(at(1)).toEqual([1, 0]);
  expect(at(1.2)).toEqual([1, 0.5]);
  expect(at(1.5)).toEqual([1, 1]);
  // Backwards along the same timeline.
  expect(at(1.2)).toEqual([1, 0.5]);
  expect(at(0.5)).toEqual([1, 0]);
});

it("lays out the letters that have started as if typed with Size to Revealed, and the whole text at full reveal", () => {
  const { scene } = host();
  const properties = {
    // A and B at 0 and 0.1 s, then a 1 s pause, C and D at 1.2 and 1.3 s, 0.1 s each: a 1.4 s timeline.
    text: "AB[pause=1]CD", size: 32, alignment: "center", appearModes: ["fade"], appearTransition: "linear",
    appearInterval: 0.1, appearDuration: 0.1, appearStart: "hidden", appearSizeToRevealed: true,
  };
  const typed = createText2DMesh(scene, "typed", properties, undefined, { rich: true, metrics });
  const plain = createText2DMesh(scene, "plain", { ...properties, appearSizeToRevealed: false }, undefined, { rich: true, metrics });
  const xs = (root: Mesh, seconds: number) => {
    updateText2DAppear(root, seconds / 1.4);
    return root.getChildMeshes().map((child) => Number(child.position.x.toFixed(6)) + 0);
  };
  // Each letter is 0.16 wide. "AB" centred, mid-fade and during the pause; then "ABC"; then the whole line.
  expect(xs(typed, 0.15)).toEqual([-0.08, 0.08, 0.24, 0.4]);
  expect(xs(typed, 0.9)).toEqual([-0.08, 0.08, 0.24, 0.4]);
  expect(xs(typed, 1.25)).toEqual([-0.16, 0, 0.16, 0.32]);
  expect(xs(typed, 1.4)).toEqual([-0.24, -0.08, 0.08, 0.24]);
  expect(xs(typed, 0.9)).toEqual([-0.08, 0.08, 0.24, 0.4]);
  // Without the option the line keeps its place.
  expect(xs(plain, 0.15)).toEqual([-0.24, -0.08, 0.08, 0.24]);
});

it("keeps Size to Revealed letters inside the box layout sizes from them, for every alignment of an unwrapped text", () => {
  const { scene } = host();
  // "AB\nCDE": A to E at 0, 0.1, … 0.4 s for 0.1 s each (a 0.5 s timeline); every letter 0.16 by 0.32. With A and B started the
  // revealed box is 0.32 × 0.32 centred on the text, so A and B fill it whatever the alignment.
  for (const alignment of ["left", "center", "right"] as const) {
    for (const verticalAlignment of ["top", "center", "bottom"] as const) {
      const root = createText2DMesh(scene, `typed-${alignment}-${verticalAlignment}`, {
        text: "AB\nCDE", size: 32, alignment, verticalAlignment, appearModes: ["fade"], appearTransition: "linear",
        appearInterval: 0.1, appearDuration: 0.1, appearStart: "hidden", appearSizeToRevealed: true,
      }, undefined, { rich: true, metrics });
      const pose = (progress: number) => {
        updateText2DAppear(root, progress);
        return root.getChildMeshes().slice(0, 2).map((child) => [Number(child.position.x.toFixed(6)) + 0, Number(child.position.y.toFixed(6)) + 0]);
      };
      // At 0.15 s A and B have started.
      expect(pose(0.15 / 0.5)).toEqual([[-0.08, 0], [0.08, 0]]);
      // Whole: two lines in a 0.48 × 0.64 block centred on the text; "AB" aligned inside it.
      const x0 = { left: -0.16, center: -0.08, right: 0 }[alignment];
      expect(pose(1)).toEqual([[Number(x0.toFixed(6)), 0.16], [Number((x0 + 0.16).toFixed(6)) + 0, 0.16]]);
    }
  }
});

it("centres a Size to Revealed line on its visible letters, not on a revealed space after them", () => {
  const { scene } = host();
  // Letters 0.1 s apart, each for 0.1 s: "Hello there" lasts 1.1 s, and the space (index 5) starts at 0.5 s.
  const root = createText2DMesh(scene, "spaced", {
    text: "Hello there", size: 32, alignment: "center", appearModes: ["fade"], appearTransition: "linear",
    appearInterval: 0.1, appearDuration: 0.1, appearStart: "hidden", appearSizeToRevealed: true,
  }, undefined, { rich: true, metrics });
  // Spaces draw no plane: H e l l o t h e r e.
  const xs = (seconds: number) => {
    updateText2DAppear(root, seconds / 1.1);
    return root.getChildMeshes().map((child) => Number(child.position.x.toFixed(6)) + 0);
  };
  // "Hello " has started, "t" has not: the five 0.16-wide letters are centred.
  const hello = xs(0.55).slice(0, 5);
  expect(hello).toEqual([-0.32, -0.16, 0, 0.16, 0.32]);
  // Once the last letter has started the line takes its whole width: the offset is already the full layout's.
  expect(xs(1.05)).toEqual(xs(1.1));
});

it("grows a Size to Revealed block line by line and moves underlines with their line", () => {
  const { scene } = host();
  const root = createText2DMesh(scene, "lines", {
    text: "[u]A[/u]\nBC", size: 32, alignment: "center", verticalAlignment: "center", appearModes: ["fade"],
    appearTransition: "linear", appearInterval: 0.1, appearDuration: 0.1, appearStart: "hidden", appearSizeToRevealed: true,
  }, undefined, { rich: true, metrics });
  const children = root.getChildMeshes();
  const [a, b, c] = children.filter((child) => !child.name.includes(":underline:"));
  const underline = children.find((child) => child.name.includes(":underline:"))!;
  const pose = () => [a!.position.y, b!.position.y, c!.position.x, underline.position.y].map((value) => Number(value.toFixed(6)) + 0);
  // Two 0.32 lines: the first alone sits at the middle with its underline below it (the hidden second line moves along);
  // then both lines, with B alone centred on the second.
  updateText2DAppear(root, 0.05 / 0.3);
  expect(pose()).toEqual([0, -0.32, 0.24, -0.16]);
  updateText2DAppear(root, 0.15 / 0.3);
  expect(pose()).toEqual([0.16, -0.16, 0.16, 0]);
  updateText2DAppear(root, 1);
  expect(pose()).toEqual([0.16, -0.16, 0.08, 0]);
});

it("reveals along a custom Appear Transition from the curves this realm holds, and as Linear before they arrive", () => {
  const { scene } = host();
  const root = createText2DMesh(scene, "custom", {
    text: "AB", appearModes: ["fade"], appearTransition: "class:Half", appearInterval: 0, appearDuration: 1,
  }, undefined, { rich: true, metrics });
  updateText2DAppear(root, 0.5);
  expect(root.getChildMeshes().map((child) => child.visibility)).toEqual([0.5, 0.5]);
  try {
    // Half the Alpha: 0.25 half way.
    setCustomEasingCurves({ Half: Array.from({ length: 129 }, (_, index) => index / 256) });
    updateText2DAppear(root, 0.25);
    updateText2DAppear(root, 0.5);
    expect(root.getChildMeshes().map((child) => child.visibility)).toEqual([0.25, 0.25]);
  } finally { setCustomEasingCurves({}); }
});

it("targets one text component, keeps atlas identity, and retains progress when its visual is recreated", () => {
  const { scene } = host();
  const binding = createSnapshotSceneBinding();
  const text2d = parseText2DProperties({ text: "AB", appearModes: ["fade"], appearTransition: "linear", appearInterval: 0, appearDuration: 1, appearProgress: 0 }, { rich: true });
  applyAssignMesh(scene, binding, { type: "assignMesh", slotId: 0, primaryComponentId: "rich", meshKind: "2drichtext", meshAssetGuid: null, text2d });
  const root = binding.meshes.get(0)!;
  const child = root.getChildMeshes()[0] as Mesh;
  const material = child.material;
  applyText2DAppearCommand(binding, { type: "setText2DAppear", slotId: 0, componentId: "other", progress: 1 });
  expect(child.visibility).toBe(0);
  applyText2DAppearCommand(binding, { type: "setText2DAppear", slotId: 0, componentId: "rich", progress: 0.5 });
  expect(binding.meshes.get(0)).toBe(root);
  expect(child.material).toBe(material);
  expect(child.visibility).toBeCloseTo(0.5);
  const recreated = createPlayMesh(scene, 0, "2drichtext", null, binding);
  expect(recreated.getChildMeshes()[0]!.visibility).toBeCloseTo(0.5);
});

function richPart(componentId: string, parentId: string | null = null): AssignMeshPart {
  return {
    componentId, parentId, meshKind: "2drichtext", meshAssetGuid: null,
    position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1],
    text2d: parseText2DProperties({ text: "AB", appearModes: ["fade"], appearTransition: "linear",
      appearInterval: 0, appearDuration: 1, appearProgress: 0 }, { rich: true }),
  };
}

function partGlyph(root: Mesh, componentId: string): Mesh {
  const part = root.getChildMeshes().find((mesh) => mesh.name === playComponentMeshName(0, componentId))!;
  return part.getChildMeshes(true).find((mesh) => mesh.metadata?.text2dGlyph) as Mesh;
}

it("routes nested component reveals without walking glyph hierarchies and replaces retired visual indexes", () => {
  const { scene } = host();
  const binding = createSnapshotSceneBinding();
  const assign = () => applyAssignMesh(scene, binding, {
    type: "assignMesh", slotId: 0, meshKind: "2drichtext", meshAssetGuid: null,
    parts: [richPart("a"), richPart("b", "a")],
  });
  const reveal = (componentId: string, progress: number) =>
    applyText2DAppearCommand(binding, { type: "setText2DAppear", slotId: 0, componentId, progress });
  assign();
  const first = binding.meshes.get(0)!;
  const a = partGlyph(first, "a"), b = partGlyph(first, "b");
  // A reveal tick must not allocate/traverse a collection of every glyph in the actor.
  const traversal = vi.spyOn(first, "getChildMeshes");
  for (let step = 1; step <= 10; step++) {
    reveal("a", step / 20);
    reveal("b", 1 - step / 40);
  }
  expect(a.visibility).toBeCloseTo(0.5);
  expect(b.visibility).toBeCloseTo(0.75);
  expect(traversal).not.toHaveBeenCalled();

  assign();
  expect(first.isDisposed()).toBe(true);
  const second = binding.meshes.get(0)!;
  const nextA = partGlyph(second, "a"), nextB = partGlyph(second, "b");
  reveal("b", 0.4);
  expect(nextA.visibility).toBe(0);
  expect(nextB.visibility).toBeCloseTo(0.4);
  retirePlaySlot(binding, 0);
  expect(second.isDisposed()).toBe(true);
  reveal("b", 1);
  assign();
  const reused = binding.meshes.get(0)!;
  const reusedA = partGlyph(reused, "a"), reusedB = partGlyph(reused, "b");
  reveal("a", 0.9);
  expect(reusedA.visibility).toBeCloseTo(0.9);
  expect(reusedB.visibility).toBe(0);
});

it("retains reveal, style and motion through topology changes and restarted asynchronous publication", async () => {
  const { scene } = host();
  const binding = createSnapshotSceneBinding();
  binding.modelSources = new Map([["model", installAssetBytes(encodeParentedAnimatedTriangleGlb("model"))]]);
  let finishLoad!: () => void;
  const gate = new Promise<void>((resolve) => { finishLoad = resolve; });
  const loadModel = modelContainer.loadModelContainer;
  // Hold only asset loading; construction, parenting, reveal routing and publication stay real.
  vi.spyOn(modelContainer, "loadModelContainer").mockImplementation(async (...args) => {
    await gate;
    return loadModel(...args);
  });
  applyAssignMesh(scene, binding, {
    type: "assignMesh", slotId: 0, primaryComponentId: "a", meshKind: "2drichtext", meshAssetGuid: null,
    text2d: richPart("a").text2d,
  });
  const live = binding.meshes.get(0)!;
  const liveGlyph = live.getChildMeshes()[0]!;
  applyAssignMesh(scene, binding, {
    type: "assignMesh", slotId: 0, meshKind: "2drichtext", meshAssetGuid: null,
    parts: [richPart("a"), richPart("b"), {
      componentId: "model", parentId: null, meshKind: "box", meshAssetGuid: "model",
      position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1],
    }],
  });
  let load = binding.slotAnimLoads!.get(0)!;
  try {
    const prepared = scene.meshes.find((mesh) => mesh.name === "actor-0" && mesh !== live) as Mesh;
    const preparedA = partGlyph(prepared, "a"), preparedB = partGlyph(prepared, "b");
    const liveTraversal = vi.spyOn(live, "getChildMeshes");
    const preparedTraversal = vi.spyOn(prepared, "getChildMeshes");
    applyText2DAppearCommand(binding, { type: "setText2DAppear", slotId: 0, componentId: "a", progress: 0.4 });
    applyText2DAppearCommand(binding, { type: "setText2DAppear", slotId: 0, componentId: "b", progress: 0.7 });
    applyOverlayVisualStyleCommand(binding, { type: "setOverlayVisualStyle", slotId: 0, componentId: "a", style: { opacity: 0.25, tint: [0.5, 1, 1, 1] } });
    applyComponentTransformsCommand(binding, { type: "setComponentTransforms", slotId: 0,
      parts: [{ componentId: "a", transform: { ...identityTransform(), position: { x: 2, y: 3, z: 0 } } }] });
    expect(binding.meshes.get(0)).toBe(live);
    expect(liveGlyph.visibility).toBeCloseTo(0.4);
    expect(preparedA.visibility).toBeCloseTo(0.4);
    expect(preparedB.visibility).toBeCloseTo(0.7);
    expect(overlayVisualStyle(liveGlyph).opacity).toBe(0.25);
    expect(overlayVisualStyle(preparedA).opacity).toBe(0.25);
    expect((preparedA.parent as Mesh).position.asArray()).toEqual([2, 3, 0]);
    expect(liveTraversal).not.toHaveBeenCalled();
    expect(preparedTraversal).not.toHaveBeenCalled();
    applyAssignMaterial(scene, binding, { type: "assignMaterial", slotId: 0, componentId: "model", materialAssetGuid: "replacement" });
    load = binding.slotAnimLoads!.get(0)!;
    const restarted = scene.meshes.find((mesh) => mesh.name === "actor-0" && mesh !== live && !mesh.isDisposed()) as Mesh;
    const restartedA = partGlyph(restarted, "a"), restartedB = partGlyph(restarted, "b");
    expect(prepared.isDisposed()).toBe(true);
    expect(overlayVisualStyle(restartedA).opacity).toBe(0.25);
    expect((restartedA.parent as Mesh).position.asArray()).toEqual([2, 3, 0]);
    finishLoad();
    await load;
    expect(binding.meshes.get(0)).toBe(restarted);
    expect(live.isDisposed()).toBe(true);
    applyText2DAppearCommand(binding, { type: "setText2DAppear", slotId: 0, componentId: "a", progress: 0.9 });
    expect(restartedA.visibility).toBeCloseTo(0.9);
    expect(restartedB.visibility).toBeCloseTo(0.7);
  } finally {
    finishLoad();
    await load.catch(() => {});
  }
});

it.each([
  { visual: "a slot's single text", parts: 1 },
  { visual: "a text among other parts", parts: 2 },
])("goes on with the letter effects of $visual when its words change", ({ parts }) => {
  const { scene } = host();
  const binding = createSnapshotSceneBinding();
  const say = (score: number) => applyAssignMesh(scene, binding, {
    type: "assignMesh", slotId: 1, meshAssetGuid: null, meshKind: parts === 1 ? "2drichtext" : null,
    parts: Array.from({ length: parts }, (_, index): AssignMeshPart => ({
      position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1], componentId: `text${index}`, meshKind: "2drichtext", meshAssetGuid: null,
      text2d: parseText2DProperties({ text: `[wave=2]Score ${score}[/wave]`, size: 32 }, { rich: true }),
    })),
    text2d: parts === 1 ? parseText2DProperties({ text: `[wave=2]Score ${score}[/wave]`, size: 32 }, { rich: true }) : undefined,
  } as Parameters<typeof applyAssignMesh>[2]);
  /** The first letter of the first text: every score starts with the same S. */
  const letter = () => {
    const root = binding.meshes.get(1)!;
    const text = root.metadata?.text2d ? root : root.getChildMeshes().find((mesh) => mesh.metadata?.text2d)!;
    return { text, y: text.getChildMeshes()[0]!.position.y };
  };
  say(1);
  const rest = letter().y;
  letter().text.metadata.tickText2DEffects(0.3);
  const before = letter();
  expect(before.y).not.toBeCloseTo(rest);
  say(2);
  expect(letter().text).not.toBe(before.text);
  expect(letter().y).toBeCloseTo(before.y);
  // Rewritten again before a frame drew it, as when a script sets two of its properties in one tick.
  say(2);
  say(3);
  expect(letter().y).toBeCloseTo(before.y);
});

it("holds an actor's letter effects while the game holds them, in a visual made again too, and goes on where they were", () => {
  const { scene } = host();
  const binding = createSnapshotSceneBinding();
  const text2d = parseText2DProperties({ text: "[wave speed=2]AB[/wave]" }, { rich: true });
  for (const slotId of [0, 1]) applyAssignMesh(scene, binding, { type: "assignMesh", slotId, primaryComponentId: "rich", meshKind: "2drichtext", meshAssetGuid: null, text2d });
  const heights = (slotId: number) => binding.meshes.get(slotId)!.getChildMeshes().map((letter) => letter.position.y);
  vi.spyOn(scene.getEngine(), "getDeltaTime").mockReturnValue(100);
  const frame = () => { const before = [heights(0), heights(1)]; scene.onBeforeRenderObservable.notifyObservers(scene); return [heights(0), heights(1)].map((now, slotId) => now.some((y, index) => y !== before[slotId]![index])); };
  expect(frame()).toEqual([true, true]);
  applyText2DEffectsPausedCommand(binding, { type: "setText2DEffectsPaused", slotId: 0, paused: true });
  expect(frame()).toEqual([false, true]);
  const rebuilt = createPlayMesh(scene, 0, "2drichtext", null, binding);
  const held = rebuilt.getChildMeshes().map((letter) => letter.position.y);
  scene.onBeforeRenderObservable.notifyObservers(scene);
  expect(rebuilt.getChildMeshes().map((letter) => letter.position.y)).toEqual(held);
  applyText2DEffectsPausedCommand(binding, { type: "setText2DEffectsPaused", slotId: 0, paused: false });
  expect(frame()).toEqual([true, true]);
  // The slot's next actor starts with none held.
  applyText2DEffectsPausedCommand(binding, { type: "setText2DEffectsPaused", slotId: 0, paused: true });
  retirePlaySlot(binding, 0);
  applyAssignMesh(scene, binding, { type: "assignMesh", slotId: 0, primaryComponentId: "rich", meshKind: "2drichtext", meshAssetGuid: null, text2d });
  expect(frame()).toEqual([true, true]);
});
