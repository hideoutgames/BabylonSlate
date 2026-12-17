import { act, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MAIN_SCENE_FILE, createActor, documentId, type SerializedScene } from "@haptic/core";
import { useSceneEditing, type SceneEditingContextValue } from "../context/scene-editing-context";
import { installMemoryOpfs, unmountDocumentProvider } from "../testing/real-document-provider";
import { useDocumentStateProbe, type DocumentStateProbe } from "../testing/document-state-probe";
import { DocumentProvider, useDocumentActions, type DocumentActions } from "../context/document-context";
import { SceneWorkspaceEditing } from "./document-workspace";

// Stand-ins shared by real-provider tests: see ../testing/real-document-provider.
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

const MAIN_SCENE_ID = documentId({ kind: "scene", path: MAIN_SCENE_FILE });

const seen: {
  actions: DocumentActions | null;
  documents: DocumentStateProbe | null;
  editing: SceneEditingContextValue | null;
} = { actions: null, documents: null, editing: null };

function Probe() {
  seen.actions = useDocumentActions();
  seen.documents = useDocumentStateProbe();
  return null;
}

function SelectionProbe() {
  seen.editing = useSceneEditing();
  return null;
}

function scene(): SerializedScene {
  const doc = seen.documents!.openDocuments.find((entry) => entry.id === MAIN_SCENE_ID);
  if (!doc?.content) throw new Error("Main is not open.");
  return doc.content as SerializedScene;
}

function actorIds(): string[] {
  return scene().actors.map((actor) => actor.id);
}

function select(ids: string[]) {
  act(() => seen.editing!.setSelectedActorIds(ids));
}

function selection(): string[] {
  return seen.editing!.selectedActorIds;
}

/** Opens Main of a new project inside the Scene workspace's editing state, then places Rock and, as a second edit, Crate. */
async function openSceneWithRockAndCrate(): Promise<DocumentActions> {
  render(
    <DocumentProvider>
      <Probe />
      <SceneWorkspaceEditing documentId={MAIN_SCENE_ID} overlayWorkspace={false}>
        <SelectionProbe />
      </SceneWorkspaceEditing>
    </DocumentProvider>,
  );
  await waitFor(() => expect(seen.documents?.homepageReady).toBe(true));
  const actions = seen.actions!;
  await act(() => actions.createEmptyProject("Selection", { kind: "2d" }));
  await act(() => actions.openDocument({ kind: "scene", path: MAIN_SCENE_FILE, label: "Main" }));
  await act(() => actions.applySceneChange(MAIN_SCENE_ID, { ...scene(), actors: [...scene().actors, createActor("rock", "Rock")] }));
  await act(() => actions.applySceneChange(MAIN_SCENE_ID, { ...scene(), actors: [...scene().actors, createActor("crate", "Crate")] }));
  return actions;
}

beforeEach(installMemoryOpfs);

afterEach(async () => {
  await unmountDocumentProvider(seen.documents, seen.actions);
  seen.actions = null;
  seen.documents = null;
  seen.editing = null;
});

describe("the Scene selection follows the document's actors", () => {
  it("an Undo that removes the primary selected actor leaves the other one selected as the primary, and Redo does not reselect it", async () => {
    const actions = await openSceneWithRockAndCrate();
    select(["crate", "rock"]);

    act(() => actions.undoActiveDocument());
    expect(actorIds()).not.toContain("crate");
    expect(selection()).toEqual(["rock"]);

    act(() => actions.redoActiveDocument());
    expect(actorIds()).toContain("crate");
    expect(selection()).toEqual(["rock"]);
  });

  it("a delete by any edit path, and a Redo of it, drop the deleted actor from the selection", async () => {
    const actions = await openSceneWithRockAndCrate();
    select(["rock", "crate"]);
    await act(() => actions.applySceneChange(MAIN_SCENE_ID, { ...scene(), actors: scene().actors.filter((actor) => actor.id !== "rock") }));
    expect(selection()).toEqual(["crate"]);

    act(() => actions.undoActiveDocument());
    expect(actorIds()).toContain("rock");
    select(["rock"]);
    act(() => actions.redoActiveDocument());
    expect(selection()).toEqual([]);
  });

  it("keeps a just-placed actor selected while its placement is still on the way to the document", async () => {
    const actions = await openSceneWithRockAndCrate();
    select(["lamp", "rock"]);
    await act(() => actions.applySceneChange(MAIN_SCENE_ID, { ...scene(), actors: [...scene().actors, createActor("lamp", "Lamp")] }));
    expect(selection()).toEqual(["lamp", "rock"]);
  });
});
