import { engineGlyphAtlasTextures } from "./text2d-glyph-atlas";
import { Matrix } from "@babylonjs/core/Maths/math.vector";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import type { Effect } from "@babylonjs/core/Materials/effect";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createDefaultMaterialDocument, lowerMaterialDocument, setMaterialDomain } from "@haptic/shader-graph";
import { createActor, createText2DComponent, parseText2DProperties } from "@haptic/core";
import { createTestEngine } from "./test-support/test-engine";
import { unlitBinding } from "./unlit-material-blocks";
import { MaterialLibrary } from "./material-library";
import { createText2DMesh, refreshText2DMaterials, updateText2DAppear } from "./text2d-mesh";
import { textMaterialGlyphBinding } from "./text-material-block";
import { prewarmMaterial } from "./material-compiler";
import { applyAssignMaterial, applyAssignMesh, createSnapshotSceneBinding } from "./snapshot-apply";
import { EditorSceneSync } from "./editor-scene-sync";
import { createDefaultScene } from "@haptic/core";
import { applyOverlayVisualStyle } from "./overlay-visual-style";

const disposers: Array<() => void> = [];
afterEach(() => { while (disposers.length) disposers.pop()!(); });

function host() {
  const handle = createTestEngine();
  const library = new MaterialLibrary();
  const document = createDefaultMaterialDocument("Letters", "text");
  const assets = { resolveMaterial: (guid: string) => guid === "letters" ? library.resolve(handle.scene, guid, document) : null };
  disposers.push(() => { library.dispose(); handle.scene.dispose(); handle.engine.dispose(); });
  return { ...handle, library, document, assets };
}

describe("Text Materials", () => {
  it("round trips a dedicated text output and rejects world shading after a domain switch", () => {
    const document = createDefaultMaterialDocument();
    document.nodes.push({ id: "normal", type: "input.worldNormal", properties: {}, position: { x: 0, y: 0 } });
    const switched = setMaterialDomain(document, "text");
    expect(switched.nodes.some((node) => node.id === "normal")).toBe(false);
    const lowered = lowerMaterialDocument(JSON.parse(JSON.stringify(switched)));
    expect(lowered.ok).toBe(true);
    if (!lowered.ok) return;
    expect(lowered.plan.domain).toBe("text");
    expect(lowered.plan.outputs.color).toEqual({ kind: "constant", type: "vec4", value: [1, 1, 1, 1], hoisted: true });
  });

  it("draws each label's own glyphs when two labels share a frozen Text Material", async () => {
    const { scene, assets, library, document } = host();
    scene.setTransformMatrix(Matrix.Identity(), Matrix.Identity());
    const appear = { appearModes: ["fade"], appearInterval: 0, appearTransition: "linear" };
    const first = createText2DMesh(scene, "first", { ...appear, text: "A", materialGuid: "letters" }, assets, { rich: true });
    const second = createText2DMesh(scene, "second", { ...appear, text: "B", color: [0, 1, 0], materialGuid: "letters" }, assets, { rich: true });
    updateText2DAppear(first, 0.25);
    updateText2DAppear(second, 0.75);
    applyOverlayVisualStyle(first, { opacity: 0.5, tint: [1, 0.5, 0.25, 0.5] });
    applyOverlayVisualStyle(second, { opacity: 0.8, tint: [0.25, 1, 0.5, 1] });
    const firstGlyph = first.getChildMeshes()[0] as Mesh;
    const secondGlyph = second.getChildMeshes()[0] as Mesh;
    const material = library.resolve(scene, "letters", document)!;
    expect(firstGlyph.material).toBe(material);
    expect(secondGlyph.material).toBe(material);
    for (const glyph of [firstGlyph, secondGlyph]) {
      // NullEngine cannot upload the real bitmap atlas; simulate its upload
      // boundary while preserving the material's actual shader and bindings.
      const atlas = textMaterialGlyphBinding(glyph)!.atlas!;
      const ready = vi.spyOn(atlas, "isReady").mockReturnValue(false);
      expect(material.isReadyForSubMesh(glyph, glyph.subMeshes[0]!)).toBe(false);
      // Preparation must return while the atlas is pending, without leaving
      // Babylon polling this glyph after its owner may have been disposed.
      await prewarmMaterial(material, glyph);
      ready.mockReturnValue(true);
      await prewarmMaterial(material, glyph);
      // forceCompilation uses a temporary SubMesh; the actual draw owns its
      // own wrapper and must run the normal readiness step before binding.
      expect(material.isReadyForSubMesh(glyph, glyph.subMeshes[0]!)).toBe(true);
    }
    material.freeze();
    const samples: unknown[] = [];
    const opacity: number[] = [];
    const tints: number[][] = [];
    const rects: number[][] = [];
    const effects = new Set<Effect>();
    for (const glyph of [firstGlyph, secondGlyph, firstGlyph, secondGlyph]) {
      const effect = glyph.subMeshes[0]!.effect!;
      if (!effects.has(effect)) {
        effects.add(effect);
        const original = effect.setTexture.bind(effect);
        vi.spyOn(effect, "setTexture").mockImplementation((name, texture) => {
          if (name.startsWith("textGlyphAtlas")) samples.push(texture);
          return original(name, texture);
        });
        const setFloat = effect.setFloat.bind(effect);
        vi.spyOn(effect, "setFloat").mockImplementation((name, value) => {
          if (name.startsWith("textGlyphOpacity")) opacity.push(value);
          return setFloat(name, value);
        });
        const setFloat4 = effect.setFloat4.bind(effect);
        vi.spyOn(effect, "setFloat4").mockImplementation((name, x, y, z, w) => {
          if (name.startsWith("overlayVisualTint")) tints.push([x, y, z, w]);
          if (name.startsWith("textAtlasRect")) rects.push([x, y, z, w]);
          return setFloat4(name, x, y, z, w);
        });
      }
      material.bindForSubMesh(glyph.computeWorldMatrix(true), glyph, glyph.subMeshes[0]!);
      expect(samples.at(-1)).toBe(textMaterialGlyphBinding(glyph)!.atlas);
      expect(rects.at(-1)).toEqual([...textMaterialGlyphBinding(glyph)!.atlasRect]);
      expect(opacity.at(-1)).toBe(glyph === firstGlyph ? 0.25 : 0.75);
      expect(tints.at(-1)).toEqual(glyph === firstGlyph ? [1, 0.5, 0.25, 0.25] : [0.25, 1, 0.5, 0.8]);
    }
    // Both labels' glyphs are on one atlas page, each in its own rectangle.
    expect(textMaterialGlyphBinding(firstGlyph)!.atlas).toBe(textMaterialGlyphBinding(secondGlyph)!.atlas);
    expect(textMaterialGlyphBinding(firstGlyph)!.atlasRect).not.toEqual(textMaterialGlyphBinding(secondGlyph)!.atlasRect);
    first.dispose();
    expect(secondGlyph.material).toBe(material);
    expect(engineGlyphAtlasTextures(scene.getEngine())).toContain(textMaterialGlyphBinding(secondGlyph)!.atlas);
  });

  it("preserves inline images and default glyphs for non-Text assignments", () => {
    const { scene, assets } = host();
    const root = createText2DMesh(scene, "rich", { text: "[u]AB[/u][img=photo]", materialGuid: "letters" }, assets, { rich: true });
    const image = root.getChildMeshes().find((mesh) => mesh.metadata?.text2dSource === "image")!;
    const imageMaterial = image.material;
    const surface = new StandardMaterial("Surface", scene);
    surface.metadata = { materialDomain: "surface" };
    refreshText2DMaterials(root, { resolveMaterial: () => surface });
    expect(image.material).toBe(imageMaterial);
    expect(root.getChildMeshes().every((glyph) => glyph.material !== surface)).toBe(true);
    const bitmap = root.getChildMeshes().find((mesh) => mesh.metadata?.text2dSource === "bitmap")!;
    expect(unlitBinding(bitmap).texture).toBeTruthy();
  });

  it("maps material UVs across the text box or independently over each glyph", () => {
    const { scene, assets } = host();
    const props = { text: "AB", size: 100, wrapWidth: 200, wrapHeight: 100, materialGuid: "letters" };
    const across = createText2DMesh(scene, "across", props, assets);
    const each = createText2DMesh(scene, "each", { ...props, materialUv: "glyph" }, assets);
    const [left, right] = across.getChildMeshes().map((glyph) => textMaterialGlyphBinding(glyph as Mesh)!);
    expect(right!.materialRect[0]).toBeGreaterThan(left!.materialRect[0]);
    expect(left!.materialRect[2]).toBeLessThan(1);
    for (const glyph of each.getChildMeshes()) expect(textMaterialGlyphBinding(glyph as Mesh)!.materialRect).toEqual([0, 0, 1, 1]);
  });

  it("updates editor text assignments and keeps Play glyph masks out of generic assignments", () => {
    const { scene, assets } = host();
    const surface = new StandardMaterial("Background", scene);
    // A 2D Material draws only a User Interface Material.
    surface.metadata = { materialDomain: "ui" };
    const resolveMaterial = (guid: string) => guid === "background" ? surface : assets.resolveMaterial(guid);
    const component = createText2DComponent("label");
    component.properties = { ...component.properties, materialGuid: "letters" };
    const document = createDefaultScene("2d");
    document.actors = [createActor("actor", "Text", { components: [component,
      { id: "background", classId: "2DMaterialComponent", properties: { materialGuid: "background" } },
    ] })];
    const sync = new EditorSceneSync(scene, undefined, { resolveMaterial });
    sync.apply(document);
    expect(scene.meshes.some((mesh) => mesh.metadata?.text2dGlyph && mesh.material?.metadata?.materialDomain === "text")).toBe(true);
    expect(scene.meshes.some((mesh) => mesh.material === surface)).toBe(true);
    expect(scene.meshes.some((mesh) => mesh.metadata?.text2dGlyph && mesh.material === surface)).toBe(false);
    component.properties.materialGuid = null;
    sync.apply(document);
    expect(scene.meshes.some((mesh) => mesh.metadata?.text2dGlyph && mesh.material?.metadata?.materialDomain === "text")).toBe(false);
    sync.dispose();
    const binding = createSnapshotSceneBinding();
    binding.resolveMaterial = assets.resolveMaterial;
    applyAssignMesh(scene, binding, { type: "assignMesh", slotId: 3, meshKind: "2dtext", meshAssetGuid: null,
      text2d: parseText2DProperties({ text: "A", materialGuid: "letters" }) });
    const glyph = binding.meshes.get(3)!.getChildMeshes()[0]!;
    const material = glyph.material;
    applyAssignMaterial(scene, binding, { type: "assignMaterial", slotId: 3, materialAssetGuid: null });
    expect(glyph.material).toBe(material);
    expect(glyph.material?.metadata?.materialDomain).toBe("text");
  });
});
