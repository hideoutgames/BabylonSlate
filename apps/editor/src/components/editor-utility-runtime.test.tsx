import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, waitFor } from "@testing-library/react";
import { EngineObject } from "@haptic/object-model";
import { EditorUtilityRuntime, UNTRUSTED_EDITOR_UTILITIES_MESSAGE } from "./editor-utility-runtime";
import {
  EDITOR_UTILITY_EVENTS,
  EDITOR_UTILITY_LIFECYCLE_EVENT,
  editorUtilityNotStartedMessage,
} from "../lib/editor-utility-scripts";

const { invokeEvent, load, hostServices, docs, trust } = vi.hoisted(() => ({
  trust: { trusted: true, appendLog: vi.fn() },
  invokeEvent: vi.fn(),
  load: vi.fn(async () => {}),
  hostServices: [] as Array<{ delay(seconds: number): PromiseLike<void>; getAssetCatalog?: () => { getAssetsByPath(folder: string, recursive: boolean): Array<{ Path: string }> } | null }>,
  docs: {
    projectName: "Demo" as string | null,
    projectGuid: "project-guid",
    extensionService: {
      projectTrustKey: (guid: string) => `key:${guid}`,
      createdHere: () => false,
      forgetCreatedProject: () => {},
      revokeTrust: () => {},
      clearRevocation: () => {},
    },
    projectDocument: {
      settings: { editorUtilityObjects: ["Tools"] },
    } as { settings: { editorUtilityObjects: string[] } } | null,
    openDocuments: [] as Array<{ ref: { kind: string } }>,
    compileEditorUtilityScripts: vi.fn(async () => [{ classId: "Tools" }]),
    pluginDescriptors: [] as Array<{
      pluginGuid: string;
      settings: { editorUtilityObjects: string[]; enabledByDefault: boolean };
    }>,
    assetRegistry: {
      getRoot: vi.fn<(rootId: string) => object | undefined>(() => undefined),
      generation: 1,
      list: vi.fn(() => [] as unknown[]),
      listRoots: () => [{ id: "project" }],
      folderTree: () => ({ name: "assets", path: "assets", children: [], assets: [] }),
    },
  },
}));

vi.mock("@haptic/runtime", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@haptic/runtime")>()),
  ScriptHost: class {
    constructor(services: (typeof hostServices)[number]) {
      hostServices.push(services);
    }
    private loadedClasses: string[] = [];
    load = async (script: { classId: string }) => {
      this.loadedClasses.push(script.classId);
      await load();
    };
    invokeEvent = invokeEvent;
    classIds = () => this.loadedClasses;
  },
}));

vi.mock("../context/play-context", () => ({
  usePlayDiagnosticsActions: () => ({ appendLog: trust.appendLog }),
}));

vi.mock("../context/document-context", async () => (await import("../testing/document-context-mock")).documentContextMock(() => docs));

vi.mock("../context/app-settings-context", async () => {
  const { defaultEngineSettings } = await import("@haptic/vfs");
  return {
    useAppSettings: () => ({
      settings: { ...defaultEngineSettings(), trustedProjects: trust.trusted ? ["key:project-guid"] : [] },
      version: 1,
      hydrated: true,
      updateSettings: async () => {},
      updateDebuggerDefaults: async () => {},
    }),
  };
});

afterEach(() => {
  cleanup();
  trust.trusted = true;
  trust.appendLog.mockClear();
  invokeEvent.mockReset();
  load.mockClear();
  docs.projectName = "Demo";
  docs.projectDocument = {
    settings: { editorUtilityObjects: ["Tools"] },
  };
  docs.openDocuments = [];
  docs.compileEditorUtilityScripts.mockClear();
  docs.pluginDescriptors = [];
  docs.assetRegistry.getRoot.mockReset();
  docs.assetRegistry.list.mockReset().mockReturnValue([]);
  docs.assetRegistry.generation = 1;
  hostServices.length = 0;
});

describe("EditorUtilityRuntime", () => {
  it("runs no Editor Utility graph in an untrusted project and says why in the Output Log", async () => {
    trust.trusted = false;
    render(<EditorUtilityRuntime />);
    await act(async () => { await Promise.resolve(); });
    expect(docs.compileEditorUtilityScripts).not.toHaveBeenCalled();
    expect(load).not.toHaveBeenCalled();
    expect(invokeEvent).not.toHaveBeenCalled();
    expect(hostServices).toHaveLength(0);
    expect(trust.appendLog).toHaveBeenCalledWith(UNTRUSTED_EDITOR_UTILITIES_MESSAGE);
    expect(UNTRUSTED_EDITOR_UTILITIES_MESSAGE).toContain("Trust This Project");
    // Lifecycle events reach no host either.
    act(() => {
      window.dispatchEvent(new CustomEvent(EDITOR_UTILITY_LIFECYCLE_EVENT, { detail: { event: EDITOR_UTILITY_EVENTS.sceneSaved } }));
    });
    expect(invokeEvent).not.toHaveBeenCalled();
  });

  it("starts the registered utilities once the project is trusted", async () => {
    trust.trusted = false;
    const view = render(<EditorUtilityRuntime />);
    expect(invokeEvent).not.toHaveBeenCalled();
    trust.trusted = true;
    view.rerender(<EditorUtilityRuntime />);
    await waitFor(() => expect(invokeEvent).toHaveBeenCalledWith("Tools", EDITOR_UTILITY_EVENTS.startup, expect.any(EngineObject)));
  });

  it("says in the Output Log which listed class did not start because it is missing or did not compile, and starts the rest", async () => {
    docs.projectDocument = { settings: { editorUtilityObjects: ["Tools", "Broken", "EditorUtilityObject"] } };
    render(<EditorUtilityRuntime />);
    await waitFor(() => expect(invokeEvent).toHaveBeenCalledWith("Tools", EDITOR_UTILITY_EVENTS.startup, expect.any(EngineObject)));
    // The engine's own class has no script to run, so nothing is wrong with it.
    expect(trust.appendLog.mock.calls).toEqual([[editorUtilityNotStartedMessage("Broken")]]);
    expect(editorUtilityNotStartedMessage("Broken")).toContain("Broken did not start");
  });

  it("stays quiet in an untrusted project with no registered utilities", async () => {
    trust.trusted = false;
    docs.projectDocument = { settings: { editorUtilityObjects: [] } };
    render(<EditorUtilityRuntime />);
    expect(trust.appendLog).not.toHaveBeenCalled();
  });

  it("shuts down plugin utilities when their root becomes blocked despite staying enabled", async () => {
    docs.projectDocument = { settings: { editorUtilityObjects: [] } };
    docs.compileEditorUtilityScripts
      .mockResolvedValueOnce([{ classId: "PluginTools" }])
      .mockResolvedValueOnce([]);
    docs.pluginDescriptors = [
      {
        pluginGuid: "tools",
        settings: {
          enabledByDefault: true,
          editorUtilityObjects: ["PluginTools"],
        },
      },
    ];
    docs.assetRegistry.getRoot.mockImplementation((rootId) =>
      rootId === "plugin:tools" ? {} : undefined,
    );
    const view = render(<EditorUtilityRuntime />);
    await waitFor(() =>
      expect(invokeEvent).toHaveBeenCalledWith(
        "PluginTools",
        EDITOR_UTILITY_EVENTS.startup, expect.any(EngineObject),
      ),
    );
    invokeEvent.mockClear();

    docs.assetRegistry.getRoot.mockReturnValue(undefined);
    view.rerender(<EditorUtilityRuntime />);

    await waitFor(() =>
      expect(invokeEvent).toHaveBeenCalledWith(
        "PluginTools",
        EDITOR_UTILITY_EVENTS.shutdown, expect.any(EngineObject),
      ),
    );
    expect(invokeEvent).not.toHaveBeenCalledWith(
      "PluginTools",
      EDITOR_UTILITY_EVENTS.startup, expect.any(EngineObject),
    );
    expect(docs.compileEditorUtilityScripts).toHaveBeenCalledTimes(2);
  });

  it("lets editor utility graphs query the live registry, rebuilt after the registry changes", async () => {
    const asset = (name: string) => ({
      rootId: "project",
      path: `assets/${name}.texture.hasset`,
      header: { guid: `guid-${name}`, name, type: "Texture", dependencies: [], engineVersion: "0", mode: "thin", parentClass: null, payload: {}, chunks: [], version: 1 },
    });
    docs.assetRegistry.list.mockReturnValue([asset("A")]);
    render(<EditorUtilityRuntime />);
    await waitFor(() => expect(hostServices).toHaveLength(1));
    const catalog = () => hostServices[0]!.getAssetCatalog!()!;
    expect(catalog().getAssetsByPath("assets", false).map((entry) => entry.Path)).toEqual(["assets/A.texture.hasset"]);
    docs.assetRegistry.list.mockReturnValue([asset("A"), asset("B")]);
    docs.assetRegistry.generation = 2;
    expect(catalog().getAssetsByPath("assets", false).map((entry) => entry.Path)).toEqual([
      "assets/A.texture.hasset",
      "assets/B.texture.hasset",
    ]);
  });

  it("boots On Editor Startup then On Scene Open when a scene tab is already open", async () => {
    docs.openDocuments = [{ ref: { kind: "scene" } }];
    render(<EditorUtilityRuntime />);
    await waitFor(() => {
      expect(invokeEvent.mock.calls.map((call) => call[1])).toEqual([
        EDITOR_UTILITY_EVENTS.beginPlay,
        EDITOR_UTILITY_EVENTS.startup,
        EDITOR_UTILITY_EVENTS.sceneOpen,
      ]);
    });
  });

  it("runs every event of a utility on the one object it started with", async () => {
    render(<EditorUtilityRuntime />);
    await waitFor(() => expect(invokeEvent).toHaveBeenCalledWith("Tools", EDITOR_UTILITY_EVENTS.startup, expect.any(EngineObject)));
    act(() => {
      window.dispatchEvent(new CustomEvent(EDITOR_UTILITY_LIFECYCLE_EVENT, { detail: { event: EDITOR_UTILITY_EVENTS.sceneSaved } }));
      window.dispatchEvent(new CustomEvent(EDITOR_UTILITY_LIFECYCLE_EVENT, { detail: { event: EDITOR_UTILITY_EVENTS.sceneSaved } }));
    });
    // Its variables live on that object, so each event sees what the last one wrote.
    const calls = invokeEvent.mock.calls as Array<[string, string, EngineObject]>;
    expect(calls.map(([classId, event]) => [classId, event])).toEqual([
      ["Tools", EDITOR_UTILITY_EVENTS.beginPlay],
      ["Tools", EDITOR_UTILITY_EVENTS.startup],
      ["Tools", EDITOR_UTILITY_EVENTS.sceneSaved],
      ["Tools", EDITOR_UTILITY_EVENTS.sceneSaved],
    ]);
    expect(new Set(calls.map(([, , self]) => self)).size).toBe(1);
  });

  it("fires On Editor Shutdown when the host unmounts after start", async () => {
    const view = render(<EditorUtilityRuntime />);
    await waitFor(() => {
      expect(invokeEvent).toHaveBeenCalledWith(
        "Tools",
        EDITOR_UTILITY_EVENTS.startup, expect.any(EngineObject),
      );
    });
    invokeEvent.mockClear();
    view.unmount();
    expect(invokeEvent).toHaveBeenCalledWith(
      "Tools",
      EDITOR_UTILITY_EVENTS.shutdown, expect.any(EngineObject),
    );
  });

  it.each([
    ["the project closes", () => { window.dispatchEvent(new CustomEvent(EDITOR_UTILITY_LIFECYCLE_EVENT, { detail: { event: EDITOR_UTILITY_EVENTS.shutdown } })); }],
    ["the utilities restart", (view: ReturnType<typeof render>) => { view.unmount(); }],
  ])("drops a graph's waiting Delays when %s", async (_when, stop) => {
    const view = render(<EditorUtilityRuntime />);
    await waitFor(() => expect(hostServices).toHaveLength(1));
    await waitFor(() => expect(invokeEvent).toHaveBeenCalledWith("Tools", EDITOR_UTILITY_EVENTS.startup, expect.any(EngineObject)));
    vi.useFakeTimers();
    try {
      const { delay } = hostServices[0]!;
      const resumed: string[] = [];
      void delay(1).then(() => { resumed.push("before"); });
      await vi.advanceTimersByTimeAsync(1000);
      expect(resumed).toEqual(["before"]);
      void delay(1).then(() => { resumed.push("waiting"); });
      // On Editor Shutdown is a graph's last chance to run: a Delay in it does not carry on either.
      invokeEvent.mockImplementation((_classId: string, event: string) => {
        if (event === EDITOR_UTILITY_EVENTS.shutdown) void delay(1).then(() => { resumed.push("in shutdown"); });
      });
      stop(view);
      expect(invokeEvent).toHaveBeenLastCalledWith("Tools", EDITOR_UTILITY_EVENTS.shutdown, expect.any(EngineObject));
      void delay(0).then(() => { resumed.push("after"); });
      await vi.advanceTimersByTimeAsync(5000);
      expect(resumed).toEqual(["before"]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("stops loading an unmounted host's remaining scripts", async () => {
    let finishFirst!: () => void;
    load.mockImplementationOnce(() => new Promise<void>((resolve) => { finishFirst = resolve; }));
    docs.compileEditorUtilityScripts.mockResolvedValueOnce([{ classId: "Tools" }, { classId: "More" }]);
    const view = render(<EditorUtilityRuntime />);
    await waitFor(() => expect(load).toHaveBeenCalledTimes(1));
    view.unmount();
    await act(async () => { finishFirst(); });
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("does not reboot when project settings identity changes with the same list", async () => {
    const view = render(<EditorUtilityRuntime />);
    await waitFor(() => {
      expect(invokeEvent).toHaveBeenCalledWith(
        "Tools",
        EDITOR_UTILITY_EVENTS.startup, expect.any(EngineObject),
      );
    });
    const loads = docs.compileEditorUtilityScripts.mock.calls.length;
    invokeEvent.mockClear();
    docs.projectDocument = {
      settings: { editorUtilityObjects: ["Tools"] },
    };
    await act(async () => {
      view.rerender(<EditorUtilityRuntime />);
    });
    expect(docs.compileEditorUtilityScripts).toHaveBeenCalledTimes(loads);
    expect(invokeEvent).not.toHaveBeenCalled();
  });

  it("re-fires startup after the Project Settings list changes", async () => {
    const view = render(<EditorUtilityRuntime />);
    await waitFor(() => {
      expect(invokeEvent).toHaveBeenCalledWith(
        "Tools",
        EDITOR_UTILITY_EVENTS.startup, expect.any(EngineObject),
      );
    });
    invokeEvent.mockClear();
    docs.projectDocument = {
      settings: { editorUtilityObjects: ["Tools", "More"] },
    };
    view.rerender(<EditorUtilityRuntime />);
    await waitFor(() => {
      expect(invokeEvent.mock.calls.map((call) => call[1])).toEqual([
        EDITOR_UTILITY_EVENTS.shutdown,
        EDITOR_UTILITY_EVENTS.beginPlay,
        EDITOR_UTILITY_EVENTS.startup,
      ]);
    });
  });

  it("does not fire On Editor Shutdown twice when project close already did", async () => {
    const view = render(<EditorUtilityRuntime />);
    await waitFor(() => {
      expect(invokeEvent).toHaveBeenCalledWith(
        "Tools",
        EDITOR_UTILITY_EVENTS.startup, expect.any(EngineObject),
      );
    });
    window.dispatchEvent(
      new CustomEvent(EDITOR_UTILITY_LIFECYCLE_EVENT, {
        detail: { event: EDITOR_UTILITY_EVENTS.shutdown },
      }),
    );
    expect(invokeEvent).toHaveBeenCalledWith(
      "Tools",
      EDITOR_UTILITY_EVENTS.shutdown, expect.any(EngineObject),
    );
    invokeEvent.mockClear();
    view.unmount();
    expect(invokeEvent).not.toHaveBeenCalled();
  });

  it("does not reboot for a disabled plugin's editor utility objects", async () => {
    const view = render(<EditorUtilityRuntime />);
    await waitFor(() => {
      expect(invokeEvent).toHaveBeenCalledWith(
        "Tools",
        EDITOR_UTILITY_EVENTS.startup, expect.any(EngineObject),
      );
    });
    const loads = docs.compileEditorUtilityScripts.mock.calls.length;
    invokeEvent.mockClear();
    docs.pluginDescriptors = [
      {
        pluginGuid: "off",
        settings: {
          editorUtilityObjects: ["PackTools"],
          enabledByDefault: false,
        },
      },
    ];
    await act(async () => {
      view.rerender(<EditorUtilityRuntime />);
    });
    expect(docs.compileEditorUtilityScripts).toHaveBeenCalledTimes(loads);
    expect(invokeEvent).not.toHaveBeenCalled();
  });
});
