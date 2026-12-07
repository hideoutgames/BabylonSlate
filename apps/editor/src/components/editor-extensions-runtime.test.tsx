import { cleanup, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { createEmptyProject, type ColorPalette } from "@haptic/core";
import type { EngineSettings } from "@haptic/vfs";
import { EditorExtensionsRuntime } from "./editor-extensions-runtime";
import { createExtensionPalettesApi, type ExtensionPaletteStore } from "../lib/extension-palettes-api";

const TRUST_KEY = JSON.stringify(["opfs:Extensions", "project-guid"]);

const harness = vi.hoisted(() => {
  const state = {
    guard: null as ((path: string) => void) | null,
    // Stands in for the document service: tabs open without a render.
    open: [] as Array<{ id: string; ref: { kind: string; path: string } }>,
    calls: [] as unknown[][],
    extensionSettings: {} as Record<string, Record<string, string | number | boolean>>,
    trusted: [] as string[],
    hydrated: true,
    createdHere: false,
    settingsUpdates: [] as string[][],
    trustSource: null as (() => boolean) | null,
    paletteStore: null as ExtensionPaletteStore | null,
    colorPalettes: [] as ColorPalette[],
    projectSettingsWrites: [] as unknown[],
    readOnly: null as string | null,
  };
  return {
    state,
    extensionService: {
      setAssetWriteGuard: (guard: (path: string) => void) => {
        state.guard = guard;
      },
      setSettingValues: (values: unknown) => { state.calls.push(["setSettingValues", values]); },
      refresh: async (overrides: unknown, trusted: unknown) => { state.calls.push(["refresh", overrides, trusted]); },
      close: async () => {},
      projectTrustKey: (guid: string) => JSON.stringify(["opfs:Extensions", guid]),
      createdHere: () => state.createdHere,
      forgetCreatedProject: () => { state.createdHere = false; },
      revokeTrust: () => {},
      clearRevocation: () => {},
      setTrustSource: (source: (() => boolean) | null) => { state.trustSource = source; },
      setPaletteStore: (store: ExtensionPaletteStore | null) => { state.paletteStore = store; },
    },
    getOpenDocuments: () => state.open,
    updateProjectSettings: (patch: unknown) => { state.projectSettingsWrites.push(patch); },
    getAuthoringLock: () => ({ readOnly: state.readOnly !== null, reason: state.readOnly, revision: 0 }),
  };
});

vi.mock("../context/document-context", async () =>
  (await import("../testing/document-context-mock")).documentContextMock(() => ({
    extensionService: harness.extensionService,
    projectGuid: "project-guid",
    projectDocument: (() => {
      const project = createEmptyProject("Extensions");
      return {
        ...project,
        settings: { ...project.settings, extensionSettings: harness.state.extensionSettings, colorPalettes: harness.state.colorPalettes },
      };
    })(),
    openDocuments: [],
    getOpenDocuments: harness.getOpenDocuments,
    updateProjectSettings: harness.updateProjectSettings,
    getAuthoringLock: harness.getAuthoringLock,
  })),
);

vi.mock("../context/app-settings-context", async () => {
  const { defaultEngineSettings: defaults } = await import("@haptic/vfs");
  return {
    getAppSettingsSnapshot: () => ({
      settings: { ...defaults(), trustedProjects: harness.state.trusted },
      version: 1,
      hydrated: harness.state.hydrated,
    }),
    useAppSettings: () => ({
      settings: { ...defaults(), trustedProjects: harness.state.trusted },
      version: 1,
      hydrated: harness.state.hydrated,
      updateSettings: async (mutate: (settings: EngineSettings) => void) => {
        const next = { ...defaults(), trustedProjects: [...harness.state.trusted] };
        mutate(next);
        harness.state.settingsUpdates.push(next.trustedProjects);
      },
      updateDebuggerDefaults: async () => {},
    }),
  };
});

afterEach(() => {
  cleanup();
  harness.state.guard = null;
  harness.state.open = [];
  harness.state.calls = [];
  harness.state.extensionSettings = {};
  harness.state.trusted = [];
  harness.state.hydrated = true;
  harness.state.createdHere = false;
  harness.state.settingsUpdates = [];
  harness.state.trustSource = null;
  harness.state.paletteStore = null;
  harness.state.colorPalettes = [];
  harness.state.projectSettingsWrites = [];
  harness.state.readOnly = null;
});

it("gives Execute Script's gate the trust Engine Settings hold at the moment it asks", () => {
  const { unmount } = render(<EditorExtensionsRuntime />);
  const source = harness.state.trustSource!;
  expect(source()).toBe(false);
  // Recorded after the last render: the gate still sees it.
  harness.state.trusted = [TRUST_KEY];
  expect(source()).toBe(true);
  harness.state.hydrated = false;
  expect(source()).toBe(false);
  unmount();
  expect(harness.state.trustSource).toBeNull();
});

it("hands the project's extension setting values to the service before extensions start", () => {
  harness.state.extensionSettings = { weather: { region: "north" } };
  harness.state.trusted = [TRUST_KEY];
  render(<EditorExtensionsRuntime />);
  expect(harness.state.calls).toEqual([
    ["setSettingValues", { weather: { region: "north" } }],
    ["refresh", {}, true],
  ]);
});

it("starts the project's extensions untrusted unless this computer trusts this project's folder and GUID", () => {
  // Trust recorded for the same GUID in another folder does not carry over.
  harness.state.trusted = [JSON.stringify(["opfs:Copy", "project-guid"])];
  render(<EditorExtensionsRuntime />);
  expect(harness.state.calls.filter((call) => call[0] === "refresh")).toEqual([["refresh", {}, false]]);
  expect(harness.state.settingsUpdates).toEqual([]);
});

it("runs nothing until Engine Settings, which hold the trust, have loaded", () => {
  harness.state.hydrated = false;
  harness.state.trusted = [TRUST_KEY];
  render(<EditorExtensionsRuntime />);
  expect(harness.state.calls.filter((call) => call[0] === "refresh")).toEqual([]);
});

it("trusts a project this editor just created and records it", () => {
  harness.state.createdHere = true;
  render(<EditorExtensionsRuntime />);
  expect(harness.state.calls.filter((call) => call[0] === "refresh")).toEqual([["refresh", {}, true]]);
  expect(harness.state.settingsUpdates).toEqual([[TRUST_KEY]]);
});

it("refuses an Extension write to a document opened after the runtime last rendered", () => {
  render(<EditorExtensionsRuntime />);
  const extensionWrite = (path: string) => harness.state.guard?.(path);
  expect(harness.state.guard).not.toBeNull();
  expect(() => extensionWrite("assets/Hero.class.hasset")).not.toThrow();

  harness.state.open = [
    { id: "graph:assets/Hero.class.hasset", ref: { kind: "graph", path: "assets/Hero.class.hasset" } },
  ];

  expect(() => extensionWrite("assets/Hero.class.hasset")).toThrow(/editor tab/);
  expect(() => extensionWrite("assets/Other.material.hasset")).not.toThrow();
});

it("gives api.palettes the project's palettes and adds each one as a single Project Settings change", () => {
  harness.state.colorPalettes = [{ id: "warm", name: "Warm", swatches: [{ id: "red", name: "Red", color: [1, 0, 0, 1] }] }];
  const { unmount } = render(<EditorExtensionsRuntime />);
  const palettes = createExtensionPalettesApi(() => harness.state.paletteStore);
  expect(palettes.list()).toEqual([{ id: "warm", name: "Warm", swatches: [{ id: "red", name: "Red", color: [1, 0, 0, 1] }] }]);

  const id = palettes.add({ name: "Warm", swatches: [{ name: "", color: [0, 0.5, 1, 1] }] });
  // A second add before React renders builds on the first.
  palettes.add({ name: "Cool", swatches: [] });

  expect(harness.state.projectSettingsWrites).toHaveLength(2);
  const [first, second] = harness.state.projectSettingsWrites as { colorPalettes: ColorPalette[] }[];
  expect(first!.colorPalettes.map((palette) => palette.name)).toEqual(["Warm", "Warm 2"]);
  expect(first!.colorPalettes[1]).toMatchObject({ id, swatches: [{ name: "Color", color: [0, 0.5, 1, 1] }] });
  expect(second!.colorPalettes.map((palette) => palette.name)).toEqual(["Warm", "Warm 2", "Cool"]);
  expect(palettes.list().map((palette) => palette.id)).toEqual(["warm", id, second!.colorPalettes[2]!.id]);

  harness.state.readOnly = "Play is running.";
  expect(() => palettes.add({ name: "Late", swatches: [] })).toThrow("Play is running.");
  expect(harness.state.projectSettingsWrites).toHaveLength(2);
  unmount();
  expect(harness.state.paletteStore).toBeNull();
  expect(() => palettes.list()).toThrow(/Open a project/);
});
