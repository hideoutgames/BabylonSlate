import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import type { InternalTexture } from "@babylonjs/core/Materials/Textures/internalTexture";
import { Scene } from "@babylonjs/core/scene";
import { afterEach, describe, expect, it, vi } from "vitest";
import { waterFftTwiddleTexture } from "./water-fft";
import { waterPatternTexture } from "./water-pattern";
import { engineSharedInternalTextures, whiteTexelView } from "./engine-shared-textures";
import { shareEnvironmentBrdf, sharedEnvironmentBrdf } from "./shared-environment-brdf";
import { engineGlyphAtlasTextures, sceneGlyphAtlas } from "./text2d-glyph-atlas";
import type { BitmapGlyphCell } from "./text2d-bitmap";

const engines: NullEngine[] = [];
afterEach(() => { for (const engine of engines.splice(0)) engine.dispose(); });

/**
 * A NullEngine that caches every native texture it creates, as WebGL engines do (`ThinEngine._createTexture` and its
 * raw path): its own raw path does not, so its context restore would rebuild nothing.
 */
function cachingEngine(): NullEngine {
  const engine = new NullEngine();
  const cache = <T extends unknown[]>(create: (...args: T) => InternalTexture) => (...args: T) => {
    const texture = create(...args);
    if (!engine.getLoadedTexturesCache().includes(texture)) engine.getLoadedTexturesCache().push(texture);
    return texture;
  };
  engine.createRawTexture = cache(engine.createRawTexture.bind(engine));
  return engine;
}

function engineWithScenes() {
  const engine = cachingEngine();
  engines.push(engine);
  shareEnvironmentBrdf(engine);
  const scenes = { engine, editor: new Scene(engine), play: new Scene(engine) };
  // Its URL path neither (the BRDF table's).
  engine.getLoadedTexturesCache().push(sharedEnvironmentBrdf(engine)!.getInternalTexture()!);
  return scenes;
}

const cell = (value: number): BitmapGlyphCell =>
  ({ key: `glyph ${value}`, width: 4, height: 4, pixels: new Uint8ClampedArray(4 * 4 * 4).fill(value) });

/** What a lost and restored WebGL context runs (`AbstractEngine._restoreEngineAfterContextLost`, without its timeout). */
function loseAndRestore(engine: NullEngine): void {
  const internals = engine as unknown as { _contextWasLost: boolean; _rebuildGraphicsResources(): void; _flagContextRestored(): void };
  internals._contextWasLost = true;
  engine.onContextLostObservable.notifyObservers(engine);
  internals._rebuildGraphicsResources();
  internals._flagContextRestored();
}

describe("Engine-wide shared textures", () => {
  it("rebuild once each after a context loss, and every Scene's views still draw them", () => {
    const { engine, editor, play } = engineWithScenes();
    const views = [whiteTexelView(editor, "a"), whiteTexelView(play, "b"), whiteTexelView(play, "c")];
    sceneGlyphAtlas(editor, false).acquire(cell(1));
    sceneGlyphAtlas(play, false).acquire(cell(2));
    const shared = [...engineSharedInternalTextures(engine)];
    // The BRDF table, the white texel and one glyph page.
    expect(shared).toHaveLength(3);
    const references = new Map(shared.map((texture) => [texture, texture._references]));
    const rebuilt: InternalTexture[] = [];
    for (const texture of shared) {
      const rebuild = texture._rebuild.bind(texture);
      vi.spyOn(texture, "_rebuild").mockImplementation(() => { rebuilt.push(texture); rebuild(); });
    }

    loseAndRestore(engine);

    // One native rebuild per shared texture, however many Scenes and views draw it.
    expect(rebuilt.sort((a, b) => a.uniqueId - b.uniqueId)).toEqual(shared.sort((a, b) => a.uniqueId - b.uniqueId));
    for (const view of views) expect(view.getInternalTexture()).toBe(views[0]!.getInternalTexture());
    expect(shared).toContain(views[0]!.getInternalTexture());
    for (const texture of shared) expect(texture._references).toBe(references.get(texture));
    expect(engineGlyphAtlasTextures(engine).map((page) => page.getInternalTexture())).toEqual(
      shared.filter((texture) => engineGlyphAtlasTextures(engine).some((page) => page.getInternalTexture() === texture)));
    for (const scene of [editor, play]) expect(scene.environmentBRDFTexture).toBe(sharedEnvironmentBrdf(engine));
  });

  it("include water's pattern and wave transform tables, which a Play session may be first to make", () => {
    const { engine } = engineWithScenes();
    const pattern = waterPatternTexture(engine).getInternalTexture()!;
    const twiddles = waterFftTwiddleTexture(engine, 64).getInternalTexture()!;
    const shared = engineSharedInternalTextures(engine);
    expect([shared.has(pattern), shared.has(twiddles)]).toEqual([true, true]);
  });

  it("survive the disposal of any Scene that drew them, views included, until the Engine goes", () => {
    const { engine, editor, play } = engineWithScenes();
    const editorView = whiteTexelView(editor, "editor");
    whiteTexelView(play, "play");
    sceneGlyphAtlas(play, false).acquire(cell(3));
    const shared = [...engineSharedInternalTextures(engine)];
    play.dispose();
    for (const texture of shared) expect(texture._references).toBeGreaterThan(0);
    expect(editorView.getInternalTexture()).toBe(shared.find((texture) => texture === editorView.getInternalTexture()));
    // A Scene added afterwards draws the same copies.
    const next = new Scene(engine);
    expect(next.environmentBRDFTexture).toBe(editor.environmentBRDFTexture);
    expect(whiteTexelView(next, "next").getInternalTexture()).toBe(editorView.getInternalTexture());
    engine.dispose();
    engines.pop();
    // Released with the Engine: no reference left on any of them.
    expect(shared.map((texture) => texture._references)).toEqual(shared.map(() => 0));
  });
});
