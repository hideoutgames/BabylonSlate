import { act, cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { defaultEngineSettings, engineSettingsSchema, type AppSettingsStore, type EngineSettings } from "@haptic/vfs";
import { AppSettingsProvider } from "./app-settings-context";
import { PlayProvider, usePlay } from "./play-context";
import { playTools } from "../lib/play-tools";

const host = vi.hoisted(() => ({
  noProject: {
    onSessionDiagnostic: () => () => {},
  } as Record<string, unknown>,
  validation: { setDiagnostics: () => {}, revealDiagnostics: () => {}, setFocusDiagnostic: () => {} },
}));

vi.mock("./document-context", async () => (await import("../testing/document-context-mock")).documentContextMock(() => host.noProject));
vi.mock("./validation-context", () => ({ useValidation: () => host.validation }));

afterEach(() => {
  cleanup();
  playTools.reset();
});

/** A settings store whose writes finish only when the test releases them, in order. */
function heldStore() {
  let settings: EngineSettings = defaultEngineSettings();
  const pending: Array<() => void> = [];
  const store: AppSettingsStore = {
    load: async () => structuredClone(settings),
    save: async (next) => { settings = engineSettingsSchema.parse(next); },
    update: (mutate) => {
      const next = structuredClone(settings);
      mutate(next);
      settings = next;
      const result = structuredClone(next);
      return new Promise((resolve) => pending.push(() => resolve(result)));
    },
  };
  return { store, release: () => pending.shift()?.() };
}

it("keeps a Debug toggle whose saved write is still queued behind another field's write", async () => {
  const held = heldStore();
  let controls!: ReturnType<typeof usePlay>;
  function Consumer() {
    controls = usePlay();
    return null;
  }
  render(
    <AppSettingsProvider store={held.store}>
      <PlayProvider>
        <Consumer />
      </PlayProvider>
    </AppSettingsProvider>,
  );
  await waitFor(() => expect(controls).toBeDefined());
  const previewBefore = controls.previewBuild;
  const pauseBefore = controls.pauseOnPlay;
  act(() => controls.setPreviewBuild(!previewBefore));
  act(() => controls.setPauseOnPlay(!pauseBefore));
  // The first write lands; it carries only the Preview Build change.
  await act(async () => { held.release(); });
  expect(controls.previewBuild).toBe(!previewBefore);
  expect(controls.pauseOnPlay).toBe(!pauseBefore);
});

it("opens the debug tools and Stats the next time as they were left", async () => {
  const held = heldStore();
  const editor = () => render(<AppSettingsProvider store={held.store}><PlayProvider>{null}</PlayProvider></AppSettingsProvider>);
  const first = editor();
  await waitFor(() => expect(playTools.getSnapshot()).toMatchObject({ fullScreen: true, height: 0.5, statsExpanded: false }));
  act(() => playTools.setHeight(0.4));
  await act(async () => { playTools.setStatsExpanded(true); });
  await act(async () => { held.release(); });
  first.unmount();
  playTools.reset();
  editor();
  await waitFor(() => expect(playTools.getSnapshot()).toMatchObject({ fullScreen: false, height: 0.4, statsExpanded: true }));
});
