import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ProjectSettings } from "@haptic/core";
import { DocumentProvider, useDocumentActions, type DocumentActions } from "../context/document-context";
import { KeybindProvider } from "../context/keybind-context";
import { useDocumentStateProbe, type DocumentStateProbe } from "../testing/document-state-probe";
import { installMemoryOpfs, unmountDocumentProvider } from "../testing/real-document-provider";
import { SettingsModal } from "./settings-modal";

/*
 * Text typed into Project Settings on the real DocumentProvider, which tidies the project's settings on every change:
 * names are trimmed, and a blank or repeated layer is dropped. No key may cost the user a character or a layer.
 */

const provider = vi.hoisted(() => () => import("../testing/real-document-provider"));
vi.mock("../lib/engine-plugins", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/engine-plugins")>()),
  ensureEnginePluginStorage: (await provider()).emptyEngineStorage,
}));
vi.mock("../lib/engine-plugin-library", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/engine-plugin-library")>()),
  ensureEnginePluginLibrary: (await provider()).emptyEngineLibrary,
}));
vi.mock("../lib/engine-extensions", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/engine-extensions")>()),
  ensureEngineExtensionStorage: (await provider()).emptyEngineStorage,
}));
vi.mock("../lib/engine-extension-library", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/engine-extension-library")>()),
  ensureEngineExtensionLibrary: (await provider()).emptyEngineLibrary,
}));
vi.mock("@haptic/render/scene-load-readiness", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@haptic/render/scene-load-readiness")>()),
  waitForSceneLoadingPaint: async () => {},
}));

const seen: { actions: DocumentActions | null; documents: DocumentStateProbe | null } = { actions: null, documents: null };

function Probe() {
  seen.actions = useDocumentActions();
  seen.documents = useDocumentStateProbe();
  return null;
}

beforeEach(installMemoryOpfs);
afterEach(async () => {
  await unmountDocumentProvider(seen.documents, seen.actions);
  seen.actions = null;
  seen.documents = null;
});

const settings = (): ProjectSettings => seen.documents!.projectDocument!.settings;

/** Types into a field one key at a time, each on top of what it shows then (`\b` is Backspace), and leaves it. */
function type(testId: string, keys: string) {
  const field = () => document.getElementById(testId) as HTMLInputElement;
  field().focus();
  for (const key of keys) {
    fireEvent.change(field(), { target: { value: key === "\b" ? field().value.slice(0, -1) : field().value + key } });
  }
  fireEvent.blur(field());
  return field().value;
}

const layers = ["Default", "Foe", "Enemy", "Loot"];
const collision = (value: ProjectSettings) => value.physics.collisionLayers;
const sorting = (value: ProjectSettings) => value.twoD.sortingLayers;

it.each([
  ["a Collision Layer renamed key by key", "physics", "settings-collision-layers-1-value", "\b\b\bNpc One", "Npc One", collision, ["Default", "Npc One", "Enemy", "Loot"]],
  ["a Collision Layer emptied and left, which keeps its name and every later layer its bit", "physics", "settings-collision-layers-1-value", "\b\b\b", "Foe", collision, layers],
  ["a Collision Layer given another layer's name, which keeps its own", "physics", "settings-collision-layers-1-value", "\b\b\bLoot", "Foe", collision, layers],
  ["a Collision Preset's name, spaces included", "physics", "settings-collision-presets-name", " Two Three", "Default Two Three", (value: ProjectSettings) => value.physics.collisionPresets[0]!.name, "Default Two Three"],
  ["a Sorting Layer renamed key by key", "game", "settings-sorting-layers-1-value", "\b\b\bFar Props", "Far Props", sorting, ["Default", "Far Props", "Enemy", "Loot"]],
  ["a Sorting Layer given another layer's name, which keeps its own", "game", "settings-sorting-layers-1-value", "\b\b\bLoot", "Foe", sorting, layers],
  ["the app's Display Name", "export", "setting-app-display-name", "My Game ", "My Game", (value: ProjectSettings) => value.appIdentity.displayName, "My Game"],
  ["the Default Slot, cleared first", "saveGames", "settings-save-slot", "\b\b\b\b\b\b\bSlot 1", "Slot 1", (value: ProjectSettings) => value.saveGame.defaultSlot, "Slot 1"],
  ["the Default Profile, cleared and left", "saveGames", "settings-save-profile", "\b\b\b\b\b\b\b", "default", (value: ProjectSettings) => value.saveGame.defaultProfile, "default"],
])("keeps %s", async (_case, category, field, keys, shown, read, stored) => {
  render(
    <KeybindProvider>
      <DocumentProvider>
        <Probe />
        <SettingsModal open onOpenChange={() => {}} scope="project" />
      </DocumentProvider>
    </KeybindProvider>,
  );
  await waitFor(() => expect(seen.documents!.homepageReady).toBe(true));
  await act(() => seen.actions!.createEmptyProject("Typing", { kind: "2d" }));
  act(() => seen.actions!.updateProjectSettings({
    physics: { ...settings().physics, collisionLayers: layers }, twoD: { ...settings().twoD, sortingLayers: layers },
  }));
  fireEvent.click(await screen.findByTestId(`settings-modal-category-${category}`));
  expect(type(field, keys)).toEqual(shown);
  expect(read(settings())).toEqual(stored);
}, 30_000);
