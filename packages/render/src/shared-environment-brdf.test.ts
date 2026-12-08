import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { FloatingOriginCurrentScene } from "@babylonjs/core/Materials/floatingOriginMatrixOverrides";
import { GetEnvironmentBRDFTexture } from "@babylonjs/core/Misc/brdfTextureTools";
import { Scene } from "@babylonjs/core/scene";
import { afterEach, describe, expect, it, vi } from "vitest";
import { shareEnvironmentBrdf, sharedEnvironmentBrdf } from "./shared-environment-brdf";

const engines: NullEngine[] = [];
afterEach(() => { for (const engine of engines.splice(0)) engine.dispose(); });

describe("shared environment BRDF", () => {
  it("hands every Scene the Engine adds one table that outlives any of them", () => {
    const engine = new NullEngine();
    engines.push(engine);
    shareEnvironmentBrdf(engine);
    shareEnvironmentBrdf(engine);
    const editor = new Scene(engine);
    const play = new Scene(engine);
    const layer = new Scene(engine);
    const table = sharedEnvironmentBrdf(engine)!;
    expect(table).toBeDefined();
    // Babylon returns the Scene's table instead of building its own.
    for (const scene of [editor, play, layer]) expect(GetEnvironmentBRDFTexture(scene)).toBe(table);
    // The table lives in a virtual Scene: no Scene on the Engine renders or disposes it.
    expect(engine.scenes).toEqual([editor, play, layer]);
    for (const scene of [editor, play, layer]) expect(scene.textures).not.toContain(table);
    play.dispose();
    layer.dispose();
    expect(table.getInternalTexture()).not.toBeNull();
    const next = new Scene(engine);
    expect(GetEnvironmentBRDFTexture(next)).toBe(table);
    engine.dispose();
    engines.pop();
    expect(table.getInternalTexture()).toBeNull();
  });

  it("leaves a large-world Engine's current floating-origin Scene with the Scene just added", () => {
    const engine = new NullEngine();
    engines.push(engine);
    // What a large-world Engine's Scenes read at construction (`largeWorldEngineOptions`).
    (engine.getCreationOptions() as { useLargeWorldRendering?: boolean }).useLargeWorldRendering = true;
    shareEnvironmentBrdf(engine);
    const scene = new Scene(engine);
    expect(FloatingOriginCurrentScene.getScene()).toBe(scene);
    expect(sharedEnvironmentBrdf(engine)?.getScene()).not.toBe(scene);
  });

  it("builds the table again when its RGBD expansion fails, hands the new one to every Scene and logs the causes", async () => {
    const engine = new NullEngine();
    engines.push(engine);
    // Caps under which Babylon expands the RGBD table into half floats (a NullEngine reports none).
    Object.assign(engine.getCaps(), { textureHalfFloatRender: true, textureHalfFloatLinearFiltering: true });
    const draw = engine.drawElementsType.bind(engine);
    let failNext = true;
    vi.spyOn(engine, "drawElementsType").mockImplementation((...args: Parameters<NullEngine["drawElementsType"]>) => {
      if (failNext) {
        failNext = false;
        throw new TypeError("expansion draw failed");
      }
      draw(...args);
    });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    shareEnvironmentBrdf(engine);
    const editor = new Scene(engine);
    const play = new Scene(engine);
    const failed = sharedEnvironmentBrdf(engine)!;
    await vi.waitFor(() => expect(warn).toHaveBeenCalled());
    // The log names the cause, not only Babylon's AggregateError message.
    expect(String(warn.mock.calls[0]![0])).toContain("expansion draw failed");
    expect(failed.isReady()).toBe(false);
    // The next Engine frame builds it again, for every Scene that drew the failed one and every Scene added after.
    engine.beginFrame();
    engine.endFrame();
    const rebuilt = sharedEnvironmentBrdf(engine)!;
    expect(rebuilt).not.toBe(failed);
    expect(failed.getInternalTexture()).toBeNull();
    for (const scene of [editor, play, new Scene(engine)]) expect(scene.environmentBRDFTexture).toBe(rebuilt);
    await vi.waitFor(() => expect(rebuilt.isReady()).toBe(true));
    expect(warn).toHaveBeenCalledTimes(1);
  });
});
