import { describe, expect, it } from "vitest";
import {
  classHeaderMeta,
  MAIN_CLASS_FILE,
  MAIN_SCENE_FILE,
  type SerializedComponent,
  type SerializedGraph,
  type SerializedScene,
  createActor,
  createDefaultScene,
  createDefaultSceneLayer,
  createMeshComponent,
  identitySerializedTransform,
  normalizeScene,
} from "@haptic/core";
import { PREFAB_PARENT_OVERRIDE, PREFAB_TRANSFORM_OVERRIDE } from "./component-overrides";
import {
  descendantClassIds,
  instanceTemplatesForDocuments,
  mergedPrefabComponentsForClass,
  prefabAssetTemplates,
  prefabTemplatesByClassId,
  stampUserComponentOverrides,
  syncActorComponentsFromPrefab,
  syncSceneActorsFromPrefabs,
} from "./prefab-instance-sync";
import { EditSession, commandToJournalPayload, diffSceneCommands, replayJournalLines, serializeJournalLine } from "@haptic/edit";
import { engineParentOf } from "@haptic/editor-kit";
import { instantiatePrefabComponents, mergePrefabComponents } from "./prefab-preview";
import { authoredPrefabComponentsFromViews, rehomeOrphanedOverrides } from "./prefab-component-views";
import { MODEL_MATERIALS_PICKER_VALUE, patchInspectorComponentProperty } from "./mesh-material-properties";
import { duplicateSceneActor, spawnPlacedActor } from "./place-actors";
import { decodeAssetDocument } from "@haptic/assets";
import { minimalProjectFiles } from "@haptic/assets/test-support/minimal-project";
import { classGraphFromHeaderPayload } from "./logic-graph-document";

const identity = identitySerializedTransform();

describe("syncActorComponentsFromPrefab", () => {
  it("persists a sourced deletion through history, recovery, duplicate and future prefab sync", () => {
    const prefab = [createMeshComponent("removed"), createMeshComponent("survivor")];
    const before = { ...createDefaultScene(), actors: [createActor("actor", "Actor", {
      classId: "Hero", components: instantiatePrefabComponents(prefab, "actor"),
    })] };
    const edited = structuredClone(before);
    edited.actors[0]!.components.splice(0, 1);
    const stamped = stampUserComponentOverrides(before, edited, { Hero: prefab });
    expect(stamped.actors[0]!.suppressedComponentSourceIds).toEqual(["removed"]);
    const session = new EditSession();
    const applied = session.applyBatch("scene", before, diffSceneCommands(before, stamped))!;
    expect(applied.doc).toStrictEqual(stamped);
    const undo = session.undo("scene", applied.doc)!;
    expect(undo.doc).toStrictEqual(before);
    const redo = session.redo("scene", undo.doc)!;
    expect(redo.doc).toStrictEqual(stamped);
    const restored = normalizeScene(JSON.parse(JSON.stringify(redo.doc)));
    const duplicate = duplicateSceneActor(restored, restored.actors[0]!);
    const synced = syncSceneActorsFromPrefabs({ ...restored, actors: [...restored.actors, duplicate] }, { Hero: prefab });
    expect(synced.actors.map((actor) => actor.components.map((component) => component.sourceId))).toEqual([["survivor"], ["survivor"]]);
    const line = serializeJournalLine({ v: 1, docId: "scene", at: "2026-10-07", command: commandToJournalPayload(applied.command) });
    expect(replayJournalLines([line], new Map([["scene", before]])).documents.get("scene")).toStrictEqual(stamped);
  });

  it("propagates a component's slot data and container settings from the Class and keeps an instance's own slot as an override", () => {
    const text = (slot?: Record<string, unknown>) => ({ id: "label", classId: "2DTextComponent", parentId: "hit", transform: identitySerializedTransform(),
      properties: { text: "Go", ...(slot ? { layoutSlot: slot } : {}) } });
    const hit = (padding?: Record<string, unknown>) => ({ id: "hit", classId: "2DButtonComponent", parentId: null, transform: identitySerializedTransform(),
      properties: padding ? { layoutContainer: padding } : {} });
    const right = { horizontalAlignment: "right", paddingRight: 10 };
    const before = { ...createDefaultScene(), actors: [createActor("button", "Button", { classId: "Hero", components: instantiatePrefabComponents([hit(), text()], "button") })] };
    const updated = [hit({ paddingLeft: 20, sizeToContent: true }), text(right)];
    const synced = syncSceneActorsFromPrefabs(before, { Hero: updated });
    const [button, label] = synced.actors[0]!.components;
    expect(button!.properties.layoutContainer).toEqual({ paddingLeft: 20, sizeToContent: true });
    expect(label!.properties.layoutSlot).toEqual(right);
    const edited = structuredClone(synced);
    edited.actors[0]!.components[1]!.properties.layoutSlot = { verticalAlignment: "top" };
    const stamped = stampUserComponentOverrides(synced, edited, { Hero: updated });
    expect(stamped.actors[0]!.components[1]!.overrideKeys).toEqual(["layoutSlot"]);
    const resynced = syncSceneActorsFromPrefabs(stamped, { Hero: [hit(), text({ ...right, paddingRight: 50 })] });
    expect(resynced.actors[0]!.components[1]!.properties.layoutSlot).toEqual(edited.actors[0]!.components[1]!.properties.layoutSlot);
    expect(resynced.actors[0]!.components[0]!.properties.layoutContainer).toBeUndefined();
  });

  it("keeps private material state through prefab changes, undo and reset", () => {
    const prefab = createMeshComponent("mesh");
    prefab.properties.materialGuid = "surface";
    const before = { ...createDefaultScene(), actors: [createActor("actor", "Actor", { classId: "Hero", components: instantiatePrefabComponents([prefab], "actor") })] };
    const edited = structuredClone(before);
    edited.actors[0]!.components[0]!.materialInstance = { materialGuid: "surface", parameters: { Gain: { kind: "float", value: 0.4 } } };
    const stamped = stampUserComponentOverrides(before, edited, { Hero: [prefab] });
    const session = new EditSession();
    const applied = session.applyBatch("scene", before, diffSceneCommands(before, stamped))!;
    expect(applied.doc).toStrictEqual(stamped);
    const updated = { ...prefab, properties: { ...prefab.properties, meshKind: "sphere" } };
    expect(syncSceneActorsFromPrefabs(applied.doc, { Hero: [updated] }).actors[0]!.components[0]!.materialInstance)
      .toEqual(edited.actors[0]!.components[0]!.materialInstance);
    expect(session.undo("scene", applied.doc)?.doc).toStrictEqual(before);
    const reset = structuredClone(stamped);
    delete reset.actors[0]!.components[0]!.materialInstance;
    const resetStamped = stampUserComponentOverrides(stamped, reset, { Hero: [prefab] });
    const resetCommands = diffSceneCommands(stamped, resetStamped);
    const resetApplied = session.applyBatch("scene", stamped, resetCommands)!;
    expect(resetApplied.doc).toStrictEqual(before);
    const line = serializeJournalLine({ v: 1, docId: "scene", at: "2026-10-07", command: commandToJournalPayload(resetApplied.command) });
    expect(replayJournalLines([line], new Map([["scene", stamped]])).documents.get("scene")).toStrictEqual(before);
  });
  it("pushes prefab property changes unless the instance overrode them", () => {
    const prefab = [
      {
        ...createMeshComponent("prefab-mesh", "box"),
        properties: {
          ...createMeshComponent("prefab-mesh", "box").properties,
          meshKind: "sphere",
          materialGuid: "mat-2",
        },
      },
    ];
    const actor = createActor("hero", "Hero", {
      classId: "Hero",
      components: [
        {
          id: "hero-MeshComponent-1",
          classId: "MeshComponent",
          properties: {
            meshKind: "cylinder",
            assetGuid: null,
            materialGuid: "mat-1",
          },
          parentId: null,
          sourceId: "prefab-mesh",
          overrideKeys: ["meshKind"],
          transform: identity,
        },
      ],
    });
    const synced = syncActorComponentsFromPrefab(actor, prefab);
    expect(synced[0]?.properties.meshKind).toBe("cylinder");
    expect(synced[0]?.properties.materialGuid).toBe("mat-2");
  });

  it("follows prefab component renames until the instance renames its own row", () => {
    const prefab = { ...createMeshComponent("prefab-mesh", "box"), name: "Body" };
    const previous = createDefaultScene();
    previous.actors = [createActor("hero", "Hero", {
      classId: "Hero", components: instantiatePrefabComponents([prefab], "hero"),
    })];
    expect(previous.actors[0]!.components[0]!.name).toBe("Body");
    const renamedPrefab = { ...prefab, name: "Torso" };
    expect(syncActorComponentsFromPrefab(previous.actors[0]!, [renamedPrefab])[0]!.name).toBe("Torso");

    const renamed = structuredClone(previous);
    renamed.actors[0]!.components[0]!.name = "Hero Body";
    const stamped = stampUserComponentOverrides(previous, renamed, { Hero: [prefab] });
    expect(stamped.actors[0]!.components[0]!.overrideKeys).toContain("name");
    expect(syncActorComponentsFromPrefab(stamped.actors[0]!, [renamedPrefab])[0]!.name).toBe("Hero Body");

    const reset = structuredClone(stamped);
    reset.actors[0]!.components[0]!.name = "Body";
    const cleared = stampUserComponentOverrides(stamped, reset, { Hero: [prefab] });
    expect(cleared.actors[0]!.components[0]!.overrideKeys ?? []).not.toContain("name");
  });

  it("adds new prefab components and keeps instance-only extras", () => {
    const prefab = [
      createMeshComponent("prefab-mesh", "box"),
      createMeshComponent("prefab-light", "sphere"),
    ];
    prefab[1]!.classId = "LightComponent";
    const extra = {
      id: "hero-extra",
      classId: "CameraComponent",
      properties: {},
      parentId: null,
      transform: identity,
    };
    const actor = createActor("hero", "Hero", {
      components: [
        {
          ...instantiatePrefabComponents([prefab[0]!], "hero")[0]!,
        },
        extra,
      ],
    });
    const synced = syncActorComponentsFromPrefab(actor, prefab);
    expect(synced.map((row) => row.sourceId)).toEqual([
      "prefab-mesh",
      "prefab-light",
      undefined,
    ]);
    expect(synced.some((row) => row.id === "hero-extra")).toBe(true);
  });

  it("removes instance rows whose prefab source was deleted", () => {
    const actor = createActor("hero", "Hero", {
      components: [
        {
          id: "gone",
          classId: "MeshComponent",
          properties: { meshKind: "box" },
          parentId: null,
          sourceId: "prefab-mesh",
          overrideKeys: ["meshKind"],
          transform: identity,
        },
        {
          id: "keep",
          classId: "CameraComponent",
          properties: {},
          parentId: null,
          transform: identity,
        },
      ],
    });
    const synced = syncActorComponentsFromPrefab(actor, []);
    expect(synced).toEqual([
      expect.objectContaining({ id: "keep", classId: "CameraComponent" }),
    ]);
  });

  it("remaps nested parentIds onto instance ids", () => {
    const root = createMeshComponent("root", "box");
    const child = {
      ...createMeshComponent("child", "sphere"),
      parentId: "root",
    };
    const actor = createActor("hero", "Hero", { components: [] });
    const synced = syncActorComponentsFromPrefab(actor, [root, child]);
    expect(synced[1]?.parentId).toBe(synced[0]?.id);
    expect(synced[0]?.sourceId).toBe("root");
  });

  it("keeps an instance parentId override", () => {
    const root = createMeshComponent("root", "box");
    const child = {
      ...createMeshComponent("child", "sphere"),
      parentId: "root",
    };
    const actor = createActor("hero", "Hero", {
      components: [
        {
          id: "hero-MeshComponent-1",
          classId: "MeshComponent",
          properties: root.properties,
          parentId: null,
          sourceId: "root",
          transform: identity,
        },
        {
          id: "hero-MeshComponent-2",
          classId: "MeshComponent",
          properties: child.properties,
          parentId: null,
          sourceId: "child",
          overrideKeys: [PREFAB_PARENT_OVERRIDE],
          transform: identity,
        },
      ],
    });
    const synced = syncActorComponentsFromPrefab(actor, [root, child]);
    expect(synced[1]?.parentId).toBeNull();
  });

  it("keeps an instance-added component when its Class gains a row of the same class", () => {
    const extra = createMeshComponent("hero-extra", "box");
    const actor = createActor("hero", "Hero", { components: [extra], suppressedComponentSourceIds: ["removed"] });
    const synced = syncActorComponentsFromPrefab(actor, [
      createMeshComponent("removed", "cone"),
      createMeshComponent("prefab-mesh", "sphere"),
    ]);
    expect(synced.map((row) => [row.id, row.sourceId, row.properties.meshKind])).toEqual([
      ["hero-MeshComponent-1", "prefab-mesh", "sphere"],
      ["hero-extra", undefined, "box"],
    ]);
    expect(synced[1]).toStrictEqual(extra);
  });

  describe("adopting unmarked rows that copy the template", () => {
    const template = () => [
      { ...createMeshComponent("body", "box"), name: "Body" },
      { ...createMeshComponent("hat", "cone"), parentId: "body" },
    ];

    it("links rows with the template's ids and classes instead of adding the template's rows beside them", () => {
      const scene = { ...createDefaultScene(), actors: [createActor("hero", "Hero", { classId: "Hero", components: structuredClone(template()) })] };
      const synced = syncSceneActorsFromPrefabs(scene, { Hero: template() });
      expect(synced.actors[0]!.components.map((row) => [row.id, row.sourceId, row.parentId, row.overrideKeys])).toEqual([
        ["body", "body", null, undefined],
        ["hat", "hat", "body", undefined],
      ]);
      // Adoption is a change (the open document turns dirty); a second sync is not.
      expect(synced).not.toBe(scene);
      expect(syncSceneActorsFromPrefabs(synced, { Hero: template() })).toBe(synced);
      const edited = template();
      edited[0]!.properties.meshKind = "sphere";
      edited[1]!.name = "Hat";
      const followed = syncSceneActorsFromPrefabs(synced, { Hero: edited }).actors[0]!.components;
      expect(followed.map((row) => [row.id, row.properties.meshKind, row.name])).toEqual([
        ["body", "sphere", "Body"],
        ["hat", "cone", "Hat"],
      ]);
    });

    it("keeps what the row sets differently as overrides and lets identical fields follow the template", () => {
      const rows = structuredClone(template());
      rows[0]!.properties.meshKind = "cylinder";
      rows[0]!.transform = { ...identity, position: [0, 2, 0] };
      rows[1]!.name = "Cap";
      rows[1]!.parentId = null;
      const adopted = syncActorComponentsFromPrefab(createActor("hero", "Hero", { classId: "Hero", components: rows }), template());
      expect(adopted.map((row) => [row.id, row.sourceId, row.overrideKeys])).toEqual([
        ["body", "body", ["meshKind", PREFAB_TRANSFORM_OVERRIDE]],
        ["hat", "hat", [PREFAB_PARENT_OVERRIDE, "name"]],
      ]);
      const edited = template();
      edited[0]!.properties.meshKind = "sphere";
      edited[0]!.properties.castShadows = false;
      edited[0]!.transform = { ...identity, position: [5, 0, 0] };
      edited[1]!.properties.meshKind = "torus";
      const [body, hat] = syncActorComponentsFromPrefab(createActor("hero", "Hero", { classId: "Hero", components: adopted }), edited);
      expect([body!.properties.meshKind, body!.properties.castShadows, body!.transform?.position]).toEqual(["cylinder", false, [0, 2, 0]]);
      expect([hat!.properties.meshKind, hat!.name, hat!.parentId]).toEqual(["torus", "Cap", null]);
    });

    it("leaves a row with the same id but another class, or one copying an already linked row, as an instance addition", () => {
      const light = { ...createMeshComponent("body", "box"), classId: "LightComponent" };
      const linked = { ...createMeshComponent("hero-hat", "cone"), sourceId: "hat" };
      const copy = { ...createMeshComponent("hat", "cone"), parentId: null };
      const synced = syncActorComponentsFromPrefab(
        createActor("hero", "Hero", { classId: "Hero", components: [light, linked, copy] }),
        template(),
      );
      expect(synced.map((row) => [row.id, row.classId, row.sourceId])).toEqual([
        ["hero-MeshComponent-1", "MeshComponent", "body"],
        ["hero-hat", "MeshComponent", "hat"],
        ["body", "LightComponent", undefined],
        ["hat", "MeshComponent", undefined],
      ]);
    });

    it("does not adopt a row whose template id the instance suppressed", () => {
      const rows = structuredClone(template());
      const synced = syncActorComponentsFromPrefab(
        createActor("hero", "Hero", { classId: "Hero", components: rows, suppressedComponentSourceIds: ["body"] }),
        template(),
      );
      expect(synced.map((row) => [row.id, row.sourceId, row.parentId])).toEqual([
        // The Class's hat now hangs from nothing: its parent row is suppressed.
        ["hat", "hat", null],
        ["body", undefined, null],
      ]);
    });

    it("adopts nested rows of a Class merged with its parent, keeping the child's link to the adopted parent row", () => {
      const graphs = {
        Base: { components: [createMeshComponent("root", "box")] },
        Hero: { components: [{ ...createMeshComponent("arm", "capsule"), parentId: "root" }] },
      };
      const merged = mergedPrefabComponentsForClass({ classId: "Hero", parentOf: (id) => (id === "Hero" ? "Base" : null), graphs })!;
      const rows = [{ ...createMeshComponent("arm", "capsule"), parentId: "root" }, createMeshComponent("root", "box")];
      const synced = syncActorComponentsFromPrefab(createActor("hero", "Hero", { classId: "Hero", components: rows }), merged);
      expect(synced.map((row) => [row.id, row.sourceId, row.parentId, row.overrideKeys])).toEqual([
        ["root", "root", null, undefined],
        ["arm", "arm", "root", undefined],
      ]);
    });
  });
});

describe("syncSceneActorsFromPrefabs", () => {
  it("opens the minimal test project's Main instance with its one prefab mesh, unchanged", async () => {
    const files = await minimalProjectFiles();
    const scene = (await decodeAssetDocument(files.get(MAIN_SCENE_FILE)!)).payload as unknown as SerializedScene;
    const graph = (await decodeAssetDocument(files.get(MAIN_CLASS_FILE)!)).payload as unknown as SerializedGraph;
    const template = mergedPrefabComponentsForClass({ classId: "main", parentOf: () => null, graphs: { main: graph } })!;
    const synced = syncSceneActorsFromPrefabs(scene, { main: template });
    expect(synced).toBe(scene);
    const meshes = synced.actors.find((actor) => actor.id === "actor-1")!.components
      .filter((component) => component.classId === "MeshComponent");
    expect(meshes.map((component) => [component.id, component.sourceId])).toEqual([["mesh-1", "prefab-mesh"]]);
  });

  it("updates matching classId actors and leaves others alone", () => {
    const scene = createDefaultScene();
    scene.actors = [
      createActor("hero", "Hero", {
        classId: "Hero",
        components: instantiatePrefabComponents(
          [createMeshComponent("prefab-mesh", "box")],
          "hero",
        ),
      }),
      createActor("pawn", "Pawn", {
        classId: "Pawn",
        components: instantiatePrefabComponents(
          [createMeshComponent("prefab-mesh", "box")],
          "pawn",
        ),
      }),
    ];
    const next = syncSceneActorsFromPrefabs(scene, {
      Hero: [createMeshComponent("prefab-mesh", "sphere")],
    });
    expect(next.actors[0]?.components[0]?.properties.meshKind).toBe("sphere");
    expect(next.actors[1]?.components[0]?.properties.meshKind).toBe("box");
  });

  it("syncs actors placed from a Prefab asset by GUID, with open tabs winning over saved headers", () => {
    const placed = spawnPlacedActor(createDefaultScene(), {
      id: "asset-rock",
      title: "Rock",
      category: "Project",
      kind: {
        type: "asset",
        name: "Rock",
        guid: "rock-guid",
        assetType: "Prefab",
        components: [createMeshComponent("prefab-mesh", "box")],
      },
    }, "rock", [0, 0, 0]);
    expect(placed.classId).toBe("Actor");
    const plain = createActor("plain", "Plain", {
      components: instantiatePrefabComponents([createMeshComponent("prefab-mesh", "box")], "plain"),
    });
    // The Prefab link survives a save and reload of the scene.
    const scene = normalizeScene({ ...createDefaultScene(), actors: [placed, plain] });
    expect(scene.actors[0]?.prefabGuid).toBe("rock-guid");

    const assets = [{
      path: "assets/Rock.prefab.hasset",
      header: { type: "Prefab", guid: "rock-guid", payload: { components: [createMeshComponent("prefab-mesh", "cylinder")] } },
    }];
    const saved = syncSceneActorsFromPrefabs(scene, prefabAssetTemplates({ assets, openDocuments: [] }));
    expect(saved.actors.map((actor) => actor.components[0]?.properties.meshKind)).toEqual(["cylinder", "box"]);

    const edited = syncSceneActorsFromPrefabs(scene, prefabAssetTemplates({
      assets,
      openDocuments: [{
        ref: { kind: "prefab", path: "assets/Rock.prefab.hasset" },
        content: { components: [createMeshComponent("prefab-mesh", "sphere")] },
      }],
    }));
    expect(edited.actors.map((actor) => actor.components[0]?.properties.meshKind)).toEqual(["sphere", "box"]);
  });
});

describe("mergedPrefabComponentsForClass", () => {
  it("merges parent prefab components under local rows", () => {
    const merged = mergedPrefabComponentsForClass({
      classId: "Hero",
      parentOf: (id) => (id === "Hero" ? "Pawn" : null),
      graphs: {
        Pawn: { components: [createMeshComponent("prefab-mesh", "box")] },
        Hero: {
          components: [
            {
              ...createMeshComponent("prefab-mesh", "box"),
              properties: {
                ...createMeshComponent("prefab-mesh", "box").properties,
                meshKind: "sphere",
              },
            },
          ],
        },
      },
    });
    expect(merged?.[0]).toMatchObject({
      id: "prefab-mesh",
      properties: expect.objectContaining({ meshKind: "sphere" }),
    });
  });

  describe("through a lineage of several Classes", () => {
    // Root → Mid → Leaf → Tip: Mid overrides the mesh's shape, Leaf its transform, Tip authors nothing.
    const moved = { position: [0, 2, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] } as SerializedComponent["transform"];
    const parentOf = (id: string) => ({ Tip: "Leaf", Leaf: "Mid", Mid: "Root", Root: "Actor" } as Record<string, string>)[id] ?? null;
    const lineage = (root: SerializedComponent[]) => ({
      Root: { components: root },
      Mid: { components: [{ ...createMeshComponent("body", "sphere"), overrideKeys: ["meshKind"] }] },
      Leaf: { components: [{ ...createMeshComponent("body"), transform: moved, overrideKeys: [PREFAB_TRANSFORM_OVERRIDE] }] },
      Tip: {},
    });
    const merge = (root: SerializedComponent[]) => mergedPrefabComponentsForClass({ classId: "Tip", parentOf, graphs: lineage(root) })!;

    it("layers each subclass's overrides over its ancestors, nearest last", () => {
      const [body] = merge([createMeshComponent("body", "box")]);
      expect(body).toMatchObject({ id: "body", inheritedFrom: "Root", transform: moved, properties: { meshKind: "sphere", layer: 1 } });
      expect(body).not.toHaveProperty("overrideKeys");
    });

    it("lets a root edit of a field nobody overrides reach the last subclass, keeping the overrides", () => {
      const edited = { ...createMeshComponent("body", "box"), properties: { ...createMeshComponent("body", "box").properties, layer: 4 } };
      const [body] = merge([edited, createMeshComponent("hat", "cone")]);
      expect(body!.properties).toMatchObject({ meshKind: "sphere", layer: 4 });
      expect(body!.transform).toEqual(moved);
      expect(merge([edited, createMeshComponent("hat", "cone")]).map((row) => row.id)).toEqual(["body", "hat"]);
    });

    it("drops the overrides of a row the root removed, and lets a subclass's own row of that id replace it", () => {
      expect(merge([createMeshComponent("hat", "cone")]).map((row) => row.id)).toEqual(["hat"]);
      const own = mergedPrefabComponentsForClass({
        classId: "Tip", parentOf,
        graphs: { ...lineage([createMeshComponent("body", "box")]), Tip: { components: [createMeshComponent("body", "torus")] } },
      })!;
      expect(own[0]!.properties.meshKind).toBe("torus");
      expect(own[0]!.transform).toEqual(identity);
    });

    it("is an empty template once the root removes its last component, so instances drop its rows and keep their own", () => {
      const template = mergedPrefabComponentsForClass({ classId: "Tip", parentOf, graphs: { Root: { components: [] }, Mid: {}, Leaf: {}, Tip: {} } });
      expect(template).toEqual([]);
      const own = createMeshComponent("own", "cone");
      const placed = createActor("tip", "Tip", { classId: "Tip", components: [...instantiatePrefabComponents([createMeshComponent("body", "box")], "tip"), own] });
      expect(syncActorComponentsFromPrefab(placed, template!).map((row) => row.id)).toEqual(["own"]);
      // A lineage that never authored components has no Class template, so the compiler and the Class tab show none.
      expect(mergedPrefabComponentsForClass({ classId: "Tip", parentOf, graphs: { Root: {}, Mid: {}, Leaf: {}, Tip: {} } })).toBeNull();
    });

    it("drops what a lineage gave its instances once no Class of it has components, unless an ancestor is not known", () => {
      const graphs = { Root: {}, Mid: {}, Leaf: {}, Tip: {} };
      const own = createMeshComponent("own", "cone");
      const placed = createActor("tip", "Tip", { classId: "Tip", components: [...instantiatePrefabComponents([createMeshComponent("body", "box")], "tip"), own] });
      const synced = (parents: (id: string) => string | null | undefined) => {
        const templates = prefabTemplatesByClassId({ classIds: ["Tip"], parentOf: parents, graphs });
        return syncSceneActorsFromPrefabs({ actors: [placed] }, templates).actors[0]!.components.map((row) => row.sourceId ?? row.id);
      };
      expect(synced((id) => parentOf(id) ?? engineParentOf(id))).toEqual(["own"]);
      // Leaf's file is gone: what it gave Tip is not known, so nothing is dropped.
      expect(synced((id) => (id === "Tip" ? "Leaf" : null))).toEqual(["body", "own"]);
    });
  });

  describe("with a Root Scale", () => {
    const box = () => ({ ...createMeshComponent("body", "box"), transform: { position: [1, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] } }) as SerializedComponent;
    const hat = () => ({ ...createMeshComponent("hat", "cone"), parentId: "body", transform: { position: [0, 1, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] } }) as SerializedComponent;
    const parentOf = (id: string) => ({ Child: "Base", Base: "Actor" } as Record<string, string>)[id] ?? null;
    const template = (graphs: Parameters<typeof mergedPrefabComponentsForClass>[0]["graphs"], classId = "Child") =>
      mergedPrefabComponentsForClass({ classId, parentOf, graphs })!;

    it("bakes the Class's Root Scale into its top-level rows; children follow through their parents", () => {
      const [body, child] = template({ Base: { components: [box(), hat()], actorDefaults: { rootScale: [2, 3, 1] } }, Child: {} }, "Base");
      expect(body!.transform).toEqual({ position: [2, 0, 0], rotation: [0, 0, 0, 1], scale: [2, 3, 1] });
      expect(child!.transform).toEqual(hat().transform);
    });

    it("takes the nearest Class's Root Scale: a child inherits its parent's until it sets its own, never a product", () => {
      const base = { components: [box()], actorDefaults: { rootScale: [2, 2, 2] as [number, number, number] } };
      expect(template({ Base: base, Child: {} })[0]!.transform!.scale).toEqual([2, 2, 2]);
      expect(template({ Base: base, Child: { actorDefaults: { rootScale: [3, 3, 3] } } })[0]!.transform!.scale).toEqual([3, 3, 3]);
      // 1, 1, 1 stored on the child overrides the parent's.
      expect(template({ Base: base, Child: { actorDefaults: { rootScale: [1, 1, 1] } } })[0]!.transform).toEqual(box().transform);
    });

    it("reaches a closed Class through its header alone", () => {
      const header = (graph: SerializedGraph) => classGraphFromHeaderPayload(JSON.parse(JSON.stringify(classHeaderMeta(graph))));
      const graphs = {
        Base: header({ nodes: [], edges: [], components: [box()], actorDefaults: { rootScale: [2, 2, 2] } }),
        Child: header({ nodes: [], edges: [], actorDefaults: { rootScale: [0.5, 0.5, 0.5] } }),
      };
      expect(template(graphs)[0]!.transform!.position).toEqual([0.5, 0, 0]);
    });

    it("leaves a Scene Layer Actor lineage unscaled: its Prefab Root is the frame pivot", () => {
      const layerParentOf = (id: string) => (id === "Panel" ? "SceneLayerActor" : null);
      const rows = mergedPrefabComponentsForClass({
        classId: "Panel", parentOf: layerParentOf, graphs: { Panel: { components: [box()], actorDefaults: { rootScale: [2, 2, 2] } } },
      })!;
      expect(rows[0]!.transform).toEqual(box().transform);
    });

    it("rescales an untouched placed copy with no override, and keeps a copy's own transform override", () => {
      const before = template({ Base: { components: [box(), hat()] }, Child: {} });
      const placed = createActor("copy", "Copy", { classId: "Child", components: instantiatePrefabComponents(before, "copy") });
      const moved = { ...placed, components: placed.components.map((row) => row.sourceId === "body"
        ? { ...row, transform: { ...row.transform!, position: [5, 0, 0] as [number, number, number] }, overrideKeys: [PREFAB_TRANSFORM_OVERRIDE] }
        : row) };
      const scaled = template({ Base: { components: [box(), hat()], actorDefaults: { rootScale: [2, 2, 2] } }, Child: {} });
      const synced = syncActorComponentsFromPrefab(placed, scaled);
      expect(synced[0]).toMatchObject({ sourceId: "body", transform: { position: [2, 0, 0], scale: [2, 2, 2] } });
      expect(synced[0]).not.toHaveProperty("overrideKeys");
      expect(synced[1]!.transform).toEqual(hat().transform);
      expect(syncActorComponentsFromPrefab(moved, scaled)[0]!.transform!.position).toEqual([5, 0, 0]);
    });

    it("compares a copy's transform with the scaled template, so resetting it to that drops the override", () => {
      const scaled = template({ Base: { components: [box()], actorDefaults: { rootScale: [2, 2, 2] } }, Child: {} });
      const previous = createDefaultScene();
      const copy = createActor("copy", "Copy", { classId: "Child", components: instantiatePrefabComponents(scaled, "copy") });
      copy.components[0] = { ...copy.components[0]!, transform: { ...identity, position: [5, 0, 0] }, overrideKeys: [PREFAB_TRANSFORM_OVERRIDE] };
      previous.actors = [copy];
      const next = structuredClone(previous);
      next.actors[0]!.components[0]!.transform = structuredClone(scaled[0]!.transform);
      const stamped = stampUserComponentOverrides(previous, next, { Child: scaled });
      expect(stamped.actors[0]!.components[0]!.overrideKeys).toBeUndefined();
    });

    it("bakes a Prefab asset's Root Scale into its template, from its header or its open tab", () => {
      const assets = [{ path: "assets/Rock.prefab.hasset", header: { type: "Prefab", guid: "rock", payload: { components: [box()], rootScale: [2, 1, 1] } } }];
      expect(prefabAssetTemplates({ assets, openDocuments: [] })["prefab:rock"]![0]!.transform!.position).toEqual([2, 0, 0]);
      const open = prefabAssetTemplates({ assets, openDocuments: [{ ref: { kind: "prefab", path: "assets/Rock.prefab.hasset" }, content: { components: [box()], rootScale: [3, 1, 1] } }] });
      expect(open["prefab:rock"]![0]!.transform!.position).toEqual([3, 0, 0]);
    });
  });

  it("returns null when the class has no authored prefab", () => {
    expect(
      mergedPrefabComponentsForClass({
        classId: "Actor",
        parentOf: () => null,
        graphs: {},
      }),
    ).toBeNull();
  });
});

describe("authoredPrefabComponentsFromViews", () => {
  it("stores a subclass's own rows whole and only the fields it changes on inherited rows, so a later parent edit still reaches it", () => {
    const ancestors = [{ classId: "Base", components: [createMeshComponent("body", "box"), createMeshComponent("hat", "cone")] }];
    const views = mergePrefabComponents(ancestors, [createMeshComponent("own", "torus")]);
    // The Prefab editor changes the inherited body's shape and leaves the hat as inherited.
    const edited = views.map((view) => view.id === "body" ? { ...view, properties: { ...view.properties, meshKind: "sphere" } } : view);

    const stored = authoredPrefabComponentsFromViews(edited, ancestors);

    expect(stored.map((row) => [row.id, row.overrideKeys])).toEqual([["body", ["meshKind"]], ["own", undefined]]);
    // The parent then changes the hat and the body's layer: both reach the subclass, its shape stays its own.
    const parentEdit = [{ classId: "Base", components: [
      { ...createMeshComponent("body", "box"), properties: { ...createMeshComponent("body", "box").properties, layer: 3 } },
      createMeshComponent("hat", "capsule"),
    ] }];
    expect(mergePrefabComponents(parentEdit, stored).map((row) => [row.id, row.properties.meshKind, row.properties.layer]))
      .toEqual([["body", "sphere", 3], ["hat", "capsule", 1], ["own", "torus", 1]]);
    // A Prefab asset has no ancestors: every row is its own.
    expect(authoredPrefabComponentsFromViews(edited, [])).toHaveLength(3);
  });

  it("keeps a field or Material Instance an inherited row dropped dropped, and stores a row's own Material Instance", () => {
    const tint = { materialGuid: "mat", parameters: { Tint: { kind: "color" as const, value: [1, 0, 0, 1] as [number, number, number, number] } } };
    const body = { ...createMeshComponent("body", "box"), materialInstance: tint };
    const ancestors = [{ classId: "Base", components: [{ ...body, properties: { ...body.properties, tag: "base" } }] }];
    const edited = mergePrefabComponents(ancestors, []).map((view) => {
      const { tag: _tag, ...properties } = view.properties;
      void _tag;
      const { materialInstance: _material, ...rest } = view;
      void _material;
      return { ...rest, properties };
    });
    const stored = authoredPrefabComponentsFromViews(edited, ancestors);
    expect([...stored[0]!.overrideKeys!].sort()).toEqual(["materialInstance", "tag"]);
    const merged = mergePrefabComponents(ancestors, stored)[0]!;
    expect(merged.properties).not.toHaveProperty("tag");
    expect(merged).not.toHaveProperty("materialInstance");
    // A Prefab asset stores each row whole, Material Instance included.
    expect(authoredPrefabComponentsFromViews([body], [])[0]!.materialInstance).toEqual(tint);
  });

  it("keeps the Class variable values of every row an edit stores, and those an inherited row leaves alone inherited", () => {
    const gauge = (id: string, max: number): SerializedComponent => ({ id, classId: "Gauge", properties: {}, variables: { "member-max": max }, parentId: null });
    const ancestors = [{ classId: "Base", components: [gauge("health", 250)] }];
    const views = mergePrefabComponents(ancestors, [gauge("mana", 40)]);
    // Nothing of the inherited row differs, so it stays inherited.
    expect(authoredPrefabComponentsFromViews(views, ancestors)).toEqual([gauge("mana", 40)]);

    const edited = views.map((view) => view.id === "health" ? { ...view, variables: { "member-max": 300 } } : view);
    const stored = authoredPrefabComponentsFromViews(edited, ancestors);
    expect(stored[0]).toMatchObject({ id: "health", variables: { "member-max": 300 }, overrideKeys: ["var:member-max"] });
    expect(mergePrefabComponents(ancestors, stored).map((row) => row.variables)).toEqual([{ "member-max": 300 }, { "member-max": 40 }]);
  });

  it("keeps a reparented subclass's overrides of rows the new parent lacks as its own rows; rows it only inherited leave with the old parent", () => {
    const oldParent = [{ classId: "Old", components: [createMeshComponent("body", "box"), createMeshComponent("hat", "cone")] }];
    const stored = authoredPrefabComponentsFromViews(
      mergePrefabComponents(oldParent, [createMeshComponent("own", "torus")]).map((view) =>
        view.id === "body" ? { ...view, properties: { ...view.properties, meshKind: "sphere" } } : view),
      oldParent,
    );
    const newParent = [{ classId: "New", components: [createMeshComponent("wing", "plane")] }];
    const rehomed = rehomeOrphanedOverrides(stored, newParent);
    expect(rehomed.map((row) => [row.id, row.properties.meshKind, row.overrideKeys])).toEqual([["body", "sphere", undefined], ["own", "torus", undefined]]);
    expect(mergePrefabComponents(newParent, rehomed).map((row) => row.id)).toEqual(["wing", "body", "own"]);
    // A new parent that has the row keeps it an override.
    expect(rehomeOrphanedOverrides(stored, oldParent)).toBe(stored);
  });
});

describe("instanceTemplatesForDocuments", () => {
  it("brings a saved Scene Layer's instances up to their merged Class or Prefab, resolving each template once", () => {
    const row = (id: string, classId: string, properties: Record<string, unknown> = {}): SerializedComponent =>
      ({ id, classId, properties, parentId: null });
    const frame = row("frame", "2DPanelComponent");
    const label = { ...row("label", "2DTextComponent", { text: "HP" }), parentId: "frame" };
    const icon = row("icon", "2DTextureComponent");
    const unknown = createActor("d", "D", { classId: "Unknown" });
    const layer = {
      ...createDefaultSceneLayer(),
      actors: [
        createActor("a", "A", { classId: "Bar" }),
        createActor("b", "B", { classId: "Bar" }),
        { ...createActor("c", "C", { classId: "SceneLayerActor" }), prefabGuid: "badge" },
        unknown,
      ],
    };
    const prefabReads: string[] = [];
    const templates = instanceTemplatesForDocuments([layer], {
      classGraphs: { Frame: { components: [frame] }, Bar: { components: [label] } },
      parentOf: (id) => (id === "Bar" ? "Frame" : id === "Frame" ? "SceneLayerActor" : null),
      prefabComponents: (guid) => { prefabReads.push(guid); return guid === "badge" ? [icon] : undefined; },
    });
    expect(Object.keys(templates).sort()).toEqual(["Bar", "prefab:badge"]);
    expect(prefabReads).toEqual(["badge"]);

    const synced = syncSceneActorsFromPrefabs(layer, templates);
    expect(synced.actors.map((actor) => actor.components.map((component) => [component.sourceId, component.parentId])))
      .toEqual([
        [["frame", null], ["label", "a-2DPanelComponent-1"]],
        [["frame", null], ["label", "b-2DPanelComponent-1"]],
        [["icon", null]],
        [],
      ]);
    // The saved form keeps its layer fields, and an actor without a template is the same object.
    expect(synced.settings).toBe(layer.settings);
    expect(synced.actors[3]).toBe(unknown);
  });
});

describe("descendantClassIds", () => {
  it("includes the ancestor and children", () => {
    expect(
      descendantClassIds("Pawn", ["Actor", "Pawn", "Hero"], (id) =>
        id === "Hero" ? "Pawn" : id === "Pawn" ? "Actor" : null,
      ),
    ).toEqual(["Pawn", "Hero"]);
  });
});

describe("stampUserComponentOverrides", () => {
  it("keeps actor and component references when nothing changed", () => {
    const prefab = createMeshComponent("prefab-mesh", "box");
    const scene = createDefaultScene();
    scene.actors = [
      createActor("hero", "Hero", {
        classId: "Hero",
        components: instantiatePrefabComponents([prefab], "hero"),
      }),
      createActor("other", "Other"),
    ];

    const stamped = stampUserComponentOverrides(scene, scene, {
      Hero: [prefab],
    });

    expect(stamped.actors[0]).toBe(scene.actors[0]);
    expect(stamped.actors[0]!.components[0]).toBe(
      scene.actors[0]!.components[0],
    );
    expect(stamped.actors[1]).toBe(scene.actors[1]);
  });

  it("replaces only the actor whose component changed", () => {
    const prefab = createMeshComponent("prefab-mesh", "box");
    const previous = createDefaultScene();
    previous.actors = [
      createActor("hero", "Hero", {
        classId: "Hero",
        components: instantiatePrefabComponents([prefab], "hero"),
      }),
      createActor("other", "Other"),
    ];
    const component = previous.actors[0]!.components[0]!;
    const next = {
      ...previous,
      actors: previous.actors.map((actor, index) =>
        index === 0
          ? {
              ...actor,
              components: [
                {
                  ...component,
                  properties: { ...component.properties, meshKind: "sphere" },
                },
              ],
            }
          : actor,
      ),
    };

    const stamped = stampUserComponentOverrides(previous, next, {
      Hero: [prefab],
    });

    expect(stamped.actors[0]).not.toBe(next.actors[0]);
    expect(stamped.actors[0]!.components[0]!.overrideKeys).toContain("meshKind");
    expect(stamped.actors[1]).toBe(previous.actors[1]);
  });

  it("walks only the edited actor's edited component, reading no other actor or component", () => {
    const prefab = [createMeshComponent("prefab-body", "box"), createMeshComponent("prefab-head", "sphere")];
    const previous = createDefaultScene();
    previous.actors = Array.from({ length: 50 }, (_, index) => createActor(`hero-${index}`, `Hero ${index}`, {
      classId: "Hero", components: instantiatePrefabComponents(prefab, `hero-${index}`),
    }));
    // Every untouched actor counts reads of its components, and the edited actor's untouched component of its properties.
    let reads = 0;
    const counted = <T extends object>(target: T, key: keyof T) => {
      const value = target[key];
      Object.defineProperty(target, key, { enumerable: true, configurable: true, get: () => { reads += 1; return value; } });
    };
    for (const actor of previous.actors.slice(1)) counted(actor, "components");
    const edited = previous.actors[0]!;
    const [body, head] = edited.components as [SerializedComponent, SerializedComponent];
    counted(head, "properties");
    const next = {
      ...previous,
      actors: [
        { ...edited, components: [{ ...body, properties: { ...body.properties, meshKind: "cylinder" } }, head] },
        ...previous.actors.slice(1),
      ],
    };
    reads = 0;
    const stamped = stampUserComponentOverrides(previous, next, { Hero: prefab });
    expect(reads).toBe(0);
    stamped.actors.slice(1).forEach((actor, index) => expect(actor).toBe(previous.actors[index + 1]));
    expect(stamped.actors[0]!.components[0]!.overrideKeys).toEqual(["meshKind"]);
    expect(stamped.actors[0]!.components[1]).toBe(head);
  });

  it("keeps explicit model None across prefab material edits and resumes inheritance after reset", () => {
    const prefab = createMeshComponent("prefab-mesh", "box");
    prefab.properties.assetGuid = "model";
    const previous = createDefaultScene();
    previous.actors = [createActor("hero", "Hero", {
      classId: "Hero", components: instantiatePrefabComponents([prefab], "hero"),
    })];
    const selectedNone = structuredClone(previous);
    const mesh = selectedNone.actors[0]!.components[0]!;
    mesh.properties = patchInspectorComponentProperty(mesh, "materialGuid", null);
    const stamped = stampUserComponentOverrides(previous, selectedNone, { Hero: [prefab] });
    const changedPrefab = structuredClone(prefab);
    changedPrefab.properties.materialGuid = "new-default";
    const afterPrefabEdit = syncSceneActorsFromPrefabs(stamped, { Hero: [changedPrefab] });
    expect(afterPrefabEdit.actors[0]!.components[0]!.properties).toMatchObject({ materialGuid: null, materialSource: "override" });

    // Restore the Model default, then verify both override keys disappear so
    // a later prefab None (and then a named material) propagates again.
    const reset = structuredClone(stamped);
    const resetMesh = reset.actors[0]!.components[0]!;
    resetMesh.properties = patchInspectorComponentProperty(resetMesh, "materialGuid", MODEL_MATERIALS_PICKER_VALUE);
    const inherited = stampUserComponentOverrides(stamped, reset, { Hero: [prefab] });
    expect(inherited.actors[0]!.components[0]!.overrideKeys).toBeUndefined();
    const nonePrefab = { ...prefab, properties: patchInspectorComponentProperty(prefab, "materialGuid", null) };
    expect(syncSceneActorsFromPrefabs(inherited, { Hero: [nonePrefab] }).actors[0]!.components[0]!.properties).toMatchObject({ materialGuid: null, materialSource: "override" });
    expect(syncSceneActorsFromPrefabs(inherited, { Hero: [changedPrefab] }).actors[0]!.components[0]!.properties.materialGuid).toBe("new-default");
  });

  it("records property, transform, and parent overrides on sourced components", () => {
    const previous = createDefaultScene();
    previous.actors = [
      createActor("hero", "Hero", {
        components: [
          {
            id: "c1",
            classId: "MeshComponent",
            properties: { meshKind: "box" },
            parentId: null,
            sourceId: "prefab-mesh",
            transform: identity,
          },
        ],
      }),
    ];
    const next = structuredClone(previous);
    next.actors[0]!.components[0]!.properties.meshKind = "sphere";
    next.actors[0]!.components[0]!.transform = {
      ...identity,
      position: [1, 0, 0],
    };
    next.actors[0]!.components[0]!.parentId = "other";
    const stamped = stampUserComponentOverrides(previous, next);
    expect(stamped.actors[0]?.components[0]?.overrideKeys).toEqual(
      expect.arrayContaining([
        "meshKind",
        PREFAB_TRANSFORM_OVERRIDE,
        PREFAB_PARENT_OVERRIDE,
      ]),
    );
  });

  it("drops override keys that now match the prefab template", () => {
    const previous = createDefaultScene();
    previous.actors = [
      createActor("hero", "Hero", {
        classId: "Hero",
        components: [
          {
            id: "c1",
            classId: "MeshComponent",
            properties: { meshKind: "sphere" },
            parentId: null,
            sourceId: "prefab-mesh",
            overrideKeys: ["meshKind"],
            transform: identity,
          },
        ],
      }),
    ];
    const next = structuredClone(previous);
    next.actors[0]!.components[0]!.properties.meshKind = "box";
    const stamped = stampUserComponentOverrides(previous, next, {
      Hero: [createMeshComponent("prefab-mesh", "box")],
    });
    expect(stamped.actors[0]?.components[0]?.overrideKeys).toBeUndefined();
  });
});

describe("prefab overrides through edit history", () => {
  it.each(["property", "transform"] as const)("preserves %s inheritance through a scrub, Undo, Redo and recovery", (kind) => {
    const prefab = createMeshComponent("prefab-mesh", "box");
    const initial = { ...createDefaultScene(), actors: [createActor("hero", "Hero", {
      classId: "Hero", components: instantiatePrefabComponents([prefab], "hero"),
    })] };
    const session = new EditSession();
    const id = "scene:Main";
    const lines: string[] = [];
    let live = initial;
    for (const value of [1, 2]) {
      const next = structuredClone(live);
      if (kind === "property") next.actors[0]!.components[0]!.properties.meshKind = value === 1 ? "sphere" : "cylinder";
      else next.actors[0]!.components[0]!.transform = { ...identity, position: [value * 5, 0, 0] };
      const intended = stampUserComponentOverrides(live, next, { Hero: [prefab] });
      const applied = session.applyBatch(id, live, diffSceneCommands(live, intended))!;
      live = applied.doc;
      lines.push(serializeJournalLine({ v: 1, docId: id, at: "2026-10-02T00:00:00Z", command: commandToJournalPayload(applied.command) }));
    }
    const updatedPrefab = { ...prefab, properties: { ...prefab.properties, meshKind: "sphere" }, transform: { ...identity, position: [20, 0, 0] as [number, number, number] } };
    const undone = session.undo(id, live)!;
    expect(undone.doc).toEqual(initial);
    expect(session.canUndo(id)).toBe(false);
    const inherited = syncActorComponentsFromPrefab(undone.doc.actors[0]!, [updatedPrefab])[0]!;
    expect(inherited.properties.meshKind).toBe("sphere");
    expect(inherited.transform?.position).toEqual([20, 0, 0]);
    const redone = session.redo(id, undone.doc)!;
    const recovered = replayJournalLines(lines, new Map([[id, initial]])).documents.get(id)!;
    for (const scene of [redone.doc, recovered]) {
      const synced = syncActorComponentsFromPrefab(scene.actors[0]!, [updatedPrefab])[0]!;
      expect(synced.sourceId).toBe(prefab.id);
      expect(synced.overrideKeys).toEqual([kind === "property" ? "meshKind" : PREFAB_TRANSFORM_OVERRIDE]);
      if (kind === "property") expect(synced.properties.meshKind).toBe("cylinder");
      else expect(synced.transform?.position).toEqual([10, 0, 0]);
    }
  });

  it("records metadata-only adoption and clearing overrides as reversible journalled state", () => {
    const initial = { ...createDefaultScene(), actors: [createActor("hero", "Hero", {
      classId: "Hero", components: [createMeshComponent("mesh", "box")],
    })] };
    const linked = structuredClone(initial);
    linked.actors[0]!.components[0]!.sourceId = "prefab-mesh";
    linked.actors[0]!.components[0]!.overrideKeys = ["meshKind"];
    const session = new EditSession();
    const added = session.applyBatch("scene:Main", initial, diffSceneCommands(initial, linked))!;
    expect(added.doc).toEqual(linked);
    const cleared = structuredClone(linked);
    delete cleared.actors[0]!.components[0]!.overrideKeys;
    const removed = session.applyBatch("scene:Main", added.doc, diffSceneCommands(added.doc, cleared))!;
    expect(removed.doc).toEqual(cleared);
    expect(session.undo("scene:Main", removed.doc)?.doc).toEqual(linked);
    const lines = [added, removed].map(({ command }) => serializeJournalLine({ v: 1, docId: "scene:Main", at: "2026-10-02T00:00:00Z", command: commandToJournalPayload(command) }));
    expect(replayJournalLines(lines, new Map([["scene:Main", initial]])).documents.get("scene:Main")).toEqual(cleared);
  });
});
