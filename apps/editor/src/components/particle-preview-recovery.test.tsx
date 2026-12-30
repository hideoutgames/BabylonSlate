import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import type { ComponentProps } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import {
  createDefaultParticleEmitterPayload,
  createDefaultParticleSystemPayload,
  type IndexedAsset,
  type ParticleEmitterPayload,
  type ParticleLibrary,
} from "@haptic/assets";
import type { ParticleServiceDiagnostic } from "@haptic/render";
import { ParticlePreviewCanvas } from "./particle-preview-canvas";
import { getAppSettingsSnapshot, receiveActiveAppSettingsUpdate } from "../context/app-settings-context";
import { systemPreviewLibrary } from "../lib/play-particles";

const harness = vi.hoisted(() => ({
  createScene: vi.fn(),
  /** Play's Material library collection for each load. */
  collectMaterialLibrary: vi.fn(),
  services: [] as Array<{
    setPaused: ReturnType<typeof vi.fn>;
    updateLibrary: ReturnType<typeof vi.fn>;
    dispose: ReturnType<typeof vi.fn>;
    handleCommand: ReturnType<typeof vi.fn>;
    /** A diagnostic that arrives after the call that caused it (an async Material failure). */
    report: (diagnostic: ParticleServiceDiagnostic) => void;
    systems: number;
    state: string | null;
  }>,
  /** Diagnostics the next assign reports; a missing Material leaves no system. */
  assignDiagnostics: [] as ParticleServiceDiagnostic[],
  /** The tier the service reports for the next library edit. */
  tier: "live",
  /** Textures the Material samples: saved registry entries and the bytes Play resolves. */
  textureGuids: [] as string[],
  textures: new Map<string, IndexedAsset>(),
  textureBytes: new Map<string, Uint8Array>(),
  registryEpoch: 0,
  /** Each scene's Material resolver options; `acquireTexture` returns the bound bytes. */
  resolvers: [] as Array<{ acquireTexture: (guid: string) => unknown }>,
  presenterOptions: [] as Array<{
    suspended?: () => boolean;
    staticContent?: boolean;
    animating?: () => boolean;
  }>,
  presenters: [] as Array<{ present: ReturnType<typeof vi.fn>; dispose: ReturnType<typeof vi.fn> }>,
  /** What the service reports to the presenter: false once it is paused or its run finished. */
  needsFrames: true,
  /** The shared Engine's context-restored subscription. */
  contextRestored: null as (() => void) | null,
  removeContextRestored: vi.fn(),
}));

vi.mock("@haptic/render", () => {
  class ParticleService {
    private readonly onDiagnostic?: (diagnostic: ParticleServiceDiagnostic) => void;
    systems = 0;
    state: string | null = null;
    setPaused = vi.fn();
    setLibrary = vi.fn();
    libraryChangeTier = () => harness.tier;
    updateLibrary = vi.fn(() => ({ tier: harness.tier }));
    handleCommand = vi.fn(() => {
      for (const diagnostic of harness.assignDiagnostics) this.onDiagnostic?.(diagnostic);
      const failed = harness.assignDiagnostics.length > 0;
      this.systems = failed ? 0 : 1;
      this.state = failed ? "failed" : "playing";
    });
    playbackState = () => this.state;
    report = (diagnostic: ParticleServiceDiagnostic) => this.onDiagnostic?.(diagnostic);
    stats = () => ({
      systems: this.systems,
      playing: this.systems,
      gpu: true,
      gpuSystems: this.systems,
      graphSystems: 0,
    });
    previewStats = () => ({ active: 12, capacity: 256, backend: "gpu", approximate: true });
    needsFrames = () => harness.needsFrames;
    dispose = vi.fn();
    constructor(options: { onDiagnostic?: (diagnostic: ParticleServiceDiagnostic) => void }) {
      this.onDiagnostic = options.onDiagnostic;
      harness.services.push(this);
    }
  }
  return {
    ParticleService,
    createParticlePreviewScene: harness.createScene,
    createMaterialPreviewPresenter: (
      _host: unknown,
      _canvas: unknown,
      options: (typeof harness.presenterOptions)[number] = {},
    ) => {
      harness.presenterOptions.push(options);
      const presenter = { present: vi.fn(), dispose: vi.fn() };
      harness.presenters.push(presenter);
      return presenter;
    },
    createParticleMaterialResolver: (options: { acquireTexture: (guid: string) => unknown }) => {
      harness.resolvers.push(options);
      return { acquire: vi.fn(), dispose: vi.fn() };
    },
    resourceCacheForEngine: () => ({}),
    acquireMaterialTexture: (_cache: unknown, _guid: string, _engine: unknown, bytes: Uint8Array) => bytes,
    materialTextureSampling: () => undefined,
    installTextureBytes: (bytes: ReadonlyMap<string, Uint8Array>) => bytes,
  };
});
vi.mock("../context/play-context", () => {
  const engine = {
    onContextRestoredObservable: {
      add: (callback: () => void) => {
        harness.contextRestored = callback;
        return { callback };
      },
      remove: harness.removeContextRestored,
    },
  };
  const play = { ensureSharedEngine: () => engine };
  return { useOptionalPlay: () => play };
});
vi.mock("../context/document-context", async () => {
  const documents = {
    assetRegistry: { getByGuid: (guid: string) => harness.textures.get(guid) },
    collectEditorMaterialLibrary: (...args: unknown[]) => harness.collectMaterialLibrary(...args),
    collectEditorTextureBytes: async () => new Map(harness.textureBytes),
  };
  return (await import("../testing/document-context-mock")).documentContextMock(() => ({ ...documents, registryEpoch: harness.registryEpoch }));
});

beforeEach(() => {
  harness.createScene.mockImplementation(() => ({ scene: {}, dispose: vi.fn() }));
  harness.collectMaterialLibrary.mockImplementation(async () => ({
    documents: new Map(),
    functions: new Map(),
    textureGuids: [...harness.textureGuids],
  }));
});

afterEach(() => {
  cleanup();
  harness.createScene.mockReset();
  harness.collectMaterialLibrary.mockReset();
  harness.services.length = 0;
  harness.assignDiagnostics = [];
  harness.tier = "live";
  harness.textureGuids = [];
  harness.textures.clear();
  harness.textureBytes.clear();
  harness.registryEpoch = 0;
  harness.resolvers.length = 0;
  harness.presenterOptions.length = 0;
  harness.presenters.length = 0;
  harness.needsFrames = true;
  harness.contextRestored = null;
  harness.removeContextRestored.mockClear();
  receiveActiveAppSettingsUpdate({ particlePreviewLoop: true });
  document.body.querySelectorAll('[data-slot="dialog-overlay"]').forEach((overlay) => overlay.remove());
});

const base = createDefaultParticleEmitterPayload();
const withMaterial: ParticleEmitterPayload = {
  ...base,
  render: { ...base.render, materialGuid: "mat-1" },
};
const withRate = (value: number): ParticleEmitterPayload => ({
  ...withMaterial,
  spawn: { ...withMaterial.spawn, rate: { mode: "constant", value } },
});

function libraryFor(emitter: ParticleEmitterPayload): ParticleLibrary {
  return systemPreviewLibrary(
    { ...createDefaultParticleSystemPayload(), emitterGuids: ["emitter"] },
    new Map([["emitter", { kind: "basic", payload: emitter }]]),
  );
}

function canvas(
  library: ParticleLibrary,
  onDiagnostics?: ComponentProps<typeof ParticlePreviewCanvas>["onDiagnostics"],
) {
  return (
    <ParticlePreviewCanvas
      library={library}
      systemGuid="preview-sys"
      testId="particle-canvas"
      onDiagnostics={onDiagnostics}
    />
  );
}

function preview(emitter: ParticleEmitterPayload = withMaterial) {
  return canvas(libraryFor(emitter));
}

/**
 * Drives the preview frame loop by hand at a chosen clock: `advance` runs one frame per
 * 50 ms of clock time, the way an on-screen preview's requestAnimationFrame does.
 */
function manualFrames() {
  const frames = new Map<number, FrameRequestCallback>();
  let nextFrame = 1;
  let clock = 1000;
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    frames.set(nextFrame, callback);
    return nextFrame++;
  });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => frames.delete(id));
  const now = vi.spyOn(performance, "now").mockImplementation(() => clock);
  onTestFinished(() => {
    vi.unstubAllGlobals();
    now.mockRestore();
  });
  return {
    frames,
    /** Moves the clock without a frame, as while the preview is hidden. */
    skip: (ms: number) => { clock += ms; },
    advance: (ms: number) => {
      for (let step = 0; step < ms; step += 50) {
        clock += 50;
        act(() => {
          const queued = [...frames.values()];
          frames.clear();
          for (const callback of queued) callback(clock);
        });
      }
    },
  };
}

/** The mock service's run drains: every Once slot released and nothing left to draw. */
function finishRun(service: (typeof harness.services)[number]) {
  service.systems = 0;
  service.state = "ready-stopped";
  harness.needsFrames = false;
}

/** A saved Texture registry entry with these KTX2 chunks. */
function savedTexture(payload: Record<string, unknown>, ktx2ChunkIds: string[]): IndexedAsset {
  return {
    rootId: "project",
    path: "assets/albedo.hasset",
    header: {
      dependencyMetadataVersion: 1, requiredDependencies: [],
      chunks: ktx2ChunkIds.map((id) => ({
        id,
        kind: "ktx2",
        mime: "image/ktx2",
        sha256: `sha-${id}`,
        byteLength: 1,
        locator: { blob: id },
      })),
      dependencies: [],
      engineVersion: "1",
      guid: "tex-1",
      mode: "thin",
      name: "albedo",
      payload,
      type: "Texture",
      version: 1,
    },
  };
}

describe("Particle preview recovery", () => {
  it("stops presenting behind a blocking dialog and resumes when it closes", async () => {
    render(preview());
    await screen.findByTestId("particle-preview-restart");
    const suspended = harness.presenterOptions.at(-1)!.suspended!;
    expect(suspended()).toBe(false);

    const overlay = document.createElement("div");
    overlay.setAttribute("data-slot", "dialog-overlay");
    overlay.setAttribute("data-open", "");
    document.body.append(overlay);
    await waitFor(() => expect(suspended()).toBe(true));

    overlay.removeAttribute("data-open");
    overlay.setAttribute("data-closed", "");
    await waitFor(() => expect(suspended()).toBe(false));
  });

  it("requests no frames while inactive, and draws a forced frame once active again", async () => {
    const frames = new Map<number, FrameRequestCallback>();
    let nextFrame = 1;
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
      frames.set(nextFrame, callback);
      return nextFrame++;
    });
    vi.stubGlobal("cancelAnimationFrame", (id: number) => frames.delete(id));
    onTestFinished(() => { vi.unstubAllGlobals(); });
    const library = libraryFor(withMaterial);
    const at = (active: boolean) => (
      <ParticlePreviewCanvas library={library} systemGuid="preview-sys" testId="particle-canvas" active={active} />
    );
    const view = render(at(false));
    await screen.findByTestId("particle-preview-restart");
    const presenter = harness.presenters.at(-1)!;
    expect(frames.size).toBe(0);

    presenter.present.mockClear();
    view.rerender(at(true));
    // A settled frame does not redraw by itself, so showing the preview forces one.
    expect(presenter.present).toHaveBeenCalledWith({ force: true });
    expect(frames.size).toBe(1);
    act(() => {
      const queued = [...frames.values()];
      frames.clear();
      for (const callback of queued) callback(0);
    });
    expect(presenter.present).toHaveBeenLastCalledWith();
    expect(frames.size).toBe(1);

    view.rerender(at(false));
    expect(frames.size).toBe(0);
  });

  it("idles once the service needs no frames and draws one more for changes it cannot signal", async () => {
    const view = render(preview());
    await screen.findByTestId("particle-preview-restart");
    const options = harness.presenterOptions.at(-1)!;
    const presenter = harness.presenters.at(-1)!;
    // Particles are not Babylon animatables, so the presenter follows the service.
    expect(options.staticContent).toBe(true);
    expect(options.animating!()).toBe(true);
    harness.needsFrames = false;
    expect(options.animating!()).toBe(false);

    // A paused or finished preview shows an edit, or a Restart, only through a forced frame.
    presenter.present.mockClear();
    view.rerender(preview(withRate(60)));
    expect(presenter.present).toHaveBeenCalledWith({ force: true });
    presenter.present.mockClear();
    fireEvent.click(screen.getByTestId("particle-preview-restart"));
    expect(presenter.present).toHaveBeenCalledWith({ force: true });

    // A running preview draws by itself, but at half its rate while nobody touched it: an edit draws at once.
    harness.needsFrames = true;
    presenter.present.mockClear();
    view.rerender(preview(withRate(61)));
    expect(presenter.present).toHaveBeenCalledWith({ force: true });
  });

  it("draws an idle preview again after the WebGL context is restored", async () => {
    const view = render(preview());
    await screen.findByTestId("particle-preview-restart");
    const presenter = harness.presenters.at(-1)!;
    harness.needsFrames = false;
    presenter.present.mockClear();

    harness.contextRestored!();
    expect(presenter.present).toHaveBeenCalledWith({ force: true });

    view.unmount();
    expect(harness.removeContextRestored).toHaveBeenCalled();
  });

  it("shows renderer failures and retries them into a running preview", async () => {
    harness.createScene.mockImplementationOnce(() => {
      throw new Error("Preview renderer unavailable");
    });
    render(preview());
    expect(await screen.findByText("Preview Failed")).toBeTruthy();
    expect(screen.queryByText("Loading Preview")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(screen.getByTestId("particle-preview-restart")).toBeTruthy());
    expect(harness.createScene).toHaveBeenCalledTimes(2);
    expect(screen.queryByText("Preview Failed")).toBeNull();
    await waitFor(() =>
      expect(screen.getByTestId("particle-preview-count").textContent).toBe("~12 / 256"),
    );
  });

  it("keeps the running preview when a load it replaced fails afterwards", async () => {
    let failFirstLoad: (error: Error) => void = () => {};
    harness.collectMaterialLibrary.mockImplementationOnce(
      () => new Promise((_resolve, reject) => { failFirstLoad = reject; }),
    );
    const view = render(preview());
    // A Material change starts a new load while the first still collects its Materials.
    view.rerender(preview({ ...withMaterial, render: { ...withMaterial.render, materialGuid: "mat-2" } }));
    await screen.findByTestId("particle-preview-restart");
    const service = harness.services[0]!;

    await act(async () => failFirstLoad(new Error("Material library unavailable")));

    expect(service.dispose).not.toHaveBeenCalled();
    const assigns = service.handleCommand.mock.calls.length;
    fireEvent.click(screen.getByTestId("particle-preview-restart"));
    expect(service.handleCommand).toHaveBeenCalledTimes(assigns + 1);
  });

  it("pauses the running preview and restarts it with the same assignment", async () => {
    render(preview());
    fireEvent.click(await screen.findByRole("button", { name: "Pause" }));
    const service = harness.services[0]!;
    expect(service.setPaused).toHaveBeenLastCalledWith(true);
    const play = screen.getByRole("button", { name: "Play" });
    // "Play, pressed" would say it plays; the chip that marks the pause is only drawn.
    expect(play.hasAttribute("aria-pressed")).toBe(false);
    expect(play.dataset.on).toBe("true");
    const assigns = service.handleCommand.mock.calls.length;
    fireEvent.click(screen.getByTestId("particle-preview-restart"));
    expect(service.handleCommand).toHaveBeenCalledTimes(assigns + 1);
    expect(service.handleCommand.mock.calls.at(-1)![0]).toMatchObject({
      type: "assignParticle",
      particleSystemGuid: "preview-sys",
    });
  });

  it("applies edits the service keeps live at once and waits for ones it re-prepares", async () => {
    const view = render(preview());
    await screen.findByTestId("particle-preview-restart");
    const service = harness.services[0]!;
    view.rerender(preview(withRate(60)));
    expect(service.updateLibrary).toHaveBeenCalledTimes(1);
    // A value edit on a skipped slot re-prepares the whole bundle, so it waits like a rebuild.
    harness.tier = "rebuild";
    view.rerender(preview(withRate(61)));
    expect(service.updateLibrary).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("particle-preview-updating")).toBeTruthy();
    await waitFor(() => expect(service.updateLibrary).toHaveBeenCalledTimes(2));
    expect(harness.services).toHaveLength(1);
  });

  it("reports a late diagnostic with the library its run was built from", async () => {
    const onDiagnostics = vi.fn();
    const running = libraryFor(withMaterial);
    const view = render(canvas(running, onDiagnostics));
    await screen.findByTestId("particle-preview-restart");
    const service = harness.services[0]!;
    harness.tier = "rebuild";
    const edited = libraryFor(withRate(61));
    view.rerender(canvas(edited, onDiagnostics));
    // An async Material failure of the running build lands while the edit waits.
    const late: ParticleServiceDiagnostic = {
      code: "particle.apply_failed",
      assetGuid: "emitter",
      message: "Particle Emitter Material failed to build; slot skipped.",
    };
    act(() => service.report(late));
    expect(service.updateLibrary).not.toHaveBeenCalled();
    expect(onDiagnostics.mock.lastCall![0]).toEqual([late]);
    expect(onDiagnostics.mock.lastCall![1]).toBe(running);
    // The rebuild starts a new report for the edited library.
    await waitFor(() => expect(service.updateLibrary).toHaveBeenCalledTimes(1));
    expect(onDiagnostics.mock.lastCall![0]).toEqual([]);
    expect(onDiagnostics.mock.lastCall![1]).toBe(edited);
  });

  it("keeps Restart after a finished Once emitter released its systems", async () => {
    const view = render(preview());
    await screen.findByTestId("particle-preview-restart");
    const service = harness.services[0]!;
    service.systems = 0;
    service.state = "ready-stopped";
    harness.tier = "none";
    view.rerender(preview(withRate(60)));
    // The edit still reaches the service, so Restart replays the released run with it.
    expect(service.updateLibrary).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("particle-preview-restart")).toBeTruthy();
    expect(screen.queryByText("Preview Failed")).toBeNull();
  });

  it("replays a finished Once run after a short pause of on-screen frames while Loop Preview is on", async () => {
    const clock = manualFrames();
    const library = libraryFor(withMaterial);
    const at = (active: boolean) => (
      <ParticlePreviewCanvas library={library} systemGuid="preview-sys" testId="particle-canvas" active={active} />
    );
    const view = render(at(true));
    const loop = await screen.findByTestId("particle-preview-loop");
    expect(loop.getAttribute("aria-pressed")).toBe("true");
    expect(loop.getAttribute("aria-label")).toBe("Loop Preview");
    const service = harness.services[0]!;
    const assigns = service.handleCommand.mock.calls.length;

    // A running run never replays.
    clock.advance(1000);
    expect(service.handleCommand).toHaveBeenCalledTimes(assigns);

    finishRun(service);
    clock.advance(300);
    expect(service.handleCommand).toHaveBeenCalledTimes(assigns);
    // Hidden time does not count toward the pause, and a hidden preview requests no frames.
    view.rerender(at(false));
    expect(clock.frames.size).toBe(0);
    clock.skip(5000);
    view.rerender(at(true));
    clock.advance(100);
    expect(service.handleCommand).toHaveBeenCalledTimes(assigns);
    clock.advance(150);
    expect(service.handleCommand).toHaveBeenCalledTimes(assigns + 1);
    expect(service.handleCommand.mock.calls.at(-1)![0]).toMatchObject({
      type: "assignParticle",
      particleSystemGuid: "preview-sys",
      play: true,
    });

    // The preview plays on by itself: a replay leaves an idle one idle, while Restart is something the person did.
    const presenter = harness.presenters.at(-1)!;
    harness.needsFrames = false;
    finishRun(service);
    presenter.present.mockClear();
    clock.advance(600);
    expect(service.handleCommand).toHaveBeenCalledTimes(assigns + 2);
    expect(presenter.present).not.toHaveBeenCalledWith({ force: true });
    fireEvent.click(screen.getByTestId("particle-preview-restart"));
    expect(presenter.present).toHaveBeenCalledWith({ force: true });
    // Pause and Play too.
    for (const name of ["Pause", "Play"]) {
      presenter.present.mockClear();
      fireEvent.click(screen.getByRole("button", { name }));
      expect(presenter.present, name).toHaveBeenCalledWith({ force: true });
    }
    expect(service.handleCommand).toHaveBeenCalledTimes(assigns + 3);
  });

  it("lets a replayed run play until it finishes again", async () => {
    const clock = manualFrames();
    render(<ParticlePreviewCanvas library={libraryFor(withMaterial)} systemGuid="preview-sys" testId="particle-canvas" active />);
    await screen.findByTestId("particle-preview-loop");
    const service = harness.services[0]!;
    const assigns = service.handleCommand.mock.calls.length;
    finishRun(service);
    clock.advance(600);
    expect(service.handleCommand).toHaveBeenCalledTimes(assigns + 1);
    harness.needsFrames = true;
    clock.advance(1000);
    expect(service.handleCommand).toHaveBeenCalledTimes(assigns + 1);
  });

  it("leaves a finished run for Restart when Loop Preview is off, for every preview, and while paused", async () => {
    const clock = manualFrames();
    const library = libraryFor(withMaterial);
    const view = render(
      <ParticlePreviewCanvas library={library} systemGuid="preview-sys" testId="particle-canvas" active />,
    );
    fireEvent.click(await screen.findByTestId("particle-preview-loop"));
    await waitFor(() => expect(screen.getByTestId("particle-preview-loop").getAttribute("aria-pressed")).toBe("false"));
    // An editor preference, shared by every particle preview.
    expect(getAppSettingsSnapshot().settings.particlePreviewLoop).toBe(false);
    const service = harness.services[0]!;
    const assigns = service.handleCommand.mock.calls.length;
    finishRun(service);
    clock.advance(2000);
    expect(service.handleCommand).toHaveBeenCalledTimes(assigns);
    view.unmount();

    const other = render(
      <ParticlePreviewCanvas library={library} systemGuid="preview-sys" testId="particle-canvas" active />,
    );
    const loop = await screen.findByTestId("particle-preview-loop");
    expect(loop.getAttribute("aria-pressed")).toBe("false");
    const next = harness.services.at(-1)!;
    const nextAssigns = next.handleCommand.mock.calls.length;
    finishRun(next);
    // Paused, a finished run waits even with Loop Preview on.
    fireEvent.click(screen.getByRole("button", { name: "Pause" }));
    fireEvent.click(loop);
    await waitFor(() => expect(screen.getByTestId("particle-preview-loop").getAttribute("aria-pressed")).toBe("true"));
    expect(screen.getByTestId("particle-preview-play").dataset.on).toBe("true");
    for (const id of ["particle-preview-loop", "particle-preview-play"]) {
      expect(screen.getByTestId(id).classList).toContain("toolbar-island-tool");
    }
    clock.advance(2000);
    expect(next.handleCommand).toHaveBeenCalledTimes(nextAssigns);
    // Resuming continues: the pause before the replay starts again.
    fireEvent.click(screen.getByRole("button", { name: "Play" }));
    clock.advance(400);
    expect(next.handleCommand).toHaveBeenCalledTimes(nextAssigns);
    clock.advance(200);
    expect(next.handleCommand).toHaveBeenCalledTimes(nextAssigns + 1);
    other.unmount();
  });

  it("binds a sampled Texture's block-aligned re-encode once it commits, not on encode progress or other saves", async () => {
    harness.textureGuids = ["tex-1"];
    harness.textures.set("tex-1", savedTexture({ usage: "albedo", ktx2ChunkId: "ktx2-1x1" }, ["ktx2-1x1"]));
    harness.textureBytes.set("tex-1", new Uint8Array([1]));
    const view = render(preview());
    await screen.findByTestId("particle-preview-restart");
    // Other saves, and encode progress on this Texture, keep the running scene.
    harness.registryEpoch += 1;
    view.rerender(preview());
    harness.textures.set(
      "tex-1",
      savedTexture({ usage: "albedo", ktx2ChunkId: "ktx2-1x1", compressionState: "pending" }, ["ktx2-1x1"]),
    );
    harness.registryEpoch += 1;
    view.rerender(preview());
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
    expect(harness.services).toHaveLength(1);
    // A Usage change to Particle is saved while its re-encode is still pending.
    harness.textures.set(
      "tex-1",
      savedTexture({ usage: "particle", ktx2ChunkId: "ktx2-1x1", compressionState: "pending" }, ["ktx2-1x1"]),
    );
    harness.registryEpoch += 1;
    view.rerender(preview());
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
    const loads = harness.services.length;
    // The block-aligned encode commits: the running Preview binds it without Retry.
    const aligned = new Uint8Array([4]);
    harness.textureBytes.set("tex-1", aligned);
    harness.textures.set(
      "tex-1",
      savedTexture(
        { usage: "particle", ktx2ChunkId: "ktx2-4x4", compressionState: "compressed" },
        ["ktx2-1x1", "ktx2-4x4"],
      ),
    );
    harness.registryEpoch += 1;
    view.rerender(preview());
    await waitFor(() => expect(harness.services).toHaveLength(loads + 1));
    expect(harness.services.at(-2)!.dispose).toHaveBeenCalled();
    expect(harness.resolvers.at(-1)!.acquireTexture("tex-1")).toBe(aligned);
  });

  it("names a Material the service could not use", async () => {
    harness.assignDiagnostics = [
      {
        code: "particle.missing_material",
        assetGuid: "emitter",
        message: "Particle Emitter has no usable Material; slot skipped.",
      },
    ];
    render(preview());
    expect(await screen.findByText("No Material")).toBeTruthy();
    expect(screen.getByTestId("particle-canvas")).toBeTruthy();
  });
});
