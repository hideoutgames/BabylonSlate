import { describe, expect, it, vi } from "vitest";
import {
  classHeaderMeta,
  createActor,
  createDefaultScene,
  createDefaultSceneLayer,
  documentId,
  MAIN_SCENE_FILE,
  normalizeSceneLayer,
  sceneLayerToEditorScene,
  type DocumentRef,
  type ProjectStorage,
  type SerializedActor,
  type SerializedComponent,
  type SerializedGraph,
  type SerializedScene,
} from "@haptic/core";
import { appendJournalLines, readJournalLines, sealJournalForRecovery } from "@haptic/assets";
import {
  commandToJournalPayload,
  DEFAULT_EDIT_BYTE_BUDGET,
  EditSession,
  serializeJournalLine,
  SetAssetDocumentCommand,
  SetSceneNameCommand,
  resolveJournalLines,
} from "@haptic/edit";
import { FakeLockProvider } from "@haptic/source-control";
import { MemoryStorageAdapter } from "@haptic/vfs";
import { MANUAL_SOURCE_CONTROL, signedInHosts } from "../testing/source-control-hosts";
import { JournalBuffer } from "../lib/journal-buffer";
import { DocumentEditingService } from "./document-editing-service";
import { DocumentService } from "./document-service";
import type { ProjectService } from "./project-service";
import { classIdForGraphPath } from "./script-compiler";
import { SourceControlService } from "./source-control-service";

const LOCKED_PLUGIN = {
  folderPath: "plugins/Locked",
  settingsPath: "plugins/Locked/plugin.json",
  readOnly: true,
};

/** A loaded document, as read back from its JSON file. */
function fromDisk<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function createEditing(options: {
  maxBytes?: number;
  derivedStorage?: () => Promise<ProjectStorage>;
  onRecoveryResolved?: () => void;
  sourceControl?: SourceControlService;
  scheduleDebouncedSave?: () => void;
  registry?: unknown;
} = {}) {
  const documents = new DocumentService();
  const editSession = new EditSession({ maxBytes: options.maxBytes ?? DEFAULT_EDIT_BYTE_BUDGET });
  const files = new Map<string, unknown>();
  const project = {
    guid: "project-guid",
    plugins: [LOCKED_PLUGIN],
    registry: options.registry ?? null,
    registryGeneration: 0,
    loadDocument: vi.fn(async (_kind: string, path: string) => fromDisk(files.get(path))),
  } as unknown as ProjectService;
  const journalLines: Array<{ docId: string; command: { type: string } }> = [];
  const journal = new JournalBuffer(async (_guid, lines) => {
    journalLines.push(...lines.map((line) => JSON.parse(line) as (typeof journalLines)[number]));
  });
  const historyCleared: string[] = [];
  const editing = new DocumentEditingService({
    documents,
    editSession,
    project,
    sourceControl: options.sourceControl ?? new SourceControlService(),
    journal,
    derivedStorage: options.derivedStorage ?? (() => Promise.reject(new Error("Recovery is not part of these tests."))),
    bump: () => {},
    scheduleDebouncedSave: options.scheduleDebouncedSave ?? (() => {}),
    onHistoryCleared: (id) => historyCleared.push(id),
    stepLinkedDocument: () => {},
    registryTick: () => 0,
    isProjectDirty: () => false,
    onRecoveryResolved: options.onRecoveryResolved ?? (() => {}),
  });
  const open = async (ref: DocumentRef, content: unknown) => {
    files.set(ref.path, content);
    return documents.openDocument(project, ref, null, true);
  };
  const journaled = async () => {
    await journal.flush();
    return journalLines.map((line) => ({ docId: line.docId, type: line.command.type }));
  };
  return { documents, editSession, editing, files, historyCleared, open, journaled, journalLines, project };
}

const SCENE_REF: DocumentRef = { kind: "scene", path: MAIN_SCENE_FILE, label: "Main" };
const SCENE_ID = documentId(SCENE_REF);

describe("DocumentEditingService", () => {
  it("records a scene edit no delta represents as one undoable, journalled replacement", async () => {
    const { documents, editing, open, journaled } = createEditing();
    await open(SCENE_REF, createDefaultScene("2d"));
    const before = documents.getDocument(SCENE_ID)!.content as SerializedScene;
    const after = structuredClone(before);
    (after.actors[0] as SerializedActor & { tags?: string[] }).tags = ["enemy"];

    expect(await editing.applySceneChange(SCENE_ID, after)).toBe(true);
    expect(documents.getDocument(SCENE_ID)!.content).toEqual(after);
    expect(documents.getDocument(SCENE_ID)!.dirty).toBe(true);
    expect(await journaled()).toEqual([{ docId: SCENE_ID, type: "scene.replace" }]);

    editing.stepHistory("undo");
    expect(documents.getDocument(SCENE_ID)!.content).toEqual(before);
    expect(documents.getDocument(SCENE_ID)!.dirty).toBe(false);
    editing.stepHistory("redo");
    expect(documents.getDocument(SCENE_ID)!.content).toEqual(after);
  });

  it.each<[string, (actor: SerializedActor, value: number) => SerializedActor]>([
    ["a Class variable value", (actor, value) => ({ ...actor, variables: { "member-speed": value } })],
    ["a Scene Layer slot", (actor, value) => ({ ...actor, layoutSlot: { paddingLeft: value } })],
    ["Size Limits", (actor, value) => ({ ...actor, layoutSize: { minWidth: value } })],
    ["a Render Transform", (actor, value) => ({ ...actor, renderTransform: { translation: [value, 0], rotation: 0, scale: [1, 1], shear: [0, 0], pivot: [0.5, 0.5] } })],
    ["a component's Class variable value", (actor, value) => ({ ...actor, components: [{ ...actor.components[0]!, variables: { "member-max": value } }] })],
    ["a component's Material Instance", (actor, value) => ({ ...actor, components: [{ ...actor.components[0]!,
      materialInstance: { materialGuid: "surface", parameters: { Gain: { kind: "float", value } } } }] })],
  ])("makes a drag of %s one Undo step on a placed copy, and journals no whole Scene", async (_field, sample) => {
    const { documents, editSession, editing, open, journaled } = createEditing();
    const box = (id: string): SerializedComponent => ({ id, classId: "MeshComponent", properties: { meshKind: "box" }, parentId: null,
      transform: { position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] } });
    await open({ kind: "graph", path: "assets/Hero.class.hasset", label: "Hero" }, { nodes: [], edges: [], components: [box("body")] });
    const copy = { ...createActor("hero", "Hero", { classId: "Hero" }), components: [{ ...box("hero-body"), sourceId: "body" }] };
    await open(SCENE_REF, { ...createDefaultScene(), actors: [copy] });
    const scene = () => documents.getDocument(SCENE_ID)!.content as SerializedScene;
    await editing.applySceneChange(SCENE_ID, { ...scene(), name: "Earlier" });
    editSession.getStack(SCENE_ID).endGesture();
    const before = scene();

    for (const value of [1, 2, 3]) await editing.applySceneChange(SCENE_ID, { ...scene(), actors: [sample(scene().actors[0]!, value)] });
    expect(editSession.getStack(SCENE_ID).undoDepth).toBe(2);
    expect((await journaled()).map((line) => line.type)).not.toContain("scene.replace");
    const dragged = scene();
    editing.stepHistory("undo", SCENE_ID);
    expect(scene()).toEqual(before);
    editing.stepHistory("redo", SCENE_ID);
    expect(scene()).toEqual(dragged);
  });

  it("refuses a scene edit that would repeat an actor id", async () => {
    const { documents, editing, open, journaled } = createEditing();
    await open(SCENE_REF, createDefaultScene("2d"));
    const before = documents.getDocument(SCENE_ID)!.content as SerializedScene;
    const copy = { ...structuredClone(before.actors[0]!), name: "Copy" };
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      expect(await editing.applySceneChange(SCENE_ID, { ...before, actors: [...before.actors, copy] })).toBe(false);
      expect(error).toHaveBeenCalledWith(expect.objectContaining({ message: expect.stringContaining(`duplicate actor id "${copy.id}"`) }));
    } finally { error.mockRestore(); }
    expect(documents.getDocument(SCENE_ID)!.content).toBe(before);
    expect(documents.getDocument(SCENE_ID)!.dirty).toBe(false);
    expect(await journaled()).toEqual([]);
  });

  it("applies asset edits over the Undo memory limit, clears history and reports it once per gesture", async () => {
    const { documents, editSession, editing, historyCleared, open } = createEditing({ maxBytes: 1_000 });
    const ref: DocumentRef = { kind: "material", path: "assets/Rock.material.hasset", label: "Rock" };
    const id = await open(ref, { name: "Rock", roughness: 0.5 });
    await editing.applyAssetDocumentChange(id, { name: "Rock", roughness: 0.6 });
    expect(editSession.getStack(id).canUndo).toBe(true);

    const large = (fill: string) => ({ name: "Rock", roughness: 0.6, notes: fill.repeat(2_000) });
    expect(await editing.applyAssetDocumentChange(id, large("a"), "notes")).toBe(true);
    expect(await editing.applyAssetDocumentChange(id, large("b"), "notes")).toBe(true);
    expect(documents.getDocument(id)!.content).toEqual(large("b"));
    expect(editSession.getStack(id).canUndo).toBe(false);
    expect(historyCleared).toEqual([id]);

    // A new gesture over the limit is reported again.
    editSession.getStack(id).endGesture();
    await editing.applyAssetDocumentChange(id, large("c"), "notes");
    expect(historyCleared).toEqual([id, id]);
  });

  it("records a Tilemap edit as the chunks it changed, undoes it back to clean and ignores a commit that changes nothing", async () => {
    const { documents, editSession, editing, open, journaled } = createEditing();
    const ref: DocumentRef = { kind: "tilemap", path: "assets/Level.tilemap.hasset", label: "Level" };
    const chunk = (cx: number, gid: number) => ({ cx, cy: 0, tiles: Array<number>(16).fill(gid) });
    const id = await open(ref, {
      tilesets: [], tileWidth: 16, tileHeight: 16, width: 8, height: 4, chunkSize: 4,
      layers: [{ id: "layer-1", name: "Ground", visible: true, collision: true, sortingLayer: "Default", orderInLayer: 0, parallax: { x: 1, y: 1 }, chunks: [chunk(0, 1), chunk(1, 2)] }],
    });
    const saved = documents.getDocument(id)!.content as { layers: Array<{ chunks: unknown[] }> };
    const layer = saved.layers[0]!;
    const painted = { ...saved, layers: [{ ...layer, chunks: [layer.chunks[0], chunk(1, 3)] }] };

    expect(await editing.applyAssetDocumentChange(id, painted, "tilemap-stroke:1")).toBe(true);
    const content = documents.getDocument(id)!.content as typeof saved;
    expect(content).toEqual(painted);
    // The untouched chunk is shared with the saved document, not cloned.
    expect(content.layers[0]!.chunks[0]).toBe(layer.chunks[0]);
    expect(editSession.getStack(id).historyBytes).toBeLessThan(400);
    expect(await journaled()).toEqual([{ docId: id, type: "asset.patchTilemap" }]);
    // A commit equal to the document, as the panels send after a refresh, adds nothing and is no refusal.
    expect(await editing.applyAssetDocumentChange(id, { ...content })).toBe(true);
    expect(editSession.getStack(id).undoDepth).toBe(1);

    editing.stepHistory("undo", id);
    expect(documents.getDocument(id)!.content).toEqual(saved);
    expect(documents.getDocument(id)!.dirty).toBe(false);
    editing.stepHistory("redo", id);
    expect(documents.getDocument(id)!.content).toEqual(painted);
  });

  it("keeps a Tilemap field drag without a host merge key as one Undo step, and another field apart", async () => {
    const { documents, editSession, editing, open } = createEditing();
    const ref: DocumentRef = { kind: "tilemap", path: "assets/Level.tilemap.hasset", label: "Level" };
    const id = await open(ref, {
      tilesets: [], tileWidth: 16, tileHeight: 16, width: 8, height: 4, chunkSize: 4,
      layers: [{ id: "layer-1", name: "Ground", visible: true, collision: true, sortingLayer: "Default", orderInLayer: 0, parallax: { x: 1, y: 1 }, chunks: [] }],
    });
    const withLayer = (patch: Record<string, unknown>) => {
      const map = documents.getDocument(id)!.content as { layers: Array<Record<string, unknown>> };
      return { ...map, layers: [{ ...map.layers[0], ...patch }] };
    };
    for (let order = 1; order <= 20; order++) await editing.applyAssetDocumentChange(id, withLayer({ orderInLayer: order }));
    expect(editSession.getStack(id).undoDepth).toBe(1);
    await editing.applyAssetDocumentChange(id, withLayer({ visible: false }));
    expect(editSession.getStack(id).undoDepth).toBe(2);

    editing.stepHistory("undo", id);
    editing.stepHistory("undo", id);
    expect((documents.getDocument(id)!.content as { layers: Array<{ orderInLayer: number }> }).layers[0]!.orderInLayer).toBe(0);
    expect(documents.getDocument(id)!.dirty).toBe(false);
  });

  it("keeps a pin default scrub on several selected nodes as one Undo step", async () => {
    const { documents, editSession, editing, open } = createEditing();
    const node = (id: string, a: number) => ({ id, type: "math.add", position: { x: 0, y: 0 }, data: { "default:a": a } });
    const withA = (a: number): SerializedGraph => ({ nodes: [node("add-1", a), node("add-2", a + 2)], edges: [] });
    const id = await open({ kind: "graph", path: "assets/Hero.class.hasset", label: "Hero" }, withA(1));
    const saved = documents.getDocument(id)!.content;

    for (const value of [2, 3, 4]) expect(await editing.applyGraphChange(id, withA(value))).toBe(true);
    expect(editSession.getStack(id).undoDepth).toBe(1);
    editing.stepHistory("undo", id);
    expect(documents.getDocument(id)!.content).toEqual(saved);
  });

  it("keeps a Class component slider drag as one Undo step from its start to its end value", async () => {
    const { documents, editSession, editing, open } = createEditing();
    const text = (id: string, size: number): SerializedComponent =>
      ({ id, classId: "2DTextComponent", parentId: null, properties: { text: id, size } });
    const id = await open({ kind: "graph", path: "assets/Hud.class.hasset", label: "Hud" },
      { nodes: [], edges: [], components: [text("title", 32), text("subtitle", 16)] });
    const sizes = () => (documents.getDocument(id)!.content as SerializedGraph).components!.map((c) => c.properties.size);
    // The Inspector's update: the dragged component changes, the others keep their identity.
    const setSizes = (next: Record<string, number>) => {
      const graph = documents.getDocument(id)!.content as SerializedGraph;
      return editing.applyGraphChange(id, {
        ...graph,
        components: graph.components!.map((c) => c.id in next ? { ...c, properties: { ...c.properties, size: next[c.id] } } : c),
      });
    };

    for (const size of [33, 41, 50, 64]) expect(await setSizes({ title: size })).toBe(true);
    expect(editSession.getStack(id).undoDepth).toBe(1);
    editing.stepHistory("undo", id);
    expect(sizes()).toEqual([32, 16]);
    editing.stepHistory("redo", id);
    expect(sizes()).toEqual([64, 16]);

    // A multi-selection drag is one step that restores each component's own size.
    editSession.getStack(id).endGesture();
    for (const size of [70, 80]) expect(await setSizes({ title: size, subtitle: size })).toBe(true);
    expect(editSession.getStack(id).undoDepth).toBe(2);
    editing.stepHistory("undo", id);
    expect(sizes()).toEqual([64, 16]);
  });

  it("keeps an asset field drag as one Undo step without a host merge key, and another field apart", async () => {
    const { documents, editSession, editing, open } = createEditing();
    const id = await open({ kind: "material", path: "assets/Rock.material.hasset", label: "Rock" },
      { name: "Rock", roughness: 0.5, metallic: 0 });
    const content = () => documents.getDocument(id)!.content as Record<string, unknown>;

    for (const roughness of [0.55, 0.7, 0.9]) {
      expect(await editing.applyAssetDocumentChange(id, { ...content(), roughness })).toBe(true);
    }
    expect(editSession.getStack(id).undoDepth).toBe(1);
    expect(await editing.applyAssetDocumentChange(id, { ...content(), metallic: 1 })).toBe(true);
    expect(editSession.getStack(id).undoDepth).toBe(2);
    editing.stepHistory("undo", id);
    editing.stepHistory("undo", id);
    expect(content()).toEqual({ name: "Rock", roughness: 0.5, metallic: 0 });
  });

  it("makes a Reroute knot inserted on a wire one Undo step that brings the original wire back", async () => {
    const { documents, editSession, editing, open } = createEditing();
    const node = (id: string, type: string, x: number, data: Record<string, unknown> = {}) =>
      ({ id, type, position: { x, y: 0 }, data });
    const wire = (id: string, source: string, sourceHandle: string, target: string, targetHandle: string) =>
      ({ id, source, sourceHandle, target, targetHandle });
    const original: SerializedGraph = {
      nodes: [node("begin", "flow.event.beginPlay", 0), node("print", "debug.print", 400)],
      edges: [wire("x", "begin", "execOut", "print", "execIn")],
    };
    const id = await open({ kind: "graph", path: "assets/Hero.class.hasset", label: "Hero" }, original);
    const saved = documents.getDocument(id)!.content;
    // What GraphEditor commits when a wire is double-clicked: the knot and its two wires replace the wire.
    const knotted = (knotId: string, from: SerializedGraph, edgeId: string): SerializedGraph => {
      const split = from.edges.find((edge) => edge.id === edgeId)!;
      return {
        nodes: [...from.nodes, node(knotId, "flow.reroute", 200, { __reroute: true })],
        edges: [
          ...from.edges.filter((edge) => edge.id !== edgeId),
          wire(`${knotId}-in`, split.source, split.sourceHandle!, knotId, "in"),
          wire(`${knotId}-out`, knotId, "out", split.target, split.targetHandle!),
        ],
      };
    };
    const once = knotted("knot-1", original, "x");
    expect(await editing.applyGraphChange(id, once)).toBe(true);
    expect(editSession.getStack(id).undoDepth).toBe(1);
    // A second knot is its own step.
    expect(await editing.applyGraphChange(id, knotted("knot-2", once, "knot-1-out"))).toBe(true);
    expect(editSession.getStack(id).undoDepth).toBe(2);

    editing.stepHistory("undo", id);
    expect(documents.getDocument(id)!.content).toEqual(once);
    editing.stepHistory("undo", id);
    expect(documents.getDocument(id)!.content).toEqual(saved);
    expect((documents.getDocument(id)!.content as SerializedGraph).edges.map((edge) => edge.id)).toEqual(["x"]);
  });

  it("keeps a component scrub or rename on several selected actors as one Undo step, and a new gesture apart", async () => {
    const { documents, editSession, editing, open } = createEditing();
    const light = (actorId: string, range: number) => createActor(actorId, actorId, {
      components: [{ id: `${actorId}-light`, classId: "LightComponent", properties: { range } }],
    });
    const scene = (range: number, names = ["a", "b"]): SerializedScene => ({
      ...createDefaultScene("3d"),
      actors: [light("a", range), light("b", range + 10)].map((actor, index) => ({ ...actor, name: names[index]! })),
    });
    await open(SCENE_REF, scene(1));
    const saved = documents.getDocument(SCENE_ID)!.content;

    for (const range of [2, 3, 4]) expect(await editing.applySceneChange(SCENE_ID, scene(range))).toBe(true);
    expect(editSession.getStack(SCENE_ID).undoDepth).toBe(1);
    for (const name of ["R", "Re"]) expect(await editing.applySceneChange(SCENE_ID, scene(4, [name, name]))).toBe(true);
    expect(editSession.getStack(SCENE_ID).undoDepth).toBe(2);
    editSession.getStack(SCENE_ID).endGesture();
    expect(await editing.applySceneChange(SCENE_ID, scene(4, ["Red", "Red"]))).toBe(true);
    expect(editSession.getStack(SCENE_ID).undoDepth).toBe(3);
    for (let step = 0; step < 3; step += 1) editing.stepHistory("undo", SCENE_ID);
    expect(documents.getDocument(SCENE_ID)!.content).toEqual(saved);
  });

  it.each([
    {
      kind: "graph" as const,
      content: { nodes: [], edges: [] } as SerializedGraph,
      apply: (editing: DocumentEditingService, id: string, content: unknown) =>
        editing.applyGraphChange(id, {
          ...(content as SerializedGraph),
          members: [{ id: "speed", kind: "variable", name: "Speed", typeId: "float", defaultValue: 1 }],
        }),
    },
    {
      kind: "material" as const,
      content: { name: "Rock", roughness: 0.5 },
      apply: (editing: DocumentEditingService, id: string, content: unknown) =>
        editing.applyAssetDocumentChange(id, { ...(content as Record<string, unknown>), roughness: 0.9 }),
    },
  ])("refuses a $kind edit inside a read-only plugin and leaves it unchanged", async ({ kind, content, apply }) => {
    const { documents, editing, open, journaled } = createEditing();
    const lockedId = await open({ kind, path: "plugins/Locked/Asset.hasset", label: "Locked" }, content);
    const editableId = await open({ kind, path: "assets/Asset.hasset", label: "Editable" }, content);
    const locked = documents.getDocument(lockedId)!.content;

    expect(await apply(editing, lockedId, locked)).toBe(false);
    expect(documents.getDocument(lockedId)!.content).toBe(locked);
    expect(documents.getDocument(lockedId)!.dirty).toBe(false);
    expect(await apply(editing, editableId, documents.getDocument(editableId)!.content)).toBe(true);
    expect((await journaled()).map((line) => line.docId)).toEqual([editableId]);
  });

  it.each([
    { scene: "a writable Scene", path: "assets/Level.hasset", teammateLock: false },
    { scene: "a read-only plugin Scene", path: "plugins/Locked/Level.hasset", teammateLock: false },
    { scene: "a Scene a teammate locked", path: "assets/Level.hasset", teammateLock: true },
  ])("refreshes the instances of $scene as it opens without leaving it for Save or taking its lock", async ({ path, teammateLock }) => {
    const fake = new FakeLockProvider();
    if (teammateLock) fake.addTheirs(path, "Teammate");
    const sourceControl = new SourceControlService();
    const saves = vi.fn();
    try {
      await sourceControl.configure({
        settings: MANUAL_SOURCE_CONTROL, projectKey: "project-guid",
        platform: "web", testMode: true, hosts: await signedInHosts(), fake,
      });
      sourceControl.pausePolling();
      await sourceControl.refresh();
      const { documents, editing, open } = createEditing({ sourceControl, scheduleDebouncedSave: saves });
      const classPath = "assets/Hero.class.hasset";
      const sprite: SerializedComponent = { id: "component-sprite", classId: "SpriteComponent", properties: {}, parentId: null };
      await open({ kind: "graph", path: classPath, label: "Hero" }, { nodes: [], edges: [], components: [sprite] });
      const instance = createActor("hero", "Hero", { classId: classIdForGraphPath(classPath) });
      const sceneId = await open({ kind: "scene", path, label: "Level" }, { ...createDefaultScene("2d"), actors: [instance] });
      sourceControl.onOpenDocument(path);

      await editing.syncPrefabInstances({ documentIds: [sceneId] });
      const synced = documents.getDocument(sceneId)!;
      expect((synced.content as SerializedScene).actors[0]!.components.map((component) => component.sourceId))
        .toEqual([sprite.id]);
      // Not an edit: nothing to save, and no lock taken.
      expect(synced.dirty).toBe(false);
      expect(saves).not.toHaveBeenCalled();
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(sourceControl.lockStateForPath(path)).toBe(teammateLock ? "theirs" : null);
    } finally { sourceControl.dispose(); }
  });

  it("leaves a Scene, its Undo history and Auto-Save alone when its instances differ from the Class only by key order", async () => {
    const saves = vi.fn();
    const { documents, editSession, editing, open } = createEditing({ scheduleDebouncedSave: saves });
    const classPath = "assets/Hero.class.hasset";
    const properties = { speed: 2, tint: { r: 1, g: 0.5, b: 0 }, mode: "walk" };
    const sprite: SerializedComponent = {
      id: "component-sprite", classId: "SpriteComponent", properties, parentId: null,
      transform: { position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
    };
    await open({ kind: "graph", path: classPath, label: "Hero" }, { nodes: [], edges: [], components: [sprite] });
    // The same row as sync writes it, with every object's keys in another order.
    const instanceRow: SerializedComponent = {
      sourceId: sprite.id,
      transform: { scale: [1, 1, 1], rotation: [0, 0, 0, 1], position: [0, 0, 0] },
      parentId: null,
      properties: { mode: "walk", tint: { b: 0, g: 0.5, r: 1 }, speed: 2 },
      classId: "SpriteComponent",
      id: "hero-SpriteComponent-1",
    };
    const instance = { ...createActor("hero", "Hero", { classId: classIdForGraphPath(classPath) }), components: [instanceRow] };
    const sceneId = await open(
      { kind: "scene", path: "assets/Level.scene.hasset", label: "Level" },
      { ...createDefaultScene("2d"), actors: [instance] },
    );
    const edited = { ...(documents.getDocument(sceneId)!.content as SerializedScene), name: "Edited" };
    expect(await editing.applySceneChange(sceneId, edited)).toBe(true);
    const opened = documents.getDocument(sceneId)!.content;
    saves.mockClear();

    await editing.syncPrefabInstances({ documentIds: [sceneId] });

    expect(documents.getDocument(sceneId)!.content).toBe(opened);
    expect(editSession.getStack(sceneId).canUndo).toBe(true);
    expect(saves).not.toHaveBeenCalled();
  });

  describe("Root Scale of the Classes and Prefabs of an open Scene", () => {
    const basePath = "assets/Crate.class.hasset";
    const childPath = "assets/Big Crate.class.hasset";
    const prefabPath = "assets/Rock.prefab.hasset";
    const box: SerializedComponent = {
      id: "body", classId: "MeshComponent", properties: { meshKind: "box" }, parentId: null,
      transform: { position: [1, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
    };
    const copyOf = (id: string, classId: string, extra: Partial<SerializedActor> = {}): SerializedActor => ({
      ...createActor(id, id, { classId }),
      components: [{ ...structuredClone(box), id: `${id}-body`, sourceId: "body" }],
      ...extra,
    });
    /** The scene's copies' row transforms, by actor. */
    const rows = (documents: DocumentService) => (documents.getDocument(SCENE_ID)!.content as SerializedScene).actors
      .map((actor) => [actor.id, actor.components[0]!.transform!.position[0], actor.components[0]!.transform!.scale[0]]);
    const registry = (project: ProjectService, listed: Array<{ path: string; header: Record<string, unknown> }>) => {
      const assets = listed.map((asset) => ({ ...asset, rootId: "project" }));
      (project as unknown as { registry: unknown }).registry = {
        list: () => assets, getByPath: (path: string) => assets.find((asset) => asset.path === path), getByGuid: () => undefined,
      };
    };

    it("rescales a Class's copies, and a subclass's that inherits it, without an Undo step of the Scene; Class Undo and Redo follow", async () => {
      const { documents, editSession, editing, open, project } = createEditing();
      const base: SerializedGraph = { nodes: [], edges: [], components: [box] };
      registry(project, [
        { path: basePath, header: { type: "Class", name: "Crate", guid: "crate", parentClass: "Actor", payload: classHeaderMeta(base) } },
        { path: childPath, header: { type: "Class", name: "Big Crate", guid: "big-crate", parentClass: classIdForGraphPath(basePath), payload: classHeaderMeta({}) } },
      ]);
      const baseId = await open({ kind: "graph", path: basePath, label: "Crate" }, base);
      await open(SCENE_REF, { ...createDefaultScene(), actors: [copyOf("crate", classIdForGraphPath(basePath)), copyOf("big", classIdForGraphPath(childPath))] });

      expect(await editing.applyGraphChange(baseId, { ...base, actorDefaults: { rootScale: [2, 2, 2] } })).toBe(true);
      expect(rows(documents)).toEqual([["crate", 2, 2], ["big", 2, 2]]);
      expect(editSession.getStack(SCENE_ID).undoDepth).toBe(0);

      editing.stepHistory("undo", baseId);
      await vi.waitFor(() => expect(rows(documents)).toEqual([["crate", 1, 1], ["big", 1, 1]]));
      editing.stepHistory("redo", baseId);
      await vi.waitFor(() => expect(rows(documents)).toEqual([["crate", 2, 2], ["big", 2, 2]]));
    });

    it("rescales a Prefab asset's copies when its Root Scale changes, and back on Undo", async () => {
      const { documents, editing, open, project } = createEditing();
      registry(project, [{ path: prefabPath, header: { type: "Prefab", name: "Rock", guid: "rock", payload: { components: [box] } } }]);
      const prefabId = await open({ kind: "prefab", path: prefabPath, label: "Rock" }, { components: [box] });
      await open(SCENE_REF, { ...createDefaultScene(), actors: [copyOf("rock", "Actor", { prefabGuid: "rock" })] });

      expect(await editing.applyAssetDocumentChange(prefabId, { components: [box], rootScale: [3, 3, 3] })).toBe(true);
      expect(rows(documents)).toEqual([["rock", 3, 3]]);
      editing.stepHistory("undo", prefabId);
      await vi.waitFor(() => expect(rows(documents)).toEqual([["rock", 1, 1]]));
    });
  });

  describe("Class instances in an open Scene Layer", () => {
    const classPath = "assets/Health Bar.class.hasset";
    const classRef: DocumentRef = { kind: "graph", path: classPath, label: "Health Bar" };
    const layerRef: DocumentRef = { kind: "scene-layer", path: "assets/Hud.scenelayer.hasset", label: "Hud" };
    const identity = { position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] } as SerializedComponent["transform"];
    const panel: SerializedComponent = { id: "panel", classId: "2DPanelComponent", properties: { marginLeft: 0.1, marginRight: 0.1 }, parentId: null };
    const label: SerializedComponent = { id: "label", classId: "2DTextComponent", properties: { text: "HP" }, parentId: "panel" };
    const graph = (components: SerializedComponent[]): SerializedGraph => ({ nodes: [], edges: [], components });
    /** The instance as placed from `[panel]`, with the instance's own right margin. */
    const placed = (marginLeft = 0.1): SerializedActor => ({
      ...createActor("bar", "Health Bar", { classId: classIdForGraphPath(classPath) }),
      components: [{
        id: "bar-2DPanelComponent-1", classId: "2DPanelComponent", sourceId: "panel", parentId: null, transform: identity,
        properties: { marginLeft, marginRight: 0.4 }, overrideKeys: ["marginRight"],
      }],
    });
    const layerWith = (actor: SerializedActor) => ({ ...createDefaultSceneLayer(), actors: [actor] });
    const LAYER_ID = documentId(layerRef);
    const instanceRows = (documents: DocumentService, id = LAYER_ID) =>
      (documents.getDocument(id)!.content as SerializedScene).actors[0]!.components;
    const rowsOf = (documents: DocumentService) =>
      instanceRows(documents).map((row) => [row.sourceId, row.properties]);
    /** A registry stub listing saved Class headers; `parentClass` names the parent class id. */
    const withClassHeaders = (project: ProjectService, classes: Array<{ path: string; parentClass: string; components?: SerializedComponent[] }>) => {
      const assets = classes.map(({ path, parentClass, components }) => ({
        path, rootId: "project",
        header: { type: "Class", name: path, guid: `guid:${path}`, parentClass, payload: classHeaderMeta(components ? { components } : {}) },
      }));
      (project as unknown as { registry: unknown }).registry = {
        list: () => assets, getByPath: (path: string) => assets.find((asset) => asset.path === path), getByGuid: () => undefined,
      };
      return assets;
    };

    it("follows the Class's component edits, keeping instance overrides, with no Undo step or unsaved change in the layer", async () => {
      const { documents, editSession, editing, open, journaled } = createEditing();
      const classId = await open(classRef, graph([panel]));
      await open(layerRef, layerWith(placed()));
      const opened = structuredClone(documents.getDocument(LAYER_ID)!.content);

      expect(await editing.applyGraphChange(classId, graph([{ ...panel, properties: { marginLeft: 0.25, marginRight: 0.2 } }, label]))).toBe(true);

      expect(rowsOf(documents)).toEqual([
        ["panel", { marginLeft: 0.25, marginRight: 0.4 }],
        ["label", { text: "HP" }],
      ]);
      // The new row hangs under the instance's own panel row.
      expect(instanceRows(documents)[1]!.parentId).toBe("bar-2DPanelComponent-1");
      expect(documents.getDocument(LAYER_ID)!.dirty).toBe(false);
      expect(editSession.getStack(LAYER_ID).undoDepth).toBe(0);
      expect((await journaled()).map((line) => line.docId)).toEqual([classId]);

      // Undo in the Class leaves the layer as it was: same content, clean, no history.
      editing.stepHistory("undo", classId);
      await vi.waitFor(() => expect(documents.getDocument(LAYER_ID)!.content).toEqual(opened));
      expect(documents.getDocument(LAYER_ID)!.dirty).toBe(false);
      expect(editSession.getStack(LAYER_ID).undoDepth).toBe(0);
    });

    it("keeps a layer's own edits, history and saved point through a Class edit and its Undo", async () => {
      const { documents, editSession, editing, open } = createEditing();
      const classId = await open(classRef, graph([panel]));
      await open(layerRef, layerWith(placed()));
      const saved = documents.getDocument(LAYER_ID)!.content as SerializedScene;
      await editing.applySceneChange(LAYER_ID, { ...saved, actors: saved.actors.map((actor) => ({ ...actor, name: "Renamed" })) });

      await editing.applyGraphChange(classId, graph([panel, label]));
      expect(rowsOf(documents).map(([sourceId]) => sourceId)).toEqual(["panel", "label"]);
      expect(documents.getDocument(LAYER_ID)!.dirty).toBe(true);
      expect(editSession.getStack(LAYER_ID).undoDepth).toBe(1);

      editing.stepHistory("undo", classId);
      await vi.waitFor(() => expect(rowsOf(documents).map(([sourceId]) => sourceId)).toEqual(["panel"]));
      expect(editSession.getStack(LAYER_ID).undoDepth).toBe(1);
      expect(documents.getDocument(LAYER_ID)!.dirty).toBe(true);

      // Back at the saved point with the Class's row still synced: the layer is clean.
      await editing.applyGraphChange(classId, graph([panel, label]));
      editing.stepHistory("undo", LAYER_ID);
      expect((documents.getDocument(LAYER_ID)!.content as SerializedScene).actors[0]!.name).toBe(saved.actors[0]!.name);
      expect(rowsOf(documents).map(([sourceId]) => sourceId)).toEqual(["panel", "label"]);
      expect(documents.getDocument(LAYER_ID)!.dirty).toBe(false);
    });

    it("follows Undo and Redo in the Class tab", async () => {
      const { documents, editing, open } = createEditing();
      const classId = await open(classRef, graph([panel]));
      await open(layerRef, layerWith(placed()));
      await editing.applyGraphChange(classId, graph([panel, label]));

      editing.stepHistory("undo", classId);
      await vi.waitFor(() => expect(rowsOf(documents)).toEqual([["panel", { marginLeft: 0.1, marginRight: 0.4 }]]));
      editing.stepHistory("redo", classId);
      await vi.waitFor(() => expect(rowsOf(documents).map(([sourceId]) => sourceId)).toEqual(["panel", "label"]));
    });

    it("takes a Class's first component from its instances with Undo, and gives it back with what they set with Redo", async () => {
      const { documents, editing, open, project } = createEditing();
      withClassHeaders(project, [{ path: classPath, parentClass: "SceneLayerActor" }]);
      // A Scene Layer Actor Class starts without a component list.
      const classId = await open(classRef, { nodes: [], edges: [] });
      await open(layerRef, layerWith({ ...placed(), components: [{ ...label, id: "own", parentId: null }] }));
      await editing.applyGraphChange(classId, graph([panel]));
      const layer = documents.getDocument(LAYER_ID)!.content as SerializedScene;
      await editing.applySceneChange(LAYER_ID, { ...layer, actors: layer.actors.map((actor) => ({
        ...actor, components: actor.components.map((row) => row.sourceId ? { ...row, properties: { ...row.properties, marginRight: 0.4 } } : row),
      })) });
      expect(rowsOf(documents)).toEqual([["panel", { marginLeft: 0.1, marginRight: 0.4 }], [undefined, { text: "HP" }]]);

      editing.stepHistory("undo", classId);
      expect(rowsOf(documents)).toEqual([[undefined, { text: "HP" }]]);
      editing.stepHistory("redo", classId);
      expect(rowsOf(documents)).toEqual([["panel", { marginLeft: 0.1, marginRight: 0.4 }], [undefined, { text: "HP" }]]);
    });

    it("leaves out the rows of a Class without components when a Scene Undo brings an instance back", async () => {
      const { documents, editing, open, project } = createEditing();
      withClassHeaders(project, [{ path: classPath, parentClass: "SceneLayerActor" }]);
      const classId = await open(classRef, { nodes: [], edges: [] });
      await open(layerRef, layerWith({ ...placed(), components: [] }));
      await editing.applyGraphChange(classId, graph([panel]));
      const layer = documents.getDocument(LAYER_ID)!.content as SerializedScene;
      expect(rowsOf(documents)).toHaveLength(1);
      await editing.applySceneChange(LAYER_ID, { ...layer, actors: [] });
      editing.stepHistory("undo", classId);
      editing.stepHistory("undo", LAYER_ID);
      expect(rowsOf(documents)).toEqual([]);
      // The component is back: so is its row.
      editing.stepHistory("redo", classId);
      expect(rowsOf(documents)).toHaveLength(1);
    });

    it("drops the rows a closed Class without components left in an instance, only once its file says it has none", async () => {
      const { documents, editing, files, open, project } = createEditing();
      const read = vi.mocked(project.loadDocument);
      withClassHeaders(project, [{ path: classPath, parentClass: "Meter" }, { path: "assets/Meter.class.hasset", parentClass: "SceneLayerActor" }]);
      files.set(classPath, { nodes: [], edges: [] });
      // Its header lists no components, but its file has one: a file the editor did not write.
      files.set("assets/Meter.class.hasset", graph([panel]));
      await open(layerRef, layerWith(placed()));
      read.mockClear();
      await editing.syncPrefabInstances();
      await editing.syncPrefabInstances({ documentIds: [LAYER_ID] });
      expect(rowsOf(documents)).toEqual([["panel", { marginLeft: 0.1, marginRight: 0.4 }]]);
      // Each file was read once.
      expect(read.mock.calls.map(([, path]) => path).sort()).toEqual([classPath, "assets/Meter.class.hasset"].sort());

      // Meter's file is written again, without components.
      files.set("assets/Meter.class.hasset", { nodes: [], edges: [] });
      withClassHeaders(project, [{ path: classPath, parentClass: "Meter" }, { path: "assets/Meter.class.hasset", parentClass: "SceneLayerActor" }]);
      // A read that fails says nothing, and is tried again.
      read.mockRejectedValueOnce(new Error("Storage unavailable"));
      await editing.syncPrefabInstances({ classIds: ["Meter", classIdForGraphPath(classPath)] });
      expect(rowsOf(documents)).toHaveLength(1);
      await editing.syncPrefabInstances({ classIds: ["Meter", classIdForGraphPath(classPath)] });
      expect(rowsOf(documents)).toEqual([]);
      expect(documents.getDocument(LAYER_ID)!.dirty).toBe(false);

      // An ancestor whose file is gone could have given them.
      const gone = createEditing();
      withClassHeaders(gone.project, [{ path: classPath, parentClass: "Meter" }]);
      gone.files.set(classPath, { nodes: [], edges: [] });
      await gone.open(layerRef, layerWith(placed()));
      await gone.editing.syncPrefabInstances();
      expect(rowsOf(gone.documents)).toHaveLength(1);
    });

    it("syncs a Scene Layer as it opens, clean and with no history, leaving another open document's history alone", async () => {
      const { documents, editSession, editing, open, journaled } = createEditing();
      await open(classRef, graph([panel]));
      // Saved before the Class's left margin changed to 0.1.
      const sceneId = await open(SCENE_REF, { ...createDefaultScene("2d"), actors: [placed(0.05)] });
      await editing.applySceneChange(sceneId, { ...(documents.getDocument(sceneId)!.content as SerializedScene), name: "Edited" });
      await open(layerRef, layerWith(placed(0.05)));

      const journalBefore = (await journaled()).length;
      await editing.syncPrefabInstances({ documentIds: [LAYER_ID] });

      expect(rowsOf(documents)).toEqual([["panel", { marginLeft: 0.1, marginRight: 0.4 }]]);
      // The stale copies are refreshed in memory, not edited: nothing to save or undo, nothing journalled.
      expect(documents.getDocument(LAYER_ID)!.dirty).toBe(false);
      expect(editSession.getStack(LAYER_ID).canUndo).toBe(false);
      expect(await journaled()).toHaveLength(journalBefore);
      expect(instanceRows(documents, sceneId)[0]!.properties.marginLeft).toBe(0.05);
      expect(editSession.getStack(sceneId).undoDepth).toBe(1);

      // An edit of the layer saves the refreshed copies with it; Undo returns it to clean.
      const synced = documents.getDocument(LAYER_ID)!.content as SerializedScene;
      await editing.applySceneChange(LAYER_ID, { ...synced, actors: synced.actors.map((actor) => ({ ...actor, name: "Renamed" })) });
      expect(documents.getDocument(LAYER_ID)!.dirty).toBe(true);
      editing.stepHistory("undo", LAYER_ID);
      expect(documents.getDocument(LAYER_ID)!.dirty).toBe(false);
    });

    it("adopts a hand-built instance's copies of the Class rows as the layer opens, leaving it clean with no history", async () => {
      const { documents, editSession, editing, open } = createEditing();
      await open(classRef, graph([panel, label]));
      const copied = { ...createActor("bar", "Health Bar", { classId: classIdForGraphPath(classPath) }), components: [structuredClone(panel), structuredClone(label)] };
      await open(layerRef, layerWith(copied));

      await editing.syncPrefabInstances({ documentIds: [LAYER_ID] });

      expect(instanceRows(documents).map((row) => [row.id, row.sourceId, row.parentId])).toEqual([["panel", "panel", null], ["label", "label", "panel"]]);
      expect(documents.getDocument(LAYER_ID)!.dirty).toBe(false);
      expect(editSession.getStack(LAYER_ID).canUndo).toBe(false);
    });

    it("follows a reparented Class's new inherited rows", async () => {
      const { documents, editing, open, project } = createEditing();
      const frame = (id: string): SerializedComponent => ({ id, classId: "2DPanelComponent", properties: {}, parentId: null });
      const headers = withClassHeaders(project, [
        { path: "assets/Frame A.class.hasset", parentClass: "SceneLayerActor", components: [frame("frame-a")] },
        { path: "assets/Frame B.class.hasset", parentClass: "SceneLayerActor", components: [frame("frame-b")] },
        { path: classPath, parentClass: "Frame_A", components: [panel] },
      ]);
      await open(classRef, graph([panel]));
      await open(layerRef, layerWith({ ...placed(), components: [] }));
      await editing.syncPrefabInstances();
      expect(rowsOf(documents).map(([sourceId]) => sourceId)).toEqual(["frame-a", "panel"]);

      // What Reparent writes: the Class's saved header names its new parent.
      headers[2]!.header.parentClass = "Frame_B";
      await editing.syncPrefabsForSources([classRef]);

      expect(rowsOf(documents).map(([sourceId]) => sourceId)).toEqual(["frame-b", "panel"]);
    });

    it("brings an instance of a deep subclass, nested under another instance, up to an edit of the root Class", async () => {
      const { documents, editSession, editing, open, project } = createEditing();
      const rootPath = "assets/Card Root.class.hasset";
      const rootRef: DocumentRef = { kind: "graph", path: rootPath, label: "Card Root" };
      // Card Root → Card Mid (overrides the panel's left margin) → Card Leaf → Health Bar (authors nothing).
      const headers = withClassHeaders(project, [
        { path: rootPath, parentClass: "SceneLayerActor", components: [panel] },
        { path: "assets/Card Mid.class.hasset", parentClass: "Card_Root", components: [{ ...panel, properties: { ...panel.properties, marginLeft: 0.3 }, overrideKeys: ["marginLeft"] }] },
        { path: "assets/Card Leaf.class.hasset", parentClass: "Card_Mid", components: [] },
        { path: classPath, parentClass: "Card_Leaf", components: [] },
        { path: "assets/Other Root.class.hasset", parentClass: "SceneLayerActor", components: [{ ...panel, properties: { marginLeft: 0.6, marginRight: 0.6 } }] },
      ]);
      const frame = { ...createActor("frame", "Frame", { classId: classIdForGraphPath(rootPath) }), components: [] };
      const card = { ...createActor("card", "Card", { classId: classIdForGraphPath(classPath) }), parentId: "frame", components: [] };
      await open(layerRef, { ...createDefaultSceneLayer(), actors: [frame, card] });
      await editing.syncPrefabInstances({ documentIds: [LAYER_ID] });
      const rows = () => (documents.getDocument(LAYER_ID)!.content as SerializedScene).actors
        .map((actor) => [actor.id, actor.components.map((row) => [row.sourceId, row.properties])]);
      expect(rows()).toEqual([
        ["frame", [["panel", { marginLeft: 0.1, marginRight: 0.1 }]]],
        ["card", [["panel", { marginLeft: 0.3, marginRight: 0.1 }]]],
      ]);
      editSession.dropDocument(LAYER_ID);

      const rootId = await open(rootRef, graph([panel]));
      await editing.applyGraphChange(rootId, graph([{ ...panel, properties: { marginLeft: 0.2, marginRight: 0.25 } }, label]));
      // The root's right margin and new label reach the card through two Classes; the middle Class keeps its left margin.
      expect(rows()).toEqual([
        ["frame", [["panel", { marginLeft: 0.2, marginRight: 0.25 }], ["label", { text: "HP" }]]],
        ["card", [["panel", { marginLeft: 0.3, marginRight: 0.25 }], ["label", { text: "HP" }]]],
      ]);
      expect(editSession.getStack(LAYER_ID).undoDepth).toBe(0);

      editing.stepHistory("undo", rootId);
      await vi.waitFor(() => expect(rows()).toEqual([
        ["frame", [["panel", { marginLeft: 0.1, marginRight: 0.1 }]]],
        ["card", [["panel", { marginLeft: 0.3, marginRight: 0.1 }]]],
      ]));

      // The middle Class reparented onto another root: the card follows that root under its own override.
      headers[1]!.header.parentClass = "Other_Root";
      await editing.syncPrefabsForSources([{ kind: "graph", path: "assets/Card Mid.class.hasset" }]);
      expect(rows()[1]).toEqual(["card", [["panel", { marginLeft: 0.3, marginRight: 0.6 }]]]);

      // A closed middle Class changed on disk drops its override.
      headers[1]!.header.payload = classHeaderMeta({ components: [] });
      await editing.syncAfterFilesChanged(["assets/Card Mid.class.hasset"]);
      expect(rows()[1]).toEqual(["card", [["panel", { marginLeft: 0.6, marginRight: 0.6 }]]]);
    });

    it("empties an instance of a subclass when the only Class with components removes its last one, and Undo brings it back", async () => {
      const { documents, editing, open, project } = createEditing();
      const rootPath = "assets/Card Root.class.hasset";
      const rootRef: DocumentRef = { kind: "graph", path: rootPath, label: "Card Root" };
      // Health Bar never authored components; it inherits the panel from Card Root.
      const headers = withClassHeaders(project, [
        { path: rootPath, parentClass: "SceneLayerActor", components: [panel] },
        { path: classPath, parentClass: "Card_Root", components: [] },
      ]);
      headers[1]!.header.payload = { ...classHeaderMeta({}), components: [] };
      const own: SerializedComponent = { id: "own", classId: "2DTextComponent", properties: { text: "Mine" }, parentId: null };
      await open(layerRef, layerWith({ ...placed(), components: [...placed().components, own] }));
      const rootId = await open(rootRef, graph([panel]));
      await editing.syncPrefabInstances({ documentIds: [LAYER_ID] });
      expect(rowsOf(documents).map(([sourceId]) => sourceId)).toEqual(["panel", undefined]);

      await editing.applyGraphChange(rootId, graph([]));
      expect(instanceRows(documents).map((row) => row.id)).toEqual(["own"]);
      editing.stepHistory("undo", rootId);
      await vi.waitFor(() => expect(rowsOf(documents).map(([sourceId]) => sourceId)).toEqual(["panel", undefined]));

      // The same removal saved by a closed root: its header records that it authored components.
      documents.closeDocument(rootId);
      headers[0]!.header.payload = classHeaderMeta({ components: [] });
      await editing.syncAfterFilesChanged([rootPath]);
      expect(instanceRows(documents).map((row) => row.id)).toEqual(["own"]);
    });

    it("returns to the saved Class when its tab closes with the edits discarded", async () => {
      const { documents, editing, open, project } = createEditing();
      withClassHeaders(project, [{ path: classPath, parentClass: "SceneLayerActor", components: [panel] }]);
      const classId = await open(classRef, graph([panel]));
      await open(layerRef, layerWith(placed()));
      await editing.applyGraphChange(classId, graph([panel, label]));
      expect(rowsOf(documents).map(([sourceId]) => sourceId)).toEqual(["panel", "label"]);

      documents.closeDocument(classId);
      await editing.syncPrefabsForSources([classRef]);

      expect(rowsOf(documents)).toEqual([["panel", { marginLeft: 0.1, marginRight: 0.4 }]]);
    });

    it("follows a closed Class changed on disk with no Undo step of the layer, and leaves an open Class to its own reload", async () => {
      const { documents, editSession, editing, open, project } = createEditing();
      const headers = withClassHeaders(project, [{ path: classPath, parentClass: "SceneLayerActor", components: [panel] }]);
      await open(layerRef, layerWith(placed()));
      await editing.syncPrefabInstances();
      expect(rowsOf(documents).map(([sourceId]) => sourceId)).toEqual(["panel"]);

      // What a rescan or a pull finds: the saved header now lists the label too.
      headers[0]!.header.payload = classHeaderMeta({ components: [panel, label] });
      await editing.syncAfterFilesChanged([classPath, "assets/Other.scene.hasset"]);
      expect(rowsOf(documents).map(([sourceId]) => sourceId)).toEqual(["panel", "label"]);
      expect(editSession.getStack(LAYER_ID).undoDepth).toBe(0);

      // An open Class tab stays the template until its own reload.
      await open(classRef, graph([panel, label]));
      headers[0]!.header.payload = classHeaderMeta({ components: [panel] });
      await editing.syncAfterFilesChanged([classPath]);
      expect(rowsOf(documents).map(([sourceId]) => sourceId)).toEqual(["panel", "label"]);
    });

    it("follows a Class reloaded from disk, and syncs a Scene Layer reloaded from disk as when opened", async () => {
      const { documents, editSession, editing, open } = createEditing();
      const classId = await open(classRef, graph([panel]));
      await open(layerRef, layerWith(placed()));

      documents.replaceLoadedContent(classId, graph([panel, label]));
      await editing.syncAfterReload([classId]);
      expect(rowsOf(documents).map(([sourceId]) => sourceId)).toEqual(["panel", "label"]);

      documents.replaceLoadedContent(LAYER_ID, sceneLayerToEditorScene(normalizeSceneLayer(layerWith(placed(0.05)))));
      editSession.dropDocument(LAYER_ID);
      await editing.syncAfterReload([LAYER_ID]);
      expect(instanceRows(documents).map((row) => [row.sourceId, row.properties.marginLeft])).toEqual([["panel", 0.1], ["label", undefined]]);
      expect(editSession.getStack(LAYER_ID).canUndo).toBe(false);
    });
  });

  it("keeps the Scene, dirty state and history when a Simulation result exceeds the Undo memory limit", async () => {
    const { documents, editSession, editing, open, journaled } = createEditing({ maxBytes: 1_024 });
    await open(SCENE_REF, createDefaultScene("2d"));
    const baseline = documents.getDocument(SCENE_ID)!.content as SerializedScene;
    const candidate = fromDisk({ ...baseline, name: "Simulated", actors: baseline.actors.map((actor) => ({ ...actor, properties: { blob: "x".repeat(4_000) } })) });

    const simulation = editing.beginSimulationDocument(SCENE_ID);
    const result = await simulation.applyScene(candidate);
    simulation.release();

    expect(result).toMatchObject({ ok: false, reason: expect.stringContaining("Undo history") });
    expect(documents.getDocument(SCENE_ID)!.content).toBe(baseline);
    expect(documents.getDocument(SCENE_ID)!.dirty).toBe(false);
    expect(editSession.getStack(SCENE_ID).canUndo).toBe(false);
    expect(await journaled()).toEqual([]);
  });

  it("keeps an admitted Simulation result as one Undo step and one journal record", async () => {
    const { documents, editing, open, journaled } = createEditing();
    await open(SCENE_REF, createDefaultScene("2d"));
    const baseline = documents.getDocument(SCENE_ID)!.content as SerializedScene;
    const candidate = fromDisk({ ...baseline, name: "Simulated" });

    const simulation = editing.beginSimulationDocument(SCENE_ID);
    expect(await simulation.applyScene(candidate)).toEqual({ ok: true, status: "applied" });
    simulation.release();
    expect(documents.getDocument(SCENE_ID)!.content).toEqual(candidate);
    expect(documents.getDocument(SCENE_ID)!.dirty).toBe(true);
    expect(await journaled()).toEqual([{ docId: SCENE_ID, type: "scene.replace" }]);

    editing.stepHistory("undo");
    expect(documents.getDocument(SCENE_ID)!.content).toEqual(baseline);
    expect(documents.getDocument(SCENE_ID)!.dirty).toBe(false);
  });

  it("Keep leaves a value naming a renamed entry or Enum member as stored, by the unsaved documents it was played with", async () => {
    const tree = (name: string) => ({ kind: "dataTree", defaultDefinitionGuid: null, entries: [{ id: "e", parentId: null, name, values: {} }] });
    const team = (name: string) => ({ kind: "enum", guid: "team", name: "Team", members: [{ id: "m", name, value: 0 }] });
    const members = [{ id: "weapon", kind: "variable", name: "Weapon", typeId: "struct", typeClassId: "engine:DataTreeEntry" }, { id: "side", kind: "variable", name: "Side", typeId: "enum", typeClassId: "team" }];
    const assets = [
      { rootId: "project", path: "Items.hasset", header: { guid: "items", type: "DataTree", name: "Items", payload: tree("Sword") } },
      { rootId: "project", path: "Team.hasset", header: { guid: "team", type: "Enum", name: "Team", payload: team("Red") } },
      { rootId: "project", path: "assets/Hero.class.hasset", header: { guid: "hero", type: "Class", name: "Hero", parentClass: "Actor", payload: { variables: members } } },
    ];
    const { documents, editing, open } = createEditing({ registry: { list: () => assets, getByPath: (path: string) => assets.find((asset) => asset.path === path) } });
    const actor = (weapon: unknown, side: string) => ({ ...createActor("a", "Hero 1", { classId: "Hero" }), variables: { weapon, side } });
    const stored = { Tree: "items", Entry: "Sword", EntryId: "e" };
    const scene = { ...createDefaultScene("2d"), actors: [actor(stored, "m")] };
    await open(SCENE_REF, scene);
    await open({ kind: "data-tree", path: "Items.hasset", label: "Items" }, tree("Blade"));
    await open({ kind: "enum", path: "Team.hasset", label: "Team" }, team("Navy"));
    const baseline = documents.getDocument(SCENE_ID)!.content as SerializedScene;

    const simulation = editing.beginSimulationDocument(SCENE_ID);
    // The game hands both back by name; it only renamed the Scene.
    expect(await simulation.applyScene(fromDisk({ ...baseline, name: "Simulated", actors: [actor({ Tree: "items", Entry: "Blade" }, "Navy")] }) as SerializedScene)).toEqual({ ok: true, status: "applied" });
    simulation.release();
    const kept = documents.getDocument(SCENE_ID)!.content as SerializedScene;
    expect(kept.name).toBe("Simulated");
    expect(kept.actors[0]!.variables).toEqual({ weapon: stored, side: "m" });
  });

  it("keeps the recovery journal when one of its records cannot be read", async () => {
    const derived = new MemoryStorageAdapter("documents");
    await derived.openDocumentsProject("derived-root");
    const resolved = vi.fn();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { documents, editing, open } = createEditing({
      derivedStorage: async () => derived,
      onRecoveryResolved: resolved,
    });
    await open(SCENE_REF, createDefaultScene("2d"));
    const opened = documents.getDocument(SCENE_ID)!.content as SerializedScene;
    // The readable record ends at the saved content, which alone would clear the journal.
    await appendJournalLines(derived, "project-guid", [serializeJournalLine({
      v: 1, docId: SCENE_ID, at: "2026-10-11T10:00:00Z",
      command: commandToJournalPayload(new SetSceneNameCommand(opened.name, opened.name)),
    }), "{\"v\":1,\"docId\""]);
    await sealJournalForRecovery(derived, "project-guid");

    await editing.replayRecoveryJournal();
    expect(resolved).toHaveBeenCalled();
    expect(documents.getDocument(SCENE_ID)!.dirty).toBe(false);
    expect(await readJournalLines(derived, "project-guid")).toHaveLength(2);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("1 unreadable recovery record"));
    warn.mockRestore();
  });

  describe("a component removed from a Class whose placed copies set it", () => {
    const heroRef: DocumentRef = { kind: "graph", path: "assets/Hero.class.hasset", label: "Hero" };
    const row = (id: string, tint: string): SerializedComponent => ({ id, classId: "MeshComponent", properties: { tint }, parentId: null,
      transform: { position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] } });
    const heroWith = (...components: SerializedComponent[]): SerializedGraph => ({ nodes: [], edges: [], components });
    const copy = (id: string, body: string, tint: string): SerializedActor => ({ ...createActor(id, id, { classId: "Hero" }), components: [
      { ...row(body, tint), sourceId: "body", overrideKeys: ["tint"] }, { ...row(`${id}-hat`, "black"), sourceId: "hat" },
    ] });
    const whole = heroWith(row("body", "grey"), row("hat", "black"));
    const bodiless = heroWith(row("hat", "black"));

    /** Hero, and a Scene with a red and a blue copy; `bodies` is each copy's Body: its id and tint. */
    async function openHeroes() {
      const harness = createEditing();
      const { documents, editing, open, project } = harness;
      const asset = { path: heroRef.path, rootId: "project", header: { type: "Class", name: "Hero", guid: "hero", parentClass: "Actor", payload: classHeaderMeta(whole) } };
      (project as unknown as { registry: unknown }).registry = { list: () => [asset], getByPath: (path: string) => path === asset.path ? asset : undefined, getByGuid: () => undefined };
      const heroId = await open(heroRef, whole);
      await open(SCENE_REF, { ...createDefaultScene(), actors: [copy("left", "left-mesh", "red"), copy("right", "right-body", "blue")] });
      await editing.syncPrefabInstances();
      const scene = () => documents.getDocument(SCENE_ID)!.content as SerializedScene;
      const bodies = () => scene().actors.map((actor) => actor.components.filter((entry) => entry.sourceId === "body").map((entry) => [entry.id, entry.properties.tint]));
      const step = async (direction: "undo" | "redo", id = heroId) => {
        editing.stepHistory(direction, id);
        await new Promise((resolve) => setTimeout(resolve, 0));
      };
      /** What Save All does with the tab once it wrote it. */
      const save = (id: string) => documents.markAllClean([{ ...documents.getDocument(id)! }]);
      return { ...harness, heroId, scene, bodies, step, save, dirty: () => [heroId, SCENE_ID].map((id) => documents.getDocument(id)!.dirty) };
    }
    const OWN = [[["left-mesh", "red"]], [["right-body", "blue"]]];

    it("gives each copy its own row back on Undo, id and values, and again after Redo", async () => {
      const { editing, heroId, bodies, step, dirty } = await openHeroes();
      await editing.applyGraphChange(heroId, bodiless);
      expect(bodies()).toEqual([[], []]);
      await step("undo");
      expect(bodies()).toEqual(OWN);
      expect(dirty()).toEqual([false, false]);
      await step("redo");
      expect(bodies()).toEqual([[], []]);
      await step("undo");
      expect(bodies()).toEqual(OWN);
      expect(dirty()).toEqual([false, false]);
    });

    it("gives it back when the Class's tab closes with the removal discarded", async () => {
      const { documents, editing, heroId, bodies } = await openHeroes();
      await editing.applyGraphChange(heroId, bodiless);
      documents.closeDocument(heroId);
      await editing.syncPrefabsForSources([heroRef]);
      expect(bodies()).toEqual(OWN);
    });

    it("gives it back to a copy that the Scene's own Undo brings back meanwhile", async () => {
      const { editing, heroId, scene, bodies, step } = await openHeroes();
      await editing.applySceneChange(SCENE_ID, { ...scene(), actors: [scene().actors[1]!] });
      await editing.applyGraphChange(heroId, bodiless);
      await step("undo", SCENE_ID);
      expect(bodies()).toEqual([[], []]);
      await step("undo");
      expect(bodies()).toEqual(OWN);
    });

    it("leaves the values unsaved when the Scene was saved without them", async () => {
      const { editing, heroId, scene, bodies, step, save, dirty } = await openHeroes();
      await editing.applyGraphChange(heroId, bodiless);
      await editing.applySceneChange(SCENE_ID, { ...scene(), name: "Level" });
      save(SCENE_ID);
      expect(dirty()).toEqual([true, false]);
      await step("undo");
      expect(bodies()).toEqual(OWN);
      expect(dirty()).toEqual([false, true]);
    });

    it("gives back what a file operation meanwhile made of the values", async () => {
      const { documents, editing, heroId, bodies, step } = await openHeroes();
      await editing.applyGraphChange(heroId, bodiless);
      // A rename rewrites the Scene's file and its tab; the removed rows held the old name too.
      documents.applyFileRewrite(SCENE_ID, (content) => JSON.parse(JSON.stringify(content).replaceAll('"red"', '"crimson"')) as SerializedScene);
      await step("undo");
      expect(bodies()).toEqual([[["left-mesh", "crimson"]], [["right-body", "blue"]]]);
    });

    it("lets it go once neither Undo nor Discard can bring the component back", async () => {
      const { documents, editSession, editing, heroId, bodies, save } = await openHeroes();
      editSession.configure({ maxEntries: 1 });
      await editing.applyGraphChange(heroId, bodiless);
      save(heroId);
      expect(documents.getDocument(SCENE_ID)!.removedInstanceRows).toBeDefined();
      // The next edit pushes the removal out of the one-step history.
      editSession.getStack(heroId).endGesture();
      await editing.applyGraphChange(heroId, heroWith(row("hat", "white")));
      expect(documents.getDocument(SCENE_ID)!.removedInstanceRows).toBeUndefined();

      // A pull brings the Body back in the Class's file: the copies start from the Class's values.
      documents.replaceLoadedContent(heroId, whole);
      await editing.syncAfterReload([heroId]);
      expect(bodies()).toEqual([[["left-MeshComponent-1", "grey"]], [["right-MeshComponent-1", "grey"]]]);
    });
  });

  it("leaves nothing to recover of a document that Undo brought back to its saved content, and the edits made after it", async () => {
    const { documents, editing, open, journaled, journalLines } = createEditing();
    await open(SCENE_REF, createDefaultScene());
    const rename = (name: string) => editing.applySceneChange(SCENE_ID, { ...documents.getDocument(SCENE_ID)!.content as SerializedScene, name });
    const recoverable = async () => {
      await journaled();
      return resolveJournalLines(journalLines.map((line) => JSON.stringify(line))).map((line) => (line.command as { to?: unknown }).to);
    };
    await rename("Undone");
    expect(await recoverable()).toEqual(["Undone"]);
    editing.stepHistory("undo", SCENE_ID);
    expect(documents.getDocument(SCENE_ID)!.dirty).toBe(false);
    expect(await recoverable()).toEqual([]);
    editing.stepHistory("redo", SCENE_ID);
    expect(await recoverable()).toEqual(["Undone"]);
  });

  describe("recovery of edits on copies refreshed past the saved Scene", () => {
    const heroRef: DocumentRef = { kind: "graph", path: "assets/Hero.class.hasset", label: "Hero" };
    const row = (id: string, properties: Record<string, unknown> = {}): SerializedComponent => ({ id, classId: "MeshComponent", properties, parentId: null,
      transform: { position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] } });
    const heroWith = (...components: SerializedComponent[]): SerializedGraph => ({ nodes: [], edges: [], components });
    const hero = { ...createActor("hero", "Hero", { classId: "Hero" }), components: [{ ...row("hero-body"), sourceId: "body" }] };
    const saved = { ...createDefaultScene(), actors: [hero] };
    const contentOf = (documents: DocumentService) => documents.getDocument(SCENE_ID)!.content as SerializedScene;

    async function openHero() {
      const harness = createEditing();
      const heroId = await harness.open(heroRef, heroWith(row("body")));
      await harness.open(SCENE_REF, saved);
      const sceneRecords = async () => (await harness.journaled()).filter((line) => line.docId === SCENE_ID).map((line) => line.type);
      return { ...harness, heroId, sceneRecords };
    }

    /** The app died: the Scene a new session recovers over the same files. */
    async function recover({ journaled, journalLines }: Awaited<ReturnType<typeof openHero>>): Promise<SerializedScene> {
      await journaled();
      const derived = new MemoryStorageAdapter("documents");
      await derived.openDocumentsProject("derived-root");
      await appendJournalLines(derived, "project-guid", journalLines.map((line) => JSON.stringify(line)));
      await sealJournalForRecovery(derived, "project-guid");
      const next = createEditing({ derivedStorage: async () => derived });
      await next.open(heroRef, heroWith(row("body")));
      await next.open(SCENE_REF, saved);
      expect(await next.editing.replayRecoveryJournal()).toEqual({ outcome: "recovered" });
      return contentOf(next.documents);
    }

    it("keeps an edit of a component the Class gained since, with one checkpoint however often the copy was refreshed", async () => {
      const harness = await openHero();
      const { documents, editing, heroId, sceneRecords } = harness;
      for (const size of [1, 2, 3]) await editing.applyGraphChange(heroId, heroWith(row("body"), row("lamp", { size })));
      expect(await sceneRecords()).toEqual([]);

      const paint = async (tint: string) => editing.applySceneChange(SCENE_ID, { ...contentOf(documents), actors: contentOf(documents).actors.map((actor) =>
        ({ ...actor, components: actor.components.map((entry) => entry.sourceId === "lamp" ? { ...entry, properties: { ...entry.properties, tint } } : entry) })) });
      await paint("red");
      await paint("blue");
      // The first edit also records the override it makes, so the second stays a record of its own.
      expect(await sceneRecords()).toEqual(["document.checkpoint", "scene.setComponentProperty", "scene.setComponentProperty"]);

      const recovered = await recover(harness);
      expect(recovered.actors[0]!.components[1]!.properties).toEqual({ size: 3, tint: "blue" });
      expect(recovered).toEqual(contentOf(documents));
    });

    it.each([
      { when: "before", classFirst: true },
      { when: "after", classFirst: false },
    ])("keeps an edit made after Undo left the Scene clean and Save All skipped it, its copies refreshed $when the undone edit", async ({ classFirst }) => {
      const harness = await openHero();
      const { documents, editing, heroId, journaled, journalLines, sceneRecords } = harness;
      const rename = (name: string) => editing.applySceneChange(SCENE_ID, { ...contentOf(documents), name });
      if (!classFirst) await rename("Undone");
      await editing.applyGraphChange(heroId, heroWith(row("body"), row("lamp")));
      if (classFirst) await rename("Undone");
      editing.stepHistory("undo", SCENE_ID);
      expect(documents.getDocument(SCENE_ID)!.dirty).toBe(false);

      // Save All writes the Class alone, then empties the journal: nothing is unsaved. The Scene's file keeps its older copy.
      documents.markAllClean(documents.getDirtyDocuments().map((doc) => ({ ...doc })));
      await journaled();
      journalLines.length = 0;

      await editing.applySceneChange(SCENE_ID, { ...contentOf(documents), actors: contentOf(documents).actors.map((actor) =>
        ({ ...actor, components: actor.components.map((entry) => entry.sourceId === "lamp" ? { ...entry, properties: { tint: "red" } } : entry) })) });
      expect((await recover(harness)).actors[0]!.components.map((entry) => [entry.sourceId, entry.properties])).toEqual([["body", {}], ["lamp", { tint: "red" }]]);

      // Saved with its copies, the Scene needs no checkpoint any more.
      documents.markAllClean([{ ...documents.getDocument(SCENE_ID)! }]);
      journalLines.length = 0;
      await rename("Later");
      expect(await sceneRecords()).toEqual(["scene.setSceneName"]);
    });

    it("brings the copies of an open Scene without edits up to its recovered Class", async () => {
      const harness = await openHero();
      await harness.editing.applyGraphChange(harness.heroId, heroWith(row("body", { size: 2 }), row("lamp")));
      expect(await harness.sceneRecords()).toEqual([]);

      const recovered = await recover(harness);
      expect(recovered.actors[0]!.components.map((entry) => [entry.sourceId, entry.properties])).toEqual([["body", { size: 2 }], ["lamp", {}]]);
    });

    it("recovers an Undo that brought back a copy from before its Class changed as the tab showed it", async () => {
      const harness = await openHero();
      const { documents, editSession, editing, heroId } = harness;
      await editing.applySceneChange(SCENE_ID, { ...contentOf(documents), actors: [createActor("other", "Other")] });
      editSession.getStack(SCENE_ID).endGesture();
      await editing.applyGraphChange(heroId, heroWith(row("body", { size: 2 }), row("lamp")));
      editing.stepHistory("undo", SCENE_ID);
      expect(contentOf(documents).actors[0]!.components.map((entry) => [entry.sourceId, entry.properties])).toEqual([["body", { size: 2 }], ["lamp", {}]]);

      expect(await recover(harness)).toEqual(contentOf(documents));
    });
  });

  describe("recovery of the last session's edits", () => {
    /** Main open from its file, with the last session's rename sealed and noted as the open-time base. */
    async function sealedRename() {
      const derived = new MemoryStorageAdapter("documents");
      await derived.openDocumentsProject("derived-root");
      const harness = createEditing({ derivedStorage: async () => derived });
      // The registry's entry for Main's file: replaced when the file is written.
      const entries = new Map<string, object>([[MAIN_SCENE_FILE, { rootId: "project" }]]);
      (harness.project as unknown as { registry: unknown }).registry = { getByPath: (path: string) => entries.get(path), getByGuid: () => undefined, list: () => [] };
      await harness.open(SCENE_REF, createDefaultScene("2d"));
      const saved = harness.documents.getDocument(SCENE_ID)!.content as SerializedScene;
      const line = serializeJournalLine({
        v: 1, docId: SCENE_ID, at: "2026-10-11T10:00:00Z",
        command: commandToJournalPayload(new SetSceneNameCommand(saved.name, "Recovered")),
      });
      await appendJournalLines(derived, "project-guid", [line]);
      await sealJournalForRecovery(derived, "project-guid");
      harness.editing.noteRecoveryBase([line]);
      return { ...harness, derived, entries, saved, line };
    }

    it("never replays the sealed edits onto an edit made since the project opened until told to replace it", async () => {
      const { documents, editing, editSession, derived, saved, line, journaled } = await sealedRename();
      const edited = structuredClone(saved);
      edited.actors[0]!.transform.position[0] += 5;
      expect(await editing.applySceneChange(SCENE_ID, edited)).toBe(true);

      expect(await editing.replayRecoveryJournal()).toEqual({ outcome: "changed", documents: ["main"] });
      // Nothing changed: the edit, its history and the sealed records stay.
      expect(documents.getDocument(SCENE_ID)!.content).toEqual(edited);
      expect(editSession.canUndo(SCENE_ID)).toBe(true);
      expect(await readJournalLines(derived, "project-guid")).toEqual([line]);

      expect(await editing.replayRecoveryJournal({ replaceChanged: true })).toEqual({ outcome: "recovered" });
      const recovered = documents.getDocument(SCENE_ID)!.content as SerializedScene;
      // Replayed onto the saved file: renamed, without the edit made since opening.
      expect(recovered.name).toBe("Recovered");
      expect(recovered.actors[0]!.transform.position).toEqual(saved.actors[0]!.transform.position);
      expect(documents.getDocument(SCENE_ID)!.dirty).toBe(true);
      expect(editSession.canUndo(SCENE_ID)).toBe(false);
      // A checkpoint of the recovered Scene stands for the sealed records, which are gone.
      expect((await journaled()).at(-1)).toEqual({ docId: SCENE_ID, type: "document.checkpoint" });
      expect(await readJournalLines(derived, "project-guid")).toEqual([]);
    });

    it("drops, only when told to, the sealed edits of a document whose file was saved since the project opened", async () => {
      const { documents, editing, derived, entries, saved, line } = await sealedRename();
      // Saved since opening: the registry indexes a new entry for the file.
      entries.set(MAIN_SCENE_FILE, { rootId: "project" });
      expect(await editing.replayRecoveryJournal()).toEqual({ outcome: "changed", documents: ["main"] });
      expect(await readJournalLines(derived, "project-guid")).toEqual([line]);

      expect(await editing.replayRecoveryJournal({ replaceChanged: true })).toEqual({ outcome: "recovered" });
      expect((documents.getDocument(SCENE_ID)!.content as SerializedScene).name).toBe(saved.name);
      expect(await readJournalLines(derived, "project-guid")).toEqual([]);
    });

    it("drops, once Recover ran, the sealed edits of a document deleted before the project opened", async () => {
      const { documents, editing, derived, line, journaled } = await sealedRename();
      const goneId = "material:assets/Gone.material.hasset";
      const gone = serializeJournalLine({
        v: 1, docId: goneId, at: "2026-10-11T10:00:00Z",
        command: commandToJournalPayload(new SetAssetDocumentCommand({ name: "Gone", a: 1 }, { name: "Gone", a: 2 })),
      });
      await appendJournalLines(derived, "project-guid", [gone]);
      // Reopened: everything is sealed again, the deleted Material's record with Main's.
      await sealJournalForRecovery(derived, "project-guid");
      editing.noteRecoveryBase([line, gone]);

      expect(await editing.replayRecoveryJournal()).toEqual({ outcome: "recovered" });
      expect((documents.getDocument(SCENE_ID)!.content as SerializedScene).name).toBe("Recovered");
      expect(documents.getDocument(goneId)).toBeUndefined();
      // The sealed records are gone, the deleted Material's with them: Main's checkpoint stands for its edit.
      expect(await readJournalLines(derived, "project-guid")).toEqual([]);
      expect((await journaled()).at(-1)).toEqual({ docId: SCENE_ID, type: "document.checkpoint" });
    });
  });

  it("does not replay a project's recovery journal into another project opened during the read", async () => {
    const derived = new MemoryStorageAdapter("documents");
    await derived.openDocumentsProject("derived-root");
    let switchProject = () => {};
    const resolved = vi.fn();
    const { documents, editing, open, project } = createEditing({
      derivedStorage: async () => { switchProject(); return derived; },
      onRecoveryResolved: resolved,
    });
    await open(SCENE_REF, createDefaultScene("2d"));
    const opened = documents.getDocument(SCENE_ID)!.content as SerializedScene;
    await appendJournalLines(derived, "project-guid", [serializeJournalLine({
      v: 1, docId: SCENE_ID, at: "2026-10-11T10:00:00Z",
      command: commandToJournalPayload(new SetSceneNameCommand(opened.name, "Recovered")),
    })]);
    await sealJournalForRecovery(derived, "project-guid");
    // The same Scene path in the project that replaced it.
    switchProject = () => { (project as { guid: string }).guid = "other-project-guid"; };

    await editing.replayRecoveryJournal();
    expect(documents.getDocument(SCENE_ID)!.content).toBe(opened);
    expect(documents.getDocument(SCENE_ID)!.dirty).toBe(false);
    expect(resolved).not.toHaveBeenCalled();
  });
});
