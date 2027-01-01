import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { TooltipProvider } from "@haptic/ui/components/tooltip";
import { EngineObject } from "@haptic/object-model";
import { useEffect } from "react";
import { EditorToolsProvider, useEditorTools } from "../context/editor-tools-context";
import { EditorUtilityRuntime, UNTRUSTED_EDITOR_UTILITIES_MESSAGE } from "./editor-utility-runtime";
import { RestartToolsButton } from "./restart-tools-button";
import {
  EDITOR_UTILITY_EVENTS,
  EDITOR_UTILITY_LIFECYCLE_EVENT,
  editorUtilityKeptMessage,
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
    openDocuments: [] as Array<{ ref: { kind: string; path?: string }; content?: unknown }>,
    compileEditorUtilityScripts: vi.fn<(options?: { check?: boolean }) => Promise<{ scripts: Array<{ classId: string; source?: string; parentClassId?: string }>; sources: string[]; failures: Map<string, string> }>>(async () => ({ scripts: [{ classId: "Tools" }], sources: [], failures: new Map<string, string>() })),
    registryEpoch: 0,
    documentRevisions: {} as Record<string, number>,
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
    releaseObject = () => {};
    classIds = () => this.loadedClasses;
  },
}));

const { session } = vi.hoisted(() => ({ session: { playing: false, preparing: false, locked: false } }));
vi.mock("../context/play-context", () => ({
  usePlay: () => session,
  usePlayDiagnosticsActions: () => ({ appendLog: trust.appendLog }),
}));
vi.mock("../lib/use-authoring-lock", () => ({ useAuthoringLock: () => ({ readOnly: session.locked, reason: null, revision: 0 }) }));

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
  Object.assign(session, { playing: false, preparing: false, locked: false });
  trust.appendLog.mockClear();
  invokeEvent.mockReset();
  load.mockClear();
  docs.projectName = "Demo";
  docs.projectDocument = {
    settings: { editorUtilityObjects: ["Tools"] },
  };
  docs.openDocuments = [];
  docs.registryEpoch = 0;
  docs.documentRevisions = {};
  docs.compileEditorUtilityScripts.mockReset().mockImplementation(async () => ({ scripts: [{ classId: "Tools" }], sources: [], failures: new Map<string, string>() }));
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
      .mockResolvedValueOnce({ scripts: [{ classId: "PluginTools" }], sources: [], failures: new Map<string, string>() })
      .mockResolvedValueOnce({ scripts: [], sources: [], failures: new Map<string, string>() });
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
    docs.compileEditorUtilityScripts.mockResolvedValueOnce({ scripts: [{ classId: "Tools" }, { classId: "More" }], sources: [], failures: new Map<string, string>() });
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

  describe("Restart Tools", () => {
    beforeEach(() => { vi.useFakeTimers(); });
    afterEach(() => { vi.useRealTimers(); });
    const editor = () => <TooltipProvider><EditorToolsProvider><EditorUtilityRuntime /><RestartToolsButton /><Offered /></EditorToolsProvider></TooltipProvider>;
    /** What More Actions calls, which is open to a second press. */
    let offered: (() => Promise<boolean>) | null = null;
    function Offered() {
      const { restart } = useEditorTools();
      useEffect(() => { offered = restart; });
      return null;
    }
    const button = () => screen.queryByRole("button", { name: /^Restart Tools/ });
    const events = () => invokeEvent.mock.calls.map((call) => call[1]);
    const looks = () => docs.compileEditorUtilityScripts.mock.calls.length;
    const TOOLS = "assets/Tools.class.hasset", HERO = "assets/Hero.class.hasset";
    const asset = (path: string) => ({ path, header: { guid: path, type: "Class", name: path, dependencies: [], payload: {} } });
    /** The tools compiled as they are now, with `source` for the listed one; they come from Tools alone. */
    const compileAs = (source: string) => docs.compileEditorUtilityScripts.mockImplementation(async () => ({ scripts: [{ classId: "Tools", source }], sources: [TOOLS], failures: new Map<string, string>() }));
    const settle = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
    /** Starts the tools with Tools and Hero open. `edit` changes a tab, `save` a file's header; both say how often the tools were compiled for it. */
    async function start(source = "print(1)") {
      compileAs(source);
      const tab = (path: string) => ({ ref: { kind: "graph", path }, content: {} });
      docs.openDocuments = [tab(TOOLS), tab(HERO)];
      docs.assetRegistry.list.mockReturnValue([asset(TOOLS), asset(HERO), asset("assets/Saved.class.hasset")]);
      const view = render(editor());
      await settle(0);
      expect(events()).toContain(EDITOR_UTILITY_EVENTS.startup);
      invokeEvent.mockClear();
      const after = async (change: () => void) => {
        const before = looks();
        change();
        view.rerender(editor());
        await settle(5000);
        return looks() - before;
      };
      const edit = (path: string, next?: string) => after(() => {
        if (next !== undefined) compileAs(next);
        docs.openDocuments = docs.openDocuments.map((doc) => doc.ref.path === path ? { ...doc, content: {} } : doc);
        docs.documentRevisions = { graph: (docs.documentRevisions.graph ?? 0) + 1 };
      });
      const save = (path: string) => after(() => {
        // The registry puts a saved asset last.
        docs.assetRegistry.list.mockReturnValue([...docs.assetRegistry.list().filter((entry) => (entry as { path: string }).path !== path), asset(path)]);
        docs.registryEpoch += 1;
      });
      return { view, edit, save };
    }

    it("is offered once a running tool's code differs from what runs, restarts nothing by itself, and restarts every tool when pressed", async () => {
      const { edit } = await start();
      expect(button()).toBeNull();
      // An edit that leaves the code as it is, such as a moved node, changes no tool.
      expect(await edit(TOOLS, "print(1)")).toBe(1);
      expect(button()).toBeNull();
      await edit(TOOLS, "print(2)");
      expect(button()).toBeTruthy();
      expect(events()).toEqual([]);
      expect(hostServices).toHaveLength(1);
      fireEvent.click(button()!);
      await settle(0);
      expect(events()).toEqual([EDITOR_UTILITY_EVENTS.shutdown, EDITOR_UTILITY_EVENTS.beginPlay, EDITOR_UTILITY_EVENTS.startup]);
      expect(hostServices).toHaveLength(2);
      expect(button()).toBeNull();
      // The new version is what runs now, so going back to the old one is a change again.
      await edit(TOOLS, "print(1)");
      expect(button()).toBeTruthy();
    });

    it("compiles no tool for an edit or a save of a file they do not come from", async () => {
      const { edit, save } = await start();
      expect([await edit(HERO), await edit(HERO), await save("assets/Saved.class.hasset"), await save(HERO)]).toEqual([0, 0, 0, 0]);
      expect(await edit(TOOLS)).toBe(1);
      // Looked at once, it is not looked at again for the next edit of something else.
      expect(await edit(HERO)).toBe(0);
    });

    it.each(["compile", "load"] as const)("looks again at tools whose %s fails only once a file of theirs changes", async (what) => {
      // Several waits: React draws, and so starts the next look, only between them.
      const rest = async () => { for (let wait = 0; wait < 6; wait += 1) await settle(1000); };
      const { view } = await start();
      view.unmount();
      docs.compileEditorUtilityScripts.mockClear();
      if (what === "compile") docs.compileEditorUtilityScripts.mockImplementation(async () => { throw new Error("broken"); });
      else load.mockRejectedValueOnce(new Error("broken"));
      const again = render(editor());
      await rest();
      expect(looks()).toBe(1);
      expect(trust.appendLog).toHaveBeenCalledWith("Editor utility scripts could not start: broken");
      const edit = async (path: string) => {
        docs.openDocuments = docs.openDocuments.map((doc) => doc.ref.path === path ? { ...doc, content: {} } : doc);
        docs.documentRevisions = { graph: (docs.documentRevisions.graph ?? 0) + 1 };
        again.rerender(editor());
        await rest();
        return looks();
      };
      // What a compile that failed read is not known, so another file's edit counts once as well.
      const other = what === "compile" ? 2 : 1;
      expect(await edit(HERO)).toBe(other);
      expect(await edit(TOOLS)).toBe(other + 1);
    });

    it("is offered when only a closed Code tool's .ts was written, which the registry notes in the entry it keeps", async () => {
      const { view } = await start();
      const code = { path: "assets/Coded.code.hasset", mtime: 1, header: { guid: "coded", type: "Code", name: "Coded", dependencies: [], payload: {} } };
      view.unmount();
      const list = [code];
      docs.assetRegistry.list.mockReturnValue(list);
      docs.compileEditorUtilityScripts.mockImplementation(async () => ({ scripts: [{ classId: "Tools", source: "print(1)" }], sources: ["coded"], failures: new Map<string, string>() }));
      const again = render(editor());
      await settle(0);
      expect(button()).toBeNull();
      code.mtime = 2;
      docs.registryEpoch += 1;
      docs.compileEditorUtilityScripts.mockImplementation(async () => ({ scripts: [{ classId: "Tools", source: "print(2)" }], sources: ["coded"], failures: new Map<string, string>() }));
      again.rerender(editor());
      await settle(1000);
      expect(button()).toBeTruthy();
    });

    it("compares the tools by their id, whatever order they compile in", async () => {
      const both = (order: string[]) => docs.compileEditorUtilityScripts.mockImplementation(async () => ({ scripts: order.map((classId) => ({ classId, source: classId })), sources: [TOOLS], failures: new Map<string, string>() }));
      docs.projectDocument = { settings: { editorUtilityObjects: ["Tools", "More"] } };
      const { view } = await start();
      view.unmount();
      both(["Tools", "More"]);
      const again = render(editor());
      await settle(0);
      both(["More", "Tools"]);
      docs.openDocuments = docs.openDocuments.map((doc) => doc.ref.path === TOOLS ? { ...doc, content: {} } : doc);
      docs.documentRevisions = { graph: 99 };
      again.rerender(editor());
      const before = looks();
      await settle(1000);
      expect([looks() - before, button()]).toEqual([1, null]);
    });

    describe("with a tool that does not compile any more", () => {
      const calls = () => invokeEvent.mock.calls.map(([classId, event]) => `${classId} ${event}`);
      const compile = (scripts: Record<string, string>, broken: Record<string, string> = {}) => docs.compileEditorUtilityScripts.mockImplementation(async () => ({
        scripts: Object.entries(scripts).map(([classId, source]) => ({ classId, source })), sources: [TOOLS], failures: new Map(Object.entries(broken)),
      }));
      const START = [EDITOR_UTILITY_EVENTS.beginPlay, EDITOR_UTILITY_EVENTS.startup];
      /** Tools and More run; `edit` changes Tools. */
      async function both(compiled: () => unknown = () => compile({ Tools: "1", More: "1" })) {
        docs.projectDocument = { settings: { editorUtilityObjects: ["Tools", "More"] } };
        const first = await start();
        first.view.unmount();
        compiled();
        const view = render(editor());
        await settle(0);
        invokeEvent.mockClear();
        trust.appendLog.mockClear();
        const edit = async () => {
          docs.openDocuments = docs.openDocuments.map((doc) => doc.ref.path === TOOLS ? { ...doc, content: {} } : doc);
          docs.documentRevisions = { graph: (docs.documentRevisions.graph ?? 0) + 1 };
          view.rerender(editor());
          await settle(1000);
        };
        const press = async () => { fireEvent.click(button()!); await settle(0); };
        return { edit, press };
      }

      it("restarts the others and leaves it running as it is, and says so", async () => {
        const { edit, press } = await both();
        compile({ More: "2" }, { Tools: "Unexpected token" });
        await edit();
        await press();
        expect(calls()).toEqual([`More ${EDITOR_UTILITY_EVENTS.shutdown}`, ...START.map((event) => `More ${event}`)]);
        expect(trust.appendLog.mock.calls.flat()).toEqual([editorUtilityKeptMessage("Tools"), "Tools does not compile: Unexpected token"]);
        expect(button()).toBeNull();
        // It hears the editor as before, and restarts once it compiles.
        invokeEvent.mockClear();
        act(() => { window.dispatchEvent(new CustomEvent(EDITOR_UTILITY_LIFECYCLE_EVENT, { detail: { event: EDITOR_UTILITY_EVENTS.sceneSaved } })); });
        expect(calls().sort()).toEqual([`More ${EDITOR_UTILITY_EVENTS.sceneSaved}`, `Tools ${EDITOR_UTILITY_EVENTS.sceneSaved}`]);
        invokeEvent.mockClear();
        compile({ Tools: "3", More: "2" });
        await edit();
        await press();
        expect(calls().filter((call) => call.startsWith("Tools"))).toEqual([EDITOR_UTILITY_EVENTS.shutdown, ...START].map((event) => `Tools ${event}`));
      });

      it("leaves a graph tool with errors running too, though its graph still gives a script", async () => {
        const { edit, press } = await both();
        compile({ Tools: "2", More: "2" }, { Tools: "Gone is no function" });
        await edit();
        docs.compileEditorUtilityScripts.mockClear();
        await press();
        // Only what starts is checked: looking for a change compiles alone.
        expect(docs.compileEditorUtilityScripts.mock.calls).toEqual([[{ check: true }]]);
        expect(calls()).toEqual([`More ${EDITOR_UTILITY_EVENTS.shutdown}`, ...START.map((event) => `More ${event}`)]);
        expect(trust.appendLog.mock.calls.flat()).toEqual([editorUtilityKeptMessage("Tools"), "Tools does not compile: Gone is no function"]);
        expect(button()).toBeNull();
      });

      it("is offered again once a tool it left off compiles, though the repair changed no code", async () => {
        docs.projectDocument = { settings: { editorUtilityObjects: ["Tools", "More"] } };
        const first = await start();
        first.view.unmount();
        // Its graph gives the same script with the error and without it.
        compile({ Tools: "1", More: "1" }, { Tools: "Gone is no function" });
        const view = render(editor());
        await settle(0);
        expect(trust.appendLog).toHaveBeenCalledWith(editorUtilityNotStartedMessage("Tools"));
        invokeEvent.mockClear();
        const edit = async () => {
          docs.openDocuments = docs.openDocuments.map((doc) => doc.ref.path === TOOLS ? { ...doc, content: {} } : doc);
          docs.documentRevisions = { graph: (docs.documentRevisions.graph ?? 0) + 1 };
          view.rerender(editor());
          await settle(1000);
        };
        await edit();
        expect(button()).toBeNull();
        compile({ Tools: "1", More: "1" });
        await edit();
        fireEvent.click(button()!);
        await settle(0);
        expect(calls().filter((call) => call.startsWith("Tools"))).toEqual(START.map((event) => `Tools ${event}`));
        expect(button()).toBeNull();
      });

      it("is offered for a tool it kept running once the code that failed compiles as it is, and not when it runs that code", async () => {
        const { edit, press } = await both();
        compile({ Tools: "2", More: "1" }, { Tools: "Gone is no function" });
        await edit();
        await press();
        expect(button()).toBeNull();
        // Undone: Tools still runs this.
        compile({ Tools: "1", More: "1" });
        await edit();
        expect(button()).toBeNull();
        compile({ Tools: "2", More: "1" });
        await edit();
        expect(button()).toBeTruthy();
      });

      it("keeps a tool running whose parent has errors, though its own code has none", async () => {
        const { edit, press } = await both();
        docs.compileEditorUtilityScripts.mockImplementation(async () => ({
          scripts: [{ classId: "Base", source: "2" }, { classId: "Tools", source: "2", parentClassId: "Base" }, { classId: "More", source: "2" }],
          sources: [TOOLS], failures: new Map([["Base", "Gone is no function"]]),
        }));
        await edit();
        await press();
        expect(calls()).toEqual([`More ${EDITOR_UTILITY_EVENTS.shutdown}`, ...START.map((event) => `More ${event}`)]);
        expect(trust.appendLog.mock.calls.flat()).toEqual([editorUtilityKeptMessage("Tools"), "Base does not compile: Gone is no function"]);
      });

      it("is not offered again beside a graph library with errors while nothing differs from what runs", async () => {
        // As a graph's errors, which only a compile that checks for them tells.
        const library = (source: string, faulty = false) => docs.compileEditorUtilityScripts.mockImplementation(async (options) => ({
          scripts: [{ classId: "Library", source }, { classId: "Tools", source: "1" }, { classId: "More", source: "1" }],
          sources: [TOOLS], failures: new Map(faulty && options?.check ? [["Library", "Gone is no function"]] : []),
        }));
        const { edit, press } = await both(() => library("1"));
        library("2", true);
        await edit();
        await press();
        expect(trust.appendLog.mock.calls.flat()).toEqual(["Library does not compile: Gone is no function"]);
        expect(button()).toBeNull();
        // An edit of a tool taken back before the look.
        await edit();
        expect(button()).toBeNull();
        // The library as the tools still run it.
        library("1");
        await edit();
        expect(button()).toBeNull();
        library("3");
        await edit();
        expect(button()).toBeTruthy();
      });

      it("starts each tool once when it is chosen again while it restarts them", async () => {
        const { edit } = await both();
        compile({ Tools: "2", More: "2" });
        await edit();
        const restart = offered!;
        const results = await act(async () => Promise.all([restart(), restart()]));
        expect(results).toEqual([true, false]);
        for (const classId of ["Tools", "More"]) expect(calls().filter((call) => call.startsWith(classId))).toEqual([EDITOR_UTILITY_EVENTS.shutdown, ...START].map((event) => `${classId} ${event}`));
      });

      it("shuts nothing down when nothing compiles, or when the new code does not load", async () => {
        const { edit, press } = await both();
        compile({}, { Tools: "a", More: "b" });
        await edit();
        await press();
        expect(calls()).toEqual([]);
        expect(trust.appendLog).toHaveBeenCalledWith(editorUtilityKeptMessage("More"));
        compile({ Tools: "4", More: "4" });
        await edit();
        load.mockRejectedValueOnce(new Error("Unexpected end of input"));
        await press();
        expect(calls()).toEqual([]);
        expect(trust.appendLog).toHaveBeenCalledWith("Editor tools were not restarted and run on as they were: Unexpected end of input");
        expect(button()).toBeTruthy();
      });
    });

    it("says on the button that the tools start afresh", async () => {
      const { edit } = await start();
      await edit(TOOLS, "print(2)");
      expect(document.getElementById(button()!.getAttribute("aria-describedby")!)!.textContent).toContain("What they keep in memory is lost.");
      fireEvent.focus(button()!);
      await settle(1000);
      // Under the label, not beside it.
      expect(document.querySelector("[data-slot=tooltip-content]")!.className).toContain("flex-col");
      expect(document.querySelector("[data-slot=tooltip-content]")!.textContent).toContain("What they keep in memory is lost.");
    });

    it("looks at an edit made while it compiles for the one before", async () => {
      const { view } = await start();
      let finish!: (compiled: { scripts: Array<{ classId: string; source: string }>; sources: string[]; failures: Map<string, string> }) => void;
      docs.compileEditorUtilityScripts.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
      const touch = async () => {
        docs.openDocuments = docs.openDocuments.map((doc) => doc.ref.path === TOOLS ? { ...doc, content: {} } : doc);
        docs.documentRevisions = { graph: (docs.documentRevisions.graph ?? 0) + 1 };
        view.rerender(editor());
        await settle(600);
      };
      await touch();
      const started = looks();
      compileAs("print(3)");
      await touch();
      expect(looks()).toBe(started);
      await act(async () => { finish({ scripts: [{ classId: "Tools", source: "print(1)" }], sources: [TOOLS], failures: new Map<string, string>() }); });
      await settle(600);
      expect(looks()).toBe(started + 1);
      expect(button()).toBeTruthy();
    });

    it.each(["playing", "preparing", "locked"] as const)("is neither offered nor looked for while the editor is %s, and comes back after", async (state) => {
      const { view, edit } = await start();
      await edit(TOOLS, "print(2)");
      expect(button()).toBeTruthy();
      // Play starts with the offer standing: a tool restarted now could not edit the project.
      session[state] = true;
      view.rerender(editor());
      expect(button()).toBeNull();
      expect(await edit(TOOLS, "print(3)")).toBe(0);
      expect(button()).toBeNull();
      session[state] = false;
      view.rerender(editor());
      expect(button()).toBeTruthy();
      // The edit made meanwhile is looked at now.
      const before = looks();
      await settle(600);
      expect(looks()).toBe(before + 1);
    });

    it("goes away when the change is undone", async () => {
      const { edit } = await start();
      await edit(TOOLS, "print(2)");
      expect(button()).toBeTruthy();
      await edit(TOOLS, "print(1)");
      expect(button()).toBeNull();
      expect(events()).toEqual([]);
    });

    it("is offered when a listed tool that did not compile compiles now, and when its missing Class comes", async () => {
      docs.projectDocument = { settings: { editorUtilityObjects: ["Tools", "Broken"] } };
      const { view } = await start();
      expect(trust.appendLog).toHaveBeenCalledWith(editorUtilityNotStartedMessage("Broken"));
      docs.compileEditorUtilityScripts.mockImplementation(async () => ({ scripts: [{ classId: "Tools", source: "print(1)" }, { classId: "Broken", source: "" }], sources: [TOOLS], failures: new Map<string, string>() }));
      docs.assetRegistry.list.mockReturnValue([...docs.assetRegistry.list(), asset("assets/Broken.class.hasset")]);
      docs.registryEpoch += 1;
      view.rerender(editor());
      await settle(600);
      expect(button()).toBeTruthy();
    });

    it("looks at nothing while no tool is listed or the project is not trusted", async () => {
      for (const [trusted, list] of [[true, []], [false, ["Tools"]]] as const) {
        trust.trusted = trusted;
        docs.projectDocument = { settings: { editorUtilityObjects: [...list] } };
        const view = render(editor());
        await settle(5000);
        const before = looks();
        docs.documentRevisions = { graph: before + 1 };
        view.rerender(editor());
        await settle(5000);
        expect(looks()).toBe(before);
        expect(button()).toBeNull();
        view.unmount();
      }
    });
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
