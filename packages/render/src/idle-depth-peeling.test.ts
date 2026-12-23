import { FrameGraph } from "@babylonjs/core/FrameGraph/frameGraph";
import { ThinDepthPeelingRenderer } from "@babylonjs/core/Rendering/thinDepthPeelingRenderer";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ManagedShadowObjectRendererTask } from "./framegraph-managed-shadows";
import { adaptNullEngineFrameGraph } from "./framegraph-test-fixtures";
import { createTestEngine } from "./test-support/test-engine";

type Engine = ReturnType<typeof createTestEngine>["engine"];

describe("depth peeling resources Haptic never draws with", () => {
  const handles: ReturnType<typeof createTestEngine>[] = [];
  afterEach(() => {
    for (const handle of handles.splice(0)) {
      handle.scene.dispose();
      handle.engine.dispose();
    }
  });
  const open = () => {
    const handle = createTestEngine();
    adaptNullEngineFrameGraph(handle.engine);
    handles.push(handle);
    return handle;
  };
  /** The peeling programs in the Engine's cache: a view that draws no order-independent transparency must link none. */
  const peelingEffects = (engine: Engine) =>
    Object.keys((engine as unknown as { _compiledEffects: Record<string, unknown> })._compiledEffects).filter((key) => key.includes("oit"));

  it("an object renderer task links no peeling program, takes no peeling render pass and leaves none of its own behind", () => {
    const { engine, scene } = open();
    const created = vi.spyOn(engine, "createRenderPassId");
    const released = vi.spyOn(engine, "releaseRenderPassId");
    const graph = new FrameGraph(scene);
    const task = new ManagedShadowObjectRendererTask("objects", graph, scene);
    expect(created.mock.calls.filter(([name]) => name?.startsWith("DepthPeelingRenderer"))).toEqual([]);
    expect(peelingEffects(engine)).toEqual([]);
    task.dispose();
    graph.dispose();
    const ids = created.mock.results.map((result) => result.value as number);
    expect(ids.length).toBeGreaterThan(0);
    expect(released.mock.calls.map(([id]) => id).filter((id) => id !== undefined).sort()).toEqual(ids.sort());
  });

  it("a renderer that is asked to draw builds what it draws with, and releases it", () => {
    const { engine, scene } = open();
    const created = vi.spyOn(engine, "createRenderPassId");
    const released = vi.spyOn(engine, "releaseRenderPassId");
    const renderer = new ThinDepthPeelingRenderer(scene, 2);
    renderer.useRenderPasses = true;
    expect(created).not.toHaveBeenCalled();
    renderer.isReady();
    expect(peelingEffects(engine).length).toBeGreaterThan(0);
    expect(created).toHaveBeenCalledTimes(3);
    renderer.passCount = 4;
    expect(created).toHaveBeenCalledTimes(3 + 5);
    renderer.dispose();
    expect(released).toHaveBeenCalledTimes(3 + 5);
  });
});
