import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { defaultEngineSettings, WebAppSettingsStore, type AppSettingsStore } from "@haptic/vfs";
import { AppSettingsProvider, updateAppSettings } from "../context/app-settings-context";
import { useRecordRecentlyUsed } from "../lib/ui-palette-recents";
import { SettingsSaveNotice } from "./settings-save-notice";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  localStorage.clear();
});

function PlaceBox() {
  const record = useRecordRecentlyUsed("scenePlace");
  return <button onClick={() => record(["box"], () => true)}>Place Box</button>;
}

async function mount(store: AppSettingsStore) {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  render(<AppSettingsProvider store={store}><SettingsSaveNotice /><PlaceBox /></AppSettingsProvider>);
  await act(async () => {});
}

const notice = () => screen.queryByTestId("settings-save-notice")?.querySelector('[data-slot="alert-description"]')?.textContent ?? null;

describe("SettingsSaveNotice", () => {
  it("says once that this device keeps no settings, and again when saving fails after it worked", async () => {
    await mount(new WebAppSettingsStore());
    const full = () => vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("The storage is full."); });
    const storage = full();
    fireEvent.click(screen.getByText("Place Box"));
    await screen.findByTestId("settings-save-notice");
    expect(notice()).toBe("Settings could not be saved, so changes last only until Haptic closes: The storage is full.");

    fireEvent.click(screen.getByTestId("settings-save-notice-dismiss"));
    expect(notice()).toBeNull();
    // The next change is kept with the first one, which the notice already said.
    await act(() => updateAppSettings((settings) => { settings.editorTheme = "light"; }));
    expect(notice()).toBeNull();

    storage.mockRestore();
    await act(() => updateAppSettings((settings) => { settings.editorTheme = "default"; }));
    full();
    await act(() => updateAppSettings((settings) => { settings.editorTheme = "light"; }));
    expect(notice()).toContain("The storage is full.");
  });

  it("says why each change that was refused outright is not saved, and still tells the caller", async () => {
    const refuse = () => Promise.reject(new Error("The settings file could not be read."));
    await mount({ load: async () => defaultEngineSettings(), save: refuse, update: refuse });
    for (let change = 0; change < 2; change += 1) {
      // Nobody waits for Recently Used: its failure must not surface as an unhandled rejection either.
      fireEvent.click(screen.getByText("Place Box"));
      await screen.findByTestId("settings-save-notice");
      expect(notice()).toBe("The settings change could not be saved: The settings file could not be read.");
      fireEvent.click(screen.getByTestId("settings-save-notice-dismiss"));
    }
    await act(() => expect(updateAppSettings(() => {})).rejects.toThrow("The settings file could not be read."));
  });
});
