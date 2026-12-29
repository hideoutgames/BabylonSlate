import { useEffect, useState, type ComponentProps } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, waitFor, within } from "@testing-library/react";
import { dispatchPointerEvent, stubPointerCapture } from "@haptic/editor-kit/test-support/pointer-events";
import { applyScalabilityPatch, defaultScalabilitySettings, qualityPresetPatch, qualitySettingPatch } from "@haptic/core";
import { defaultEngineSettings, ElectronAppSettingsStore, type EngineSettings } from "@haptic/vfs";
import { MemoryAppSettingsStore } from "@haptic/vfs/test-support/memory-app-settings";
import { getAddNodeHistory, GraphEditor, type GraphDocument } from "@haptic/graph-ui";
import { TagProvider } from "@haptic/editor-kit";
import { EngineSettingsForm } from "./engine-settings-form";
import { ViewportZoomControls } from "./viewport-zoom-controls";
import { AppSettingsProvider, useAppSettings } from "../context/app-settings-context";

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

vi.mock("../context/document-context", async () => (await import("../testing/document-context-mock")).documentContextMock(() => ({
  assetRegistry: { list: () => [] },
  openDocuments: [],
})));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("EngineSettingsForm Reset", () => {
  /** The form over a device that stores its settings in a file, as Engine Settings saves them. */
  function DeviceSettings({ store, categoryId }: { store: ElectronAppSettingsStore; categoryId: ComponentProps<typeof EngineSettingsForm>["categoryId"] }) {
    const [settings, setSettings] = useState<EngineSettings | null>(null);
    useEffect(() => void store.load().then(setSettings), [store]);
    return settings && <EngineSettingsForm settings={settings} categoryId={categoryId}
      onChange={async (patch) => setSettings(await store.update((next) => void Object.assign(next, patch)))} />;
  }
  function device(stored: object) {
    let file: string | null = JSON.stringify(stored);
    const store = new ElectronAppSettingsStore({ readSettings: async () => file, writeSettings: async (json) => { file = json; } });
    return { store, stored: () => JSON.parse(file!) as unknown };
  }

  it.each([
    ["interface", "Compact Mode", { compactMode: false, debugMode: true }, { debugMode: true }],
    ["focus", "Scene — Design", { focusKeepPanels: { scene: [], graph: [] } }, { focusKeepPanels: { graph: [] } }],
    ["debugger", "Pause on Play", { debuggerDefaults: { pauseOnPlay: true, keepSimulationChanges: true } }, { debuggerDefaults: { keepSimulationChanges: true } }],
    ["debugger", "Play Toolbar", { debuggerDefaults: { playToolbar: false, pauseOnPlay: true } }, { debuggerDefaults: { pauseOnPlay: true } }],
    ["debugger", "Keep Simulation Changes", { debuggerDefaults: { keepSimulationChanges: true } }, {}],
    ["scalability", "Water Quality",
      { scalability: { quality: { water: { profile: "low", preset: "low" }, textures: { profile: "ultra", preset: "ultra" } } } },
      { scalability: { quality: { textures: { profile: "ultra", preset: "ultra" } } } }],
    ["scalability", "Overall Quality", { scalability: { quality: { water: { profile: "low", preset: "low" } }, shadows: { profile: "low", preset: "low" } } }, {}],
    ["viewport", "Texture Budget (MiB)", { editorTextureByteBudget: 1024 ** 3, editorPostProcessing: true }, { editorPostProcessing: true }],
    // The last changed field of a group takes the group back to its level, or to the default one.
    ["scalability", "Texture Anisotropy", { scalability: { quality: { textures: { profile: "low", preset: "custom", anisotropy: 2 } } } },
      { scalability: { quality: { textures: { profile: "low", preset: "low" } } } }],
    ["scalability", "Texture Anisotropy", { scalability: { quality: { textures: { profile: "medium", preset: "custom", anisotropy: 2 } } } }, {}],
    ["scalability", "Shadow Cascades", { scalability: { shadows: { profile: "medium", preset: "custom", cascades: 2 } } }, {}],
  ] as const)("on the %s page forgets %s, so it follows later defaults", async (categoryId, name, before, after) => {
    const { store, stored } = device(before);
    const view = render(<DeviceSettings store={store} categoryId={categoryId} />);
    fireEvent.click(await view.findByRole("button", { name: `Reset ${name}` }));
    await waitFor(() => expect(view.queryByRole("button", { name: `Reset ${name}` })).toBeNull());
    expect(stored()).toEqual(after);
  });

  it("offers nothing to reset on a new installation", () => {
    for (const categoryId of ["interface", "accessibility", "undo", "debugger", "viewport", "scalability", "assets", "thumbnails", "graph", "focus"] as const) {
      const view = render(<EngineSettingsForm settings={defaultEngineSettings()} onChange={() => {}} categoryId={categoryId} />);
      expect(view.queryAllByRole("button", { name: /^Reset / }), categoryId).toHaveLength(0);
      cleanup();
    }
  });
});

describe("EngineSettingsForm build identity", () => {
  it("lets desktop users turn automatic updates off and back on", () => {
    vi.stubGlobal("haptic", { userData: {} });
    const onChange = vi.fn();
    const view = render(<EngineSettingsForm settings={defaultEngineSettings()} onChange={onChange} categoryId="about" />);
    fireEvent.click(view.getByRole("switch", { name: "Automatic Updates" }));
    expect(onChange).toHaveBeenLastCalledWith({ automaticUpdatesEnabled: false });
    view.rerender(<EngineSettingsForm settings={{ ...defaultEngineSettings(), automaticUpdatesEnabled: false }} onChange={onChange} categoryId="about" />);
    fireEvent.click(view.getByRole("switch", { name: "Automatic Updates" }));
    expect(onChange).toHaveBeenLastCalledWith({ automaticUpdatesEnabled: true });
  });

  it("shows the exact channel, version, Apple build and source for support", () => {
    vi.stubGlobal("__HAPTIC_BUILD__", { applicationVersion: "1.2.3", channel: "release", appleBuildNumber: "418.1.1", packageVersion: "1.2.3-release", androidVersionCode: 418101, sourceSha: "a".repeat(40), runNumber: 418, runAttempt: 1 });
    const view = render(<EngineSettingsForm settings={defaultEngineSettings()} onChange={() => {}} categoryId="about" />);
    expect(view.getByTestId("build-identity").textContent).toContain("Release");
    expect(view.getByTestId("build-identity").textContent).toContain("1.2.3");
    expect(view.getByTestId("build-identity").textContent).toContain("Package 1.2.3-release");
    expect(view.getByTestId("build-identity").textContent).toContain("418.1.1");
    expect(view.getByTestId("build-identity").textContent).toContain("Android 418101");
    expect(view.getByTestId("build-identity").textContent).toContain("a".repeat(40));
    expect(view.getByTestId("build-identity").textContent).not.toContain("TEST");
  });
});

describe("EngineSettingsForm undo", () => {
  it.each([["setting-undo-length", "100", { undoHistoryLength: 100 }], ["setting-undo-memory-mb", "128", { undoByteBudget: 128 * 1024 * 1024 }]])(
    "saves %s once typing ends, since a lower limit on the way would drop undo steps", (testId, typed, saved) => {
      const onChange = vi.fn();
      const view = render(<EngineSettingsForm settings={defaultEngineSettings()} onChange={onChange} categoryId="undo" />);
      const input = view.getByTestId(testId);
      for (let length = 1; length <= typed.length; length += 1) fireEvent.change(input, { target: { value: typed.slice(0, length) } });
      expect(onChange).not.toHaveBeenCalled();
      fireEvent.blur(input);
      expect(onChange.mock.calls).toEqual([[saved]]);
    });
});

function LiveGraphSettings() {
  const { settings, updateSettings } = useAppSettings();
  return <EngineSettingsForm settings={settings} categoryId="graph"
    onChange={(patch) => updateSettings((next) => { Object.assign(next, patch); })} />;
}

describe("EngineSettingsForm graph", () => {
  it("keeps Cut Links on by default and writes One Use when chosen", async () => {
    const onChange = vi.fn();
    const view = render(<EngineSettingsForm settings={defaultEngineSettings()} onChange={onChange} categoryId="graph" />);
    const trigger = view.getByTestId("setting-graph-cut-tool-mode");
    expect(trigger.textContent).toContain("Stays On");
    fireEvent.click(trigger);
    const option = await view.findByRole("option", { name: "One Use" });
    fireEvent.pointerDown(option);
    fireEvent.click(option);
    await waitFor(() => expect(onChange).toHaveBeenCalledWith({ graphCutToolMode: "oneShot" }));
  });
  it("applies the local pin lock to an open graph and restores editing when disabled", async () => {
    const store = new MemoryAppSettingsStore();
    const onChange = vi.fn();
    const graph: GraphDocument = { nodes: [{
      id: "test", type: "tags.make", position: { x: 0, y: 0 },
      data: { __nodeType: "tags.make", title: "Make Tag", __pins: [
        { id: "value", name: "Value", kind: "data", direction: "in", type: { kind: "tag" } },
      ] },
    }], edges: [] };
    const view = render(<AppSettingsProvider store={store}>
      <LiveGraphSettings />
      <TagProvider entries={[{ id: 8, path: "State", parentId: 0 }]}>
        <GraphEditor initialGraph={graph} onChange={onChange} />
      </TagProvider>
    </AppSettingsProvider>);
    const lock = view.getByRole("switch", { name: "Read-Only Pin Defaults" });
    expect(view.getByTestId("pin-tag-test-value")).toHaveProperty("disabled", false);
    fireEvent.click(lock);
    await waitFor(() => expect(view.getByTestId("pin-tag-test-value")).toHaveProperty("disabled", true));
    expect((await store.load()).readOnlyPinDefaults).toBe(true);
    fireEvent.click(view.getByTestId("pin-tag-test-value"));
    expect(view.queryByRole("dialog", { name: "Select Tag" })).toBeNull();
    fireEvent.click(lock);
    await waitFor(() => expect(view.getByTestId("pin-tag-test-value")).toHaveProperty("disabled", false));
    fireEvent.click(view.getByTestId("pin-tag-test-value"));
    fireEvent.keyDown(view.getByRole("tree", { name: "Tags" }), { key: "Enter" });
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ nodes: [expect.objectContaining({
      data: expect.objectContaining({ "default:value": 8 }),
    })] }), expect.anything());
    expect((await store.load()).readOnlyPinDefaults).toBe(false);
  });
});

function LiveAccessibilitySettings() {
  const { settings, updateSettings } = useAppSettings();
  return <EngineSettingsForm settings={settings} categoryId="accessibility"
    onChange={(patch) => updateSettings((next) => { Object.assign(next, patch); })} />;
}

describe("EngineSettingsForm accessibility", () => {
  const execPins = [
    { id: "execIn", name: "execIn", kind: "exec", direction: "in", type: { kind: "exec" } },
    { id: "execOut", name: "execOut", kind: "exec", direction: "out", type: { kind: "exec" } },
  ] as const;
  const graph: GraphDocument = {
    nodes: ["a", "b"].map((id, index) => ({
      id, type: "debug.log", position: { x: index * 300, y: 0 },
      data: { title: "Log", __pins: [...execPins] },
    })),
    edges: [],
  };
  const renderLive = (store: MemoryAppSettingsStore, onChange = vi.fn()) => render(<AppSettingsProvider store={store}>
    <LiveAccessibilitySettings />
    <GraphEditor initialGraph={graph} onChange={onChange} />
  </AppSettingsProvider>);
  const tapPin = (view: ReturnType<typeof render>, nodeId: string, pinId: string) =>
    fireEvent.click(view.container.querySelector(`[data-id="${nodeId}"] [data-handleid="${pinId}"]`)!);

  it("connects tapped pins in an open graph only once Tap to Connect Pins is on", async () => {
    const store = new MemoryAppSettingsStore();
    const onChange = vi.fn();
    const view = renderLive(store, onChange);
    const toggle = view.getByRole("switch", { name: "Tap to Connect Pins" });
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    tapPin(view, "b", "execIn");
    tapPin(view, "a", "execOut");
    expect(onChange).not.toHaveBeenCalled();

    fireEvent.click(toggle);
    await waitFor(() => expect(toggle.getAttribute("aria-checked")).toBe("true"));
    expect((await store.load()).graphTapToConnect).toBe(true);
    tapPin(view, "b", "execIn");
    tapPin(view, "a", "execOut");
    expect((onChange.mock.lastCall?.[0] as GraphDocument).edges).toEqual([
      expect.objectContaining({ source: "a", sourceHandle: "execOut", target: "b", targetHandle: "execIn" }),
    ]);
  });

  it("scales the pins of an open graph with Large Pins, in tenths from 1× to 2×", async () => {
    const store = new MemoryAppSettingsStore();
    const view = renderLive(store);
    const root = view.getByTestId("graph-editor");
    // jsdom never measures the track, so Base UI keeps the thumb (and its name) hidden.
    const slider = within(view.getByRole("group", { name: "Large Pins" })).getByRole("slider", { hidden: true });
    expect(root.style.getPropertyValue("--graph-pin-scale")).toBe("1");
    fireEvent.keyDown(slider, { key: "ArrowRight" });
    await waitFor(() => expect(root.style.getPropertyValue("--graph-pin-scale")).toBe("1.1"));
    expect(view.getByTestId("setting-large-pins-value").textContent).toBe("1.1×");
    expect((await store.load()).graphPinScale).toBe(1.1);
    fireEvent.keyDown(slider, { key: "End" });
    await waitFor(() => expect(root.style.getPropertyValue("--graph-pin-scale")).toBe("2"));
  });

  it("applies a Text Size drag only when it is released, so the slider never resizes under the pointer", async () => {
    const restorePointerCapture = stubPointerCapture();
    // A 100px track: 50% sits at 8px and 150% at 92px, 100% in the middle.
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      return this.dataset.slot === "slider-thumb" ? new DOMRect(42, 2, 16, 16) : new DOMRect(0, 0, 100, 20);
    });
    try {
      const store = new MemoryAppSettingsStore();
      const view = renderLive(store);
      const thumb = view.getByTestId("setting-text-size").querySelector('[data-slot="slider-thumb"]')!;
      act(() => {
        dispatchPointerEvent(thumb, "pointerdown", { pointerType: "mouse", clientX: 50, clientY: 10, buttons: 1 });
        dispatchPointerEvent(thumb, "pointermove", { pointerType: "mouse", clientX: 8, clientY: 10, buttons: 1 });
      });
      expect(view.getByTestId("setting-text-size-value").textContent).toBe("50%");
      expect((await store.load()).textSizePercent).toBe(100);
      act(() => {
        dispatchPointerEvent(thumb, "pointerup", { pointerType: "mouse", clientX: 8, clientY: 10 });
      });
      await waitFor(async () => expect((await store.load()).textSizePercent).toBe(50));
      expect(view.getByTestId("setting-text-size-value").textContent).toBe("50%");
    } finally {
      restorePointerCapture();
      vi.restoreAllMocks();
    }
  });

  it("turns Snapped Nodes on with its grid size, which stays unavailable while it is off", async () => {
    const store = new MemoryAppSettingsStore();
    const view = renderLive(store);
    const gridSize = view.getByTestId("setting-snap-grid-size");
    expect(gridSize).toHaveProperty("disabled", true);
    expect(gridSize).toHaveProperty("value", "32");
    fireEvent.click(view.getByRole("switch", { name: "Snapped Nodes" }));
    await waitFor(() => expect(gridSize).toHaveProperty("disabled", false));
    expect(await store.load()).toMatchObject({ graphSnapNodes: true, graphSnapGridSize: 32 });
  });

  it("shows the viewport's Zoom In and Zoom Out buttons once Viewport Zoom Buttons is on", async () => {
    const store = new MemoryAppSettingsStore();
    const view = render(<AppSettingsProvider store={store}>
      <LiveAccessibilitySettings />
      <ViewportZoomControls drive={() => null} />
    </AppSettingsProvider>);
    const toggle = view.getByRole("switch", { name: "Viewport Zoom Buttons" });
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    expect(view.queryByRole("group", { name: "Viewport Zoom" })).toBeNull();
    fireEvent.click(toggle);
    await waitFor(() => expect(view.getByRole("group", { name: "Viewport Zoom" })).toBeTruthy());
    expect(view.getByRole("button", { name: "Zoom In" })).toBeTruthy();
    expect((await store.load()).viewportZoomButtons).toBe(true);
  });
});

describe("EngineSettingsForm Add Node History", () => {
  afterEach(() => getAddNodeHistory().clear());

  it("turns history off without forgetting it, and forgets it only after Clear is confirmed", async () => {
    const history = getAddNodeHistory();
    history.record({ scope: "script" }, "debug.print");
    const onChange = vi.fn();
    const view = render(<EngineSettingsForm settings={defaultEngineSettings()} onChange={onChange} categoryId="graph" />);
    fireEvent.click(view.getByRole("switch", { name: "Add Node History" }));
    expect(onChange).toHaveBeenLastCalledWith({ graphAddNodeHistoryEnabled: false });
    expect(history.isEmpty()).toBe(false);

    const clear = view.getByTestId("setting-graph-add-node-history-clear");
    await waitFor(() => expect(clear).toHaveProperty("disabled", false));
    fireEvent.click(clear);
    expect(history.isEmpty()).toBe(false);
    fireEvent.click(await view.findByTestId("setting-graph-add-node-history-clear-confirm"));
    expect(history.isEmpty()).toBe(true);
    expect(clear).toHaveProperty("disabled", true);
  });
});

describe("EngineSettingsForm undo", () => {
  it("shows the Undo Memory Limit in megabytes and saves it in bytes", () => {
    const onChange = vi.fn();
    const view = render(<EngineSettingsForm settings={defaultEngineSettings()} onChange={onChange} categoryId="undo" />);
    const field = view.getByLabelText("Undo Memory Limit (MiB)");
    expect(field).toHaveProperty("value", "16");
    fireEvent.change(field, { target: { value: "48" } });
    fireEvent.blur(field);
    expect(onChange).toHaveBeenCalledWith({ undoByteBudget: 50_331_648 });
  });
});

describe("EngineSettingsForm viewport", () => {
  it("edits the Drop distance through the viewport settings", () => {
    const onChange = vi.fn();
    const view = render(<EngineSettingsForm settings={defaultEngineSettings()} onChange={onChange} categoryId="viewport" />);
    const field = view.getByLabelText("Drop Distance");
    // 10 km.
    expect(field).toHaveProperty("value", "1000000");
    fireEvent.change(field, { target: { value: "2500000.5" } });
    fireEvent.blur(field);
    expect(onChange).toHaveBeenCalledWith({ viewportDropDistance: 2500000.5 });
  });
  it("places on surfaces by default within a 25 m trace, editable only while it is on", () => {
    const onChange = vi.fn();
    const view = render(<EngineSettingsForm settings={defaultEngineSettings()} onChange={onChange} categoryId="viewport" />);
    const distance = view.getByLabelText("Placement Trace Distance") as HTMLInputElement;
    expect(view.getByTestId("setting-place-on-surfaces").getAttribute("aria-checked")).toBe("true");
    expect(distance.value).toBe("2500");
    fireEvent.change(distance, { target: { value: "800" } });
    fireEvent.blur(distance);
    expect(onChange).toHaveBeenCalledWith({ viewportPlacementDistance: 800 });
    fireEvent.click(view.getByTestId("setting-place-on-surfaces"));
    expect(onChange).toHaveBeenCalledWith({ viewportPlaceOnSurfaces: false });
    view.rerender(
      <EngineSettingsForm
        settings={{ ...defaultEngineSettings(), viewportPlaceOnSurfaces: false }}
        onChange={onChange}
        categoryId="viewport"
      />,
    );
    expect((view.getByLabelText("Placement Trace Distance") as HTMLInputElement).disabled).toBe(true);
  });
  it("lists Joystick and then Disable Joystick in 2D Views, both on, the latter editable only while Joystick is on", () => {
    const onChange = vi.fn();
    const view = render(<EngineSettingsForm settings={defaultEngineSettings()} onChange={onChange} categoryId="viewport" />);
    const joystick = view.getByRole("switch", { name: "Joystick" });
    const in2D = view.getByRole("switch", { name: "Disable Joystick in 2D Views" });
    expect([joystick.getAttribute("aria-checked"), in2D.getAttribute("aria-checked")]).toEqual(["true", "true"]);
    const rows = Array.from(view.container.querySelectorAll("[data-testid^='setting-']"), (row) => row.getAttribute("data-testid"));
    const at = rows.indexOf("setting-viewport-joystick");
    expect(rows.slice(at - 1, at + 2)).toEqual(["setting-fly-speed", "setting-viewport-joystick", "setting-disable-joystick-2d"]);
    fireEvent.click(in2D);
    expect(onChange).toHaveBeenCalledWith({ viewportDisableJoystickIn2D: false });
    fireEvent.click(joystick);
    expect(onChange).toHaveBeenCalledWith({ viewportJoystickEnabled: false });
    view.rerender(<EngineSettingsForm settings={{ ...defaultEngineSettings(), viewportJoystickEnabled: false }} onChange={onChange} categoryId="viewport" />);
    expect(view.getByRole("switch", { name: "Disable Joystick in 2D Views" }).hasAttribute("data-disabled")).toBe(true);
  });
  it("stacks new 2D actors nowhere by default and writes the chosen hosts", async () => {
    const onChange = vi.fn();
    const view = render(<EngineSettingsForm settings={defaultEngineSettings()} onChange={onChange} categoryId="viewport" />);
    const trigger = view.getByTestId("setting-stack-new-actors-2d");
    expect(trigger.textContent).toContain("Disabled");
    fireEvent.click(trigger);
    const option = await view.findByRole("option", { name: "Scene Layers Only" });
    fireEvent.pointerDown(option);
    fireEvent.click(option);
    await waitFor(() => expect(onChange).toHaveBeenCalledWith({ viewportStackNewActors2D: "sceneLayers" }));
  });
  describe("rendering overrides", () => {
    const controls = { "Resolution Scale": "setting-editor-resolution-scale", "Post-Processing": "setting-post-processing", "Texture Budget (MiB)": "setting-texture-budget-mb" };
    const labels = Object.keys(controls) as (keyof typeof controls)[];
    const row = (view: ReturnType<typeof render>, label: keyof typeof controls) => {
      const control = view.getByTestId(controls[label]);
      const field = control.closest<HTMLElement>("[data-slot='field']")!;
      return {
        control,
        field,
        value: () => (control instanceof HTMLInputElement ? control.value : control.getAttribute("aria-checked")),
        follows: () => field.hasAttribute("data-inherited"),
        reset: () => within(field).queryByRole("button", { name: `Reset ${label}` }),
      };
    };
    const low = { ...defaultEngineSettings(), scalability: applyScalabilityPatch(defaultScalabilitySettings(), qualityPresetPatch("low")) };

    it("say that Resolution Scale only limits Pixel Art Samples while the project draws Pixel Art", () => {
      const plain = render(<EngineSettingsForm settings={defaultEngineSettings()} onChange={vi.fn()} categoryId="viewport" />);
      expect(plain.queryByTestId("setting-editor-resolution-scale-pixel-art")).toBeNull();
      plain.unmount();
      const view = render(<EngineSettingsForm settings={defaultEngineSettings()} onChange={vi.fn()} categoryId="viewport" projectPixelArt />);
      expect(view.getByTestId("setting-editor-resolution-scale-pixel-art").textContent).toContain("Resolution Scale only limits Pixel Art Samples");
    });

    it("show what the editor's views draw with, follow Scalability one by one, and have no switch over them", () => {
      const view = render(<EngineSettingsForm settings={low} onChange={() => {}} categoryId="viewport" />);
      const rows = labels.map((label) => row(view, label));
      expect(rows.map((entry) => entry.value())).toEqual(["0.75", "true", "384"]);
      expect(rows.map((entry) => [entry.follows(), entry.reset()])).toEqual([[true, null], [true, null], [true, null]]);
      expect(rows.every(({ control }) => !control.matches(":disabled, [data-disabled]"))).toBe(true);
      expect(view.queryByRole("switch", { name: "Override Scalability" })).toBeNull();
      // The explanation is the label's tooltip, not text under the row.
      expect(rows[1]!.field.querySelector("[data-slot='field-label'][data-label-hint]")?.textContent).toBe("Post-Processing");
      expect(rows[1]!.field.querySelector("[data-slot='field-description']")).toBeNull();
    });

    it("take a value of their own when edited, one equal to Scalability's included, and give it up on Reset", () => {
      const onChange = vi.fn();
      const view = render(<EngineSettingsForm settings={low} onChange={onChange} categoryId="viewport" />);
      fireEvent.click(row(view, "Post-Processing").control);
      expect(onChange).toHaveBeenLastCalledWith({ editorPostProcessing: false });
      const scale = row(view, "Resolution Scale").control;
      fireEvent.change(scale, { target: { value: "0.5" } });
      fireEvent.blur(scale);
      expect(onChange).toHaveBeenLastCalledWith({ editorResolutionScale: 0.5 });
      const budget = row(view, "Texture Budget (MiB)").control;
      fireEvent.change(budget, { target: { value: "1024" } });
      fireEvent.blur(budget);
      expect(onChange).toHaveBeenLastCalledWith({ editorTextureByteBudget: 1024 ** 3 });

      // The range Scalability has, so a small budget there is no reason to override it here.
      onChange.mockClear();
      const small = { ...low, scalability: applyScalabilityPatch(low.scalability, qualitySettingPatch("textures", { byteBudget: 128 * 1024 ** 2 })) };
      view.rerender(<EngineSettingsForm settings={small} onChange={onChange} categoryId="viewport" />);
      expect(row(view, "Texture Budget (MiB)").value()).toBe("128");
      fireEvent.focus(budget);
      fireEvent.blur(budget);
      // An edit taken back leaves the row following.
      fireEvent.change(scale, { target: { value: "0.6" } });
      fireEvent.keyDown(scale, { key: "Escape" });
      expect(onChange).not.toHaveBeenCalled();

      view.rerender(<EngineSettingsForm settings={{ ...low, editorPostProcessing: true, editorResolutionScale: 0.5 }} onChange={onChange} categoryId="viewport" />);
      expect(labels.map((label) => row(view, label).follows())).toEqual([false, false, true]);
      expect(row(view, "Resolution Scale").value()).toBe("0.5");
      fireEvent.click(row(view, "Post-Processing").reset()!);
      expect(onChange).toHaveBeenLastCalledWith({ editorPostProcessing: undefined });
      fireEvent.click(row(view, "Resolution Scale").reset()!);
      expect(onChange).toHaveBeenLastCalledWith({ editorResolutionScale: undefined });
    });
  });
});

describe("EngineSettingsForm assets", () => {
  it("defaults to source textures with optional local LOD and audio budget controls", () => {
    const { getByTestId, queryByTestId } = render(
      <EngineSettingsForm
        settings={defaultEngineSettings()}
        onChange={() => {}}
        categoryId="assets"
      />,
    );
    const lod = getByTestId("setting-editor-texture-lod");
    expect(lod.getAttribute("data-state") ?? lod.getAttribute("aria-checked")).toMatch(
      /unchecked|false/,
    );
    expect(getByTestId("setting-editor-texture-lod-quality")).toBeTruthy();
    expect(getByTestId("setting-audio-budget-mb")).toHaveProperty("value", "256");
    expect(getByTestId("setting-audio-max-voices")).toHaveProperty("value", "32");
    expect(queryByTestId("setting-geometry-budget-mb")).toBeNull();
  });

  it("reports a texture LOD toggle", () => {
    const onChange = vi.fn();
    const { getByTestId } = render(
      <EngineSettingsForm
        settings={defaultEngineSettings()}
        onChange={onChange}
        categoryId="assets"
      />,
    );
    fireEvent.click(getByTestId("setting-editor-texture-lod"));
    expect(onChange).toHaveBeenCalledWith({ editorTextureLodEnabled: true });
  });

  it("shows viewport Occlusion Culling on by default and reports turning it off", () => {
    const onChange = vi.fn();
    const { getByTestId } = render(
      <EngineSettingsForm
        settings={defaultEngineSettings()}
        onChange={onChange}
        categoryId="viewport"
      />,
    );
    const toggle = getByTestId("setting-viewport-occlusion-culling");
    expect(toggle.getAttribute("aria-checked")).toBe("true");
    fireEvent.click(toggle);
    expect(onChange).toHaveBeenCalledWith({ viewportOcclusionCulling: false });
  });

  it("shows Half Rate When Idle on by default beside the Viewport Frame Cap and reports turning it off", () => {
    const onChange = vi.fn();
    const { getByTestId } = render(
      <EngineSettingsForm
        settings={defaultEngineSettings()}
        onChange={onChange}
        categoryId="viewport"
      />,
    );
    const toggle = getByTestId("setting-viewport-idle-half-rate");
    expect(toggle.getAttribute("aria-checked")).toBe("true");
    expect(getByTestId("settings-section-frameRate").contains(toggle)).toBe(true);
    fireEvent.click(toggle);
    expect(onChange).toHaveBeenCalledWith({ viewportIdleHalfRate: false });
  });

  it("has the selection warm-up uncapped, and its limit editable only once it is not", () => {
    const onChange = vi.fn();
    const form = (settings = defaultEngineSettings()) => <EngineSettingsForm settings={settings} onChange={onChange} categoryId="viewport" />;
    const view = render(form());
    const uncapped = view.getByRole("switch", { name: "Uncapped Selection Warm-Up" });
    const limit = () => view.getByLabelText("Selection Warm-Up Limit (MB)") as HTMLInputElement;
    expect(uncapped.getAttribute("aria-checked")).toBe("true");
    expect([limit().value, limit().disabled]).toEqual(["10", true]);
    fireEvent.click(uncapped);
    expect(onChange).toHaveBeenLastCalledWith({ selectionWarmUpUncapped: false });
    view.rerender(form({ ...defaultEngineSettings(), selectionWarmUpUncapped: false }));
    expect(limit().disabled).toBe(false);
    fireEvent.change(limit(), { target: { value: "4" } });
    fireEvent.blur(limit());
    expect(onChange).toHaveBeenLastCalledWith({ selectionWarmUpLimitMb: 4 });
  });

  it("shows Drop Editor World During Simulation and Play off by default and reports turning it on", () => {
    const onChange = vi.fn();
    const { getByTestId } = render(
      <EngineSettingsForm
        settings={defaultEngineSettings()}
        onChange={onChange}
        categoryId="viewport"
      />,
    );
    const toggle = getByTestId("setting-drop-editor-world");
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    expect(getByTestId("settings-section-editorWorld").contains(toggle)).toBe(true);
    fireEvent.click(toggle);
    expect(onChange).toHaveBeenCalledWith({ dropEditorWorldDuringPlay: true });
  });
});

describe("EngineSettingsForm focus", () => {
  it("lists every Focus keep-list Engine Settings stores", () => {
    const settings = defaultEngineSettings();
    const { getByTestId } = render(
      <EngineSettingsForm settings={settings} onChange={vi.fn()} categoryId="focus" />,
    );
    for (const [key, ids] of Object.entries(settings.focusKeepPanels)) {
      expect(getByTestId(`focus-keep-${key}-${ids[0]}`)).toBeTruthy();
    }
  });

  it("adds a class tab from the keep dropdown", () => {
    const onChange = vi.fn();
    const { getByTestId } = render(
      <EngineSettingsForm
        settings={defaultEngineSettings()}
        onChange={onChange}
        categoryId="focus"
      />,
    );
    fireEvent.click(getByTestId("focus-keep-graph-add"));
    fireEvent.click(getByTestId("focus-keep-graph-add-inspector"));
    expect(onChange).toHaveBeenCalledWith({
      focusKeepPanels: expect.objectContaining({
        graph: ["graph", "inspector"],
      }),
    });
  });

  it("lists the Feature Test starter under Templates only in Debug Mode, as the project creator does", async () => {
    const page = (debugMode: boolean) => {
      const settings = { ...defaultEngineSettings(), debugMode };
      return <AppSettingsProvider key={String(debugMode)} store={{ load: async () => settings, save: async () => {}, update: async () => settings }}>
        <EngineSettingsForm settings={settings} onChange={vi.fn()} categoryId="templates" />
      </AppSettingsProvider>;
    };
    const view = render(page(true));
    expect(await view.findByText("Feature Test")).toBeTruthy();
    view.rerender(page(false));
    expect(await view.findAllByText("Built-in")).toHaveLength(3);
    expect(view.queryByText("Feature Test")).toBeNull();
  });

  it("adds a Material Preview tab from the keep dropdown", () => {
    const onChange = vi.fn();
    const { getByTestId } = render(
      <EngineSettingsForm
        settings={defaultEngineSettings()}
        onChange={onChange}
        categoryId="focus"
      />,
    );
    fireEvent.click(getByTestId("focus-keep-material-add"));
    fireEvent.click(getByTestId("focus-keep-material-add-material-preview"));
    expect(onChange).toHaveBeenCalledWith({
      focusKeepPanels: expect.objectContaining({
        material: ["material-graph", "material-preview"],
      }),
    });
  });

  it("removes a keep tab", () => {
    const onChange = vi.fn();
    const { getByTestId } = render(
      <EngineSettingsForm
        settings={defaultEngineSettings()}
        onChange={onChange}
        categoryId="focus"
      />,
    );
    fireEvent.click(getByTestId("focus-keep-graph-remove-graph"));
    expect(onChange).toHaveBeenCalledWith({
      focusKeepPanels: expect.objectContaining({
        graph: [],
      }),
    });
  });
});
