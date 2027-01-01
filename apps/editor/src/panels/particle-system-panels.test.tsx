import { strayReferences } from "@haptic/editor-kit/test-support/stray-references";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useState } from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import {
  createDefaultParticleEmitterPayload,
  createDefaultParticleSystemPayload,
  normalizeParticleSystemPayload,
  type ParticleLibrary,
  type ParticleSystemPayload,
} from "@haptic/assets";
import {
  createDefaultParticleGraphDocument,
  type ParticleGraphDocument,
} from "@haptic/particle-graph";
import { ParticleSystemEditor, ParticleSystemPreview } from "./particle-system-panels";
import { whatEdits } from "../testing/try-every-command";

if (typeof window !== "undefined") {
  class PointerEventPolyfill extends MouseEvent {
    constructor(type: string, init?: MouseEventInit) {
      super(type, init);
    }
  }
  Object.defineProperty(window, "PointerEvent", {
    configurable: true,
    writable: true,
    value: PointerEventPolyfill,
  });
}

const GRAPH_PATH = "assets/Embers.particlegraph.hasset";

const harness = vi.hoisted(() => ({
  loadAssetDocument: vi.fn(),
  openDocuments: [] as Array<{ ref: { kind: string; path: string }; content: unknown }>,
  services: [] as Array<{
    setLibrary: ReturnType<typeof vi.fn>;
    updateLibrary: ReturnType<typeof vi.fn>;
  }>,
}));

vi.mock("@haptic/render", () => {
  class ParticleService {
    private state: string | null = null;
    setPaused = vi.fn();
    setLibrary = vi.fn();
    libraryChangeTier = () => "live";
    updateLibrary = vi.fn(() => ({ tier: "live" }));
    handleCommand = vi.fn(() => {
      this.state = "playing";
    });
    playbackState = () => this.state;
    previewStats = () => ({ active: 0, capacity: 0, backend: "none", approximate: false });
    needsFrames = () => true;
    dispose = vi.fn();
    constructor() {
      harness.services.push(this);
    }
  }
  return {
    ParticleService,
    createParticlePreviewScene: () => ({ scene: {}, dispose: vi.fn() }),
    createMaterialPreviewPresenter: () => ({ present: vi.fn(), dispose: vi.fn() }),
    createParticleMaterialResolver: () => ({ acquire: vi.fn(), dispose: vi.fn() }),
    resourceCacheForEngine: () => ({}),
    acquireMaterialTexture: vi.fn(),
    materialTextureSampling: () => undefined,
    installTextureBytes: (bytes: ReadonlyMap<string, Uint8Array>) => bytes,
  };
});
vi.mock("../context/play-context", () => {
  const engine = {};
  const play = { ensureSharedEngine: () => engine };
  return { useOptionalPlay: () => play };
});
vi.mock("../context/document-context", async () => (await import("../testing/document-context-mock")).documentContextMock(() => ({
  assetRegistry: {
    list: () => [
      {
        header: { guid: "em-1", name: "Sparks", type: "ParticleEmitter" },
        path: "assets/Sparks.emitter.hasset",
      },
      {
        header: { guid: "em-2", name: "Smoke", type: "ParticleEmitter" },
        path: "assets/Smoke.emitter.hasset",
      },
      {
        header: { guid: "pg-1", name: "Embers", type: "ParticleGraph" },
        path: GRAPH_PATH,
      },
      {
        header: { guid: "mat-1", name: "SparksMat", type: "Material" },
        path: "assets/SparksMat.material.hasset",
      },
    ],
  },
  openDocuments: harness.openDocuments,
  loadAssetDocument: harness.loadAssetDocument,
})));

afterEach(() => {
  cleanup();
  harness.loadAssetDocument.mockReset();
  harness.openDocuments = [];
  harness.services.length = 0;
});

function renderEditor(initial: ParticleSystemPayload) {
  let current = initial;
  const mergeKeys: (string | undefined)[] = [];
  function Harness() {
    const [payload, setPayload] = useState(initial);
    current = payload;
    return (
      <ParticleSystemEditor
        payload={payload as unknown as Record<string, unknown>}
        onChange={(next, mergeKey) => { mergeKeys.push(mergeKey); setPayload(normalizeParticleSystemPayload(next)); }}
      />
    );
  }
  render(<Harness />);
  return { read: () => current, mergeKeys };
}

async function pickEmitter(guid: string) {
  await waitFor(() => expect(screen.getByTestId(`search-item-${guid}`)).toBeTruthy());
  fireEvent.click(screen.getByTestId(`search-item-${guid}`));
}

function slotIcon(index: number): string | null {
  return (
    screen
      .getByTestId(`particle-system-emitter-${index}`)
      .querySelector("[data-type-icon]")
      ?.getAttribute("data-type-icon") ?? null
  );
}

describe("ParticleSystemEditor", () => {
  it("adds the same emitter to two slots and stops adding at eight", async () => {
    const editor = renderEditor(createDefaultParticleSystemPayload());
    fireEvent.click(screen.getByTestId("particle-system-emitters-add"));
    await pickEmitter("em-1");
    fireEvent.click(screen.getByTestId("particle-system-emitters-add"));
    await pickEmitter("em-1");
    expect(editor.read().emitterGuids).toEqual(["em-1", "em-1"]);
    cleanup();

    renderEditor({
      ...createDefaultParticleSystemPayload(),
      emitterGuids: Array.from({ length: 8 }, () => "em-1"),
    });
    expect(
      (screen.getByTestId("particle-system-emitters-add") as HTMLButtonElement).disabled,
    ).toBe(true);
  });

  it("replaces a slot without offering None and flags a missing emitter", async () => {
    const editor = renderEditor({
      ...createDefaultParticleSystemPayload(),
      emitterGuids: ["gone", "em-1"],
    });
    expect(screen.getByTestId("particle-system-emitter-0").textContent).toBe("Missing Emitter");
    fireEvent.click(screen.getByTestId("particle-system-emitter-0"));
    await waitFor(() => expect(screen.getByTestId("search-item-em-2")).toBeTruthy());
    expect(screen.queryByText("None")).toBeNull();
    fireEvent.click(screen.getByTestId("search-item-em-2"));
    expect(editor.read().emitterGuids).toEqual(["em-2", "em-1"]);
  });

  it("offers Basic emitters and Particle Graphs as slots and shows each slot's kind", async () => {
    const editor = renderEditor({
      ...createDefaultParticleSystemPayload(),
      emitterGuids: ["em-1"],
    });
    fireEvent.click(screen.getByTestId("particle-system-emitters-add"));
    await waitFor(() => expect(screen.getByTestId("search-item-pg-1")).toBeTruthy());
    expect(screen.getByTestId("search-item-em-1")).toBeTruthy();
    expect(screen.queryByTestId("search-item-mat-1")).toBeNull();
    await pickEmitter("pg-1");
    expect(editor.read().emitterGuids).toEqual(["em-1", "pg-1"]);

    expect(screen.getByText("Basic Particle Emitter")).toBeTruthy();
    expect(screen.getByText("Particle Graph")).toBeTruthy();
    expect(slotIcon(0)).toBe("ParticleEmitter");
    expect(slotIcon(1)).toBe("ParticleGraph");
  });

  it("lists the slots' parameters with the first slot's default, overrides it, and flags a type conflict", async () => {
    const basic = createDefaultParticleEmitterPayload();
    basic.bindings = [
      { target: "spawn.rateScale", parameterName: "Heat", defaultValue: [2] },
      { target: "init.colorTint", parameterName: "Glow", defaultValue: [1, 0, 0, 1] },
    ];
    const graph = createDefaultParticleGraphDocument("Embers");
    graph.parameters = [
      { id: "p-heat", name: "Heat", type: "float", defaultValue: [5] },
      { id: "p-glow", name: "Glow", type: "float", defaultValue: [1] },
    ];
    harness.loadAssetDocument.mockImplementation(async (kind: string) => (kind === "particle-graph" ? graph : basic));
    const editor = renderEditor({ ...createDefaultParticleSystemPayload(), emitterGuids: ["em-1", "pg-1"] });
    const heat = await screen.findByTestId("property-system-parameter-Heat") as HTMLInputElement;
    expect(heat.value).toBe("2");
    expect(screen.getByTestId("particle-system-parameters").textContent).toContain("Emitter slot 2 reads it with another type");

    fireEvent.change(heat, { target: { value: "3" } });
    fireEvent.blur(heat);
    expect(editor.read().parameterDefaults).toEqual({ Heat: [3] });
    // Back at the emitters' default, the System keeps no default of its own.
    const edited = screen.getByTestId("property-system-parameter-Heat");
    fireEvent.change(edited, { target: { value: "2" } });
    fireEvent.blur(edited);
    expect(editor.read().parameterDefaults).toEqual({});
    // Adding, changing and dropping the default share a key, so typing "35" or a scrub is one Undo step.
    expect(new Set(editor.mergeKeys)).toEqual(new Set(["particle-system:parameter:Heat"]));
  });
});

describe("ParticleSystemPreview", () => {
  const system = { ...createDefaultParticleSystemPayload(), emitterGuids: ["em-1"] };
  const emitter = createDefaultParticleEmitterPayload();
  const withMaterial = { ...emitter, render: { ...emitter.render, materialGuid: "mat-1" } };
  const graph = (capacity = 256): ParticleGraphDocument => {
    const document = { ...createDefaultParticleGraphDocument("Embers"), materialGuid: "mat-2" };
    return { ...document, settings: { ...document.settings, capacity } };
  };
  /** Emitter Output loses its Particle input, a validator error. */
  const brokenGraph = (): ParticleGraphDocument => {
    const document = graph();
    return {
      ...document,
      edges: document.edges.filter((edge) => edge.targetNodeId !== "output"),
    };
  };
  const renderPreview = (payload: ParticleSystemPayload) =>
    render(<ParticleSystemPreview payload={payload as unknown as Record<string, unknown>} />);
  const appliedLibraries = (): ParticleLibrary[] => {
    const service = harness.services[0]!;
    return [...service.setLibrary.mock.calls, ...service.updateLibrary.mock.calls].map(
      ([library]) => library as ParticleLibrary,
    );
  };

  it("recovers a failed emitter document read without reopening the system", async () => {
    harness.loadAssetDocument.mockRejectedValueOnce(new Error("Emitter read failed"));
    harness.loadAssetDocument.mockResolvedValue(withMaterial);
    renderPreview(system);
    expect(await screen.findByText("Preview Failed")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() =>
      expect(screen.getByTestId("particle-system-preview-canvas")).toBeTruthy(),
    );
    expect(screen.queryByText("Preview Failed")).toBeNull();
    expect(harness.loadAssetDocument).toHaveBeenCalledWith(
      "particle-emitter",
      "assets/Sparks.emitter.hasset",
    );
  });

  it("keeps its emitters while an emitter outside its slots is edited", async () => {
    harness.loadAssetDocument.mockResolvedValue(withMaterial);
    const smoke = (rate: number) => ({ ref: { kind: "particle-emitter", path: "assets/Smoke.emitter.hasset" },
      content: { ...emitter, spawnRate: rate } });
    harness.openDocuments = [smoke(10)];
    const view = renderPreview(system);
    await waitFor(() => expect(screen.getByTestId("particle-system-preview-canvas")).toBeTruthy());
    harness.openDocuments = [smoke(20)];
    view.rerender(<ParticleSystemPreview payload={system as unknown as Record<string, unknown>} />);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(harness.loadAssetDocument).toHaveBeenCalledOnce();
  });

  it("follows an open tab of an emitter that a slot's Particle Graph spawns", async () => {
    const spawning = { ...graph(), nodes: [...graph().nodes,
      { id: "spawn", type: "trigger.spawn", position: { x: 0, y: 0 }, properties: { emitterGuid: "em-2" } }] };
    harness.loadAssetDocument.mockImplementation(async (kind: string) => kind === "particle-graph" ? spawning : withMaterial);
    const smoke = (capacity: number) => ({ ref: { kind: "particle-emitter", path: "assets/Smoke.emitter.hasset" },
      content: { ...withMaterial, emitter: { ...withMaterial.emitter, capacity } } });
    const payload = { ...system, emitterGuids: ["pg-1"] };
    const spawnedCapacity = () => {
      const spawned = harness.services[0] ? appliedLibraries().at(-1)?.emitters.get("em-2") : undefined;
      return spawned?.kind === "basic" ? spawned.payload.emitter.capacity : null;
    };
    harness.openDocuments = [smoke(100)];
    const view = renderPreview(payload);
    await waitFor(() => expect(spawnedCapacity()).toBe(100));
    harness.openDocuments = [smoke(200)];
    view.rerender(<ParticleSystemPreview payload={payload as unknown as Record<string, unknown>} />);
    await waitFor(() => expect(spawnedCapacity()).toBe(200));
  });

  it("names a loaded emitter without a Material instead of drawing a blank canvas", async () => {
    harness.loadAssetDocument.mockResolvedValue(emitter);
    renderPreview(system);
    expect(await screen.findByText("No Material")).toBeTruthy();
    expect(screen.queryByTestId("particle-system-preview-canvas")).toBeNull();
  });

  it("previews a Basic slot and a Particle Graph slot together", async () => {
    harness.loadAssetDocument.mockImplementation(async (kind: string) =>
      kind === "particle-graph" ? graph() : withMaterial,
    );
    renderPreview({ ...system, emitterGuids: ["em-1", "pg-1"] });
    await waitFor(() => expect(harness.services).toHaveLength(1));
    expect(harness.loadAssetDocument).toHaveBeenCalledWith("particle-graph", GRAPH_PATH);
    const [library] = appliedLibraries();
    expect([...library!.emitters.values()].map((entry) => entry.kind)).toEqual([
      "basic",
      "graph",
    ]);
  });

  it("explains a Particle Graph slot that has never validated instead of starting the preview", async () => {
    harness.loadAssetDocument.mockResolvedValue(brokenGraph());
    renderPreview({ ...system, emitterGuids: ["pg-1"] });
    expect(await screen.findByTestId("particle-preview-graph-errors")).toBeTruthy();
    expect(screen.getByText("Graph Has Errors")).toBeTruthy();
    expect(harness.services).toHaveLength(0);
  });

  it("keeps playing a graph's last valid build while its open tab has errors", async () => {
    const payload = { ...system, emitterGuids: ["pg-1"] };
    // Each edit publishes a new list, as the provider does for a new revision.
    harness.openDocuments = [{ ref: { kind: "particle-graph", path: GRAPH_PATH }, content: graph() }];
    const view = renderPreview(payload);
    await waitFor(() => expect(harness.services).toHaveLength(1));

    harness.openDocuments = [{ ref: { kind: "particle-graph", path: GRAPH_PATH }, content: brokenGraph() }];
    view.rerender(
      <ParticleSystemPreview payload={payload as unknown as Record<string, unknown>} />,
    );
    await waitFor(() =>
      expect(screen.getByTestId("particle-preview-notice").textContent).toMatch(
        /^Graph has \d+ errors?\. Preview shows the last valid build\.$/,
      ),
    );
    expect(screen.queryByTestId("particle-preview-graph-errors")).toBeNull();
    // The broken graph never reached the service.
    for (const library of appliedLibraries()) {
      const entry = library.emitters.get("pg-1");
      expect(entry?.kind === "graph" && entry.document.edges.length).toBe(graph().edges.length);
    }

    harness.openDocuments = [{ ref: { kind: "particle-graph", path: GRAPH_PATH }, content: graph(512) }];
    view.rerender(
      <ParticleSystemPreview payload={payload as unknown as Record<string, unknown>} />,
    );
    // Validation clears the notice before the preview effect applies the build.
    await waitFor(() => {
      expect(screen.queryByTestId("particle-preview-notice")).toBeNull();
      const latest = appliedLibraries().at(-1)!.emitters.get("pg-1");
      expect(latest?.kind === "graph" && latest.document.settings.capacity).toBe(512);
    });
  });
});

it("labels its emitters while another Particle System is open", () => {
  const editor = <ParticleSystemEditor payload={{ emitterGuids: ["em-1"] }} onChange={() => {}} />;
  render(<><div>{editor}</div><div data-testid="shown">{editor}</div></>);
  const shown = screen.getByTestId("shown");
  expect(shown.querySelector("label[for]")).toBeTruthy();
  expect(strayReferences(shown)).toEqual([]);
});

it("takes no edit of a read-only Particle System", async () => {
  const onChange = vi.fn();
  const payload = {
    ...createDefaultParticleSystemPayload(), emitterGuids: ["em-1", "em-2"],
  } as unknown as Record<string, unknown>;
  const { readOnly, unreached } = await whatEdits(() => <ParticleSystemEditor payload={payload} onChange={onChange} />, () => onChange.mock.calls.length, ["Preview Skybox", "Move row 1 down", "Remove row 2", "choice: SparksBasic Particle Emitter, assets/Sparks.emitter.hasset", "choice: Local"]);
  expect({ readOnly, unreached }).toEqual({ readOnly: [], unreached: [] });
}, 15_000);
