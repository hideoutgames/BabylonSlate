import { describe, expect, it } from "vitest";
import {
  createActor,
  createDefaultScene,
  createMeshComponent,
  createTimelineClip,
} from "@haptic/core";
import { MoveNodeCommand, SetGraphActorDefaultsCommand, SetGraphFunctionGraphsCommand, SetGraphGameInstanceDefaultsCommand, SetGraphOverlayDesignCommand } from "./commands/graph";
import {
  AddActorCommand,
  AddComponentCommand,
  RemoveActorCommand,
  RemoveComponentCommand,
  RenameActorCommand,
  ReorderActorCommand,
  ReorderComponentCommand,
  ReparentActorCommand,
  ReparentComponentCommand,
  SetActorFlagsCommand,
  SetActorTransformCommand,
  SetActorsTransformsCommand,
  SetComponentPropertyCommand,
  SetComponentLinkageCommand,
  SetComponentTransformCommand,
  SetSceneNameCommand,
  SetSceneSettingCommand,
  SetViewportModeCommand,
  AddFolderCommand,
  RemoveFolderCommand,
  RenameFolderCommand,
  ReparentFolderCommand,
  SetActorFolderCommand,
  SCENE_COMMAND_TYPES,
} from "./commands/scene";
import { SetAssetDocumentCommand } from "./commands/asset-document";
import { ReplaceSceneCommand } from "./commands/replace-scene";
import { SetActorSuppressedComponentsCommand, SetComponentMaterialInstanceCommand } from "./commands/scene-instance";
import {
  AddTimelineClipCommand,
  RemoveTimelineClipCommand,
  ReorderTimelineClipCommand,
  SetTimelineClipCommand,
} from "./commands/scene-timeline";
import {
  ReorderFolderCommand,
  SetActorClassCommand,
  SetActorFieldCommand,
  SetActorPropertiesCommand,
  SetComponentClassCommand,
  SetComponentNameCommand,
  SetComponentTransformPresenceCommand,
  SetSceneOverlayEditorCommand,
  SetSceneScriptCommand,
} from "./commands/scene-fields";
import {
  commandToJournalPayload,
  parseJournalLine,
  reviveCommand,
  serializeJournalLine,
  type JournalLine,
} from "./journal";

describe("journal", () => {
  it("replays and undoes an optional scene setting reset after JSON serialization", () => {
    const scene = createDefaultScene();
    scene.settings.celShading = { shadowBands: 3 };
    const reset = new SetSceneSettingCommand("celShading", { shadowBands: 3 }, undefined);
    const serialized = serializeJournalLine({
      v: 1,
      docId: "scene:assets/main.scene.hasset",
      at: "2026-09-14T12:00:00.000Z",
      command: commandToJournalPayload(reset),
    });
    const revived = reviveCommand(parseJournalLine(serialized).command)!;
    const applied = revived.apply(scene) as typeof scene;
    expect(Object.hasOwn(applied.settings, "celShading")).toBe(false);
    expect(revived.invert().apply(applied)).toStrictEqual(scene);
  });

  it("serializes and parses journal lines", () => {
    const line: JournalLine = {
      v: 1,
      docId: "graph:assets/main.class.hasset",
      at: "2026-08-11T17:00:00.000Z",
      command: {
        type: "graph.moveNode",
        nodeId: "log-1",
        from: { x: 0, y: 0 },
        to: { x: 10, y: 20 },
      },
    };

    const serialized = serializeJournalLine(line);
    expect(parseJournalLine(serialized)).toEqual(line);
  });

  it("rejects invalid journal lines", () => {
    expect(() => parseJournalLine('{"v":2}')).toThrow("Invalid journal line");
  });

  it("revives graph commands from journal payloads", () => {
    const payload = commandToJournalPayload(
      new MoveNodeCommand("node-1", { x: 0, y: 0 }, { x: 5, y: 5 }),
    );
    const revived = reviveCommand(payload);

    expect(revived).toBeInstanceOf(MoveNodeCommand);
    const graph = {
      nodes: [
        {
          id: "node-1",
          type: "debug.log",
          position: { x: 0, y: 0 },
          data: {},
        },
      ],
      edges: [],
    };
    const next = revived!.apply(graph) as typeof graph;
    expect(next.nodes[0]?.position).toEqual({ x: 5, y: 5 });
  });

  it("round-trips SetGraphFunctionGraphsCommand through the journal", () => {
    const functionGraphs = {
      "fn-1": {
        nodes: [
          {
            id: "fn-1-input",
            type: "flow.function.input",
            position: { x: 80, y: 120 },
            data: { title: "Input" },
          },
        ],
        edges: [],
      },
    };
    const payload = commandToJournalPayload(
      new SetGraphFunctionGraphsCommand(undefined, functionGraphs),
    );
    expect(payload.type).toBe("graph.setFunctionGraphs");
    const revived = reviveCommand(payload);
    expect(revived).toBeInstanceOf(SetGraphFunctionGraphsCommand);
    const next = revived!.apply({ nodes: [], edges: [] }) as {
      functionGraphs?: typeof functionGraphs;
    };
    expect(next.functionGraphs).toEqual(functionGraphs);
  });

  it("round-trips SetGraphActorDefaultsCommand through the journal", () => {
    const actorDefaults = { generateOverlapEvents: false, eventTick: "disabled" as const };
    const revived = reviveCommand(commandToJournalPayload(new SetGraphActorDefaultsCommand(undefined, actorDefaults)));
    expect(revived).toBeInstanceOf(SetGraphActorDefaultsCommand);
    expect((revived!.apply({ nodes: [], edges: [] }) as { actorDefaults?: unknown }).actorDefaults).toEqual(actorDefaults);
  });

  it("round-trips SetGraphGameInstanceDefaultsCommand through the journal", () => {
    const revived = reviveCommand(commandToJournalPayload(new SetGraphGameInstanceDefaultsCommand(undefined, { tickOnPause: true })));
    expect(revived).toBeInstanceOf(SetGraphGameInstanceDefaultsCommand);
    expect((revived!.apply({ nodes: [], edges: [] }) as { gameInstanceDefaults?: unknown }).gameInstanceDefaults).toEqual({ tickOnPause: true });
  });

  it("round-trips SetGraphOverlayDesignCommand through the journal", () => {
    const overlayDesign = { sizeMode: "desired" as const, customSizePx: { width: 400, height: 300 }, rootAnchor: "center" as const };
    const revived = reviveCommand(commandToJournalPayload(new SetGraphOverlayDesignCommand(undefined, overlayDesign)));
    expect(revived).toBeInstanceOf(SetGraphOverlayDesignCommand);
    expect((revived!.apply({ nodes: [], edges: [] }) as { overlayDesign?: unknown }).overlayDesign).toEqual(overlayDesign);
  });

  it("round-trips every scene command type through the journal", () => {
    const scene = createDefaultScene();
    scene.actors[0]!.components.push(createMeshComponent("c1", "box"));
    const actorId = scene.actors[0]!.id;
    const componentId = scene.actors[0]!.components[0]!.id;
    const commands = [
      new SetActorSuppressedComponentsCommand(actorId, undefined, ["prefab-removed"]),
      new SetComponentMaterialInstanceCommand(actorId, componentId, undefined, { materialGuid: "mat", parameters: { Amount: { kind: "float", value: 0.5 } } }),
      new ReplaceSceneCommand(scene, { ...scene, name: "Replaced" }),
      new SetActorPropertiesCommand(actorId, undefined, { sceneLayerActors: [{ classId: "Hud", defaults: {} }] }),
      new SetActorFieldCommand(actorId, "variables", undefined, { "member-speed": 4 }),
      new SetActorClassCommand(actorId, "Actor", "Door"),
      new SetComponentClassCommand(actorId, componentId, "MeshComponent", "LightComponent"),
      new SetComponentNameCommand(actorId, componentId, undefined, "Hero Body"),
      new SetComponentTransformPresenceCommand(actorId, componentId, scene.actors[0]!.components[0]!.transform, undefined),
      new ReorderFolderCommand("f1", 0, 1),
      new SetSceneOverlayEditorCommand(undefined, true),
      new SetSceneScriptCommand(undefined, { nodes: [], edges: [], members: [] }, "script:move:n1"),
      new AddActorCommand(createActor("added", "Added"), 1),
      new RemoveActorCommand(scene.actors[0]!, 0),
      new SetActorTransformCommand(
        actorId,
        scene.actors[0]!.transform,
        { position: [1, 2, 3], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
      ),
      new SetActorsTransformsCommand([
        {
          actorId,
          from: scene.actors[0]!.transform,
          to: { position: [1, 2, 3], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
        },
        {
          actorId: "other",
          from: scene.actors[0]!.transform,
          to: { position: [4, 5, 6], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
        },
      ]),
      new RenameActorCommand(actorId, "Actor", "Renamed"),
      new ReparentActorCommand(actorId, null, null),
      new ReorderActorCommand(actorId, 0, 0),
      new SetActorFlagsCommand(
        actorId,
        { visible: true, locked: false },
        { visible: false, locked: true },
      ),
      new AddComponentCommand(actorId, createMeshComponent("c9", "sphere")),
      new RemoveComponentCommand(
        actorId,
        scene.actors[0]!.components[0]!,
        0,
      ),
      new ReorderComponentCommand(actorId, componentId, 0, 0),
      new ReparentComponentCommand(actorId, componentId, null, null),
      new SetComponentLinkageCommand(actorId, componentId, {}, { sourceId: "prefab-mesh", overrideKeys: ["meshKind"] }),
      new SetComponentPropertyCommand(
        actorId,
        componentId,
        "meshKind",
        "box",
        "sphere",
      ),
      new SetComponentTransformCommand(
        actorId,
        componentId,
        scene.actors[0]!.components[0]!.transform!,
        { position: [1, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
      ),
      new SetSceneSettingCommand("fogEnabled", false, true),
      new SetViewportModeCommand("3d", "2d"),
      new SetSceneNameCommand("Main", "Level 1"),
      new AddFolderCommand({ id: "f1", name: "One", parentFolderId: null }),
      new RemoveFolderCommand({ id: "f1", name: "One", parentFolderId: null }),
      new RenameFolderCommand("f1", "One", "Renamed"),
      new ReparentFolderCommand("f1", null, "f2"),
      new SetActorFolderCommand(actorId, null, "f1"),
      new AddTimelineClipCommand(createTimelineClip("c1", "Intro")),
      new RemoveTimelineClipCommand(createTimelineClip("c1", "Intro"), 0),
      new SetTimelineClipCommand("c1", createTimelineClip("c1", "Intro"), createTimelineClip("c1", "Outro"), "timelineClip:c1"),
      new ReorderTimelineClipCommand("c1", 0, 1),
    ];

    for (const command of commands) {
      const payload = commandToJournalPayload(command);
      const revived = reviveCommand(payload);
      expect(revived, `no reviver for ${command.type}`).not.toBeNull();
      expect(revived!.type).toBe(command.type);
      expect(revived!.apply(createDefaultScene())).toEqual(
        command.apply(createDefaultScene()),
      );
    }

    // Guards against a new scene command shipping without a journal reviver.
    expect(new Set(commands.map((command) => command.type))).toEqual(
      new Set(SCENE_COMMAND_TYPES),
    );
  });

  it("round-trips asset document merge keys", () => {
    const command = new SetAssetDocumentCommand(
      { n: 1 },
      { n: 2 },
      "tilemap-stroke:abc",
    );
    // Undo history has already measured the command; its size stays out of the journal.
    expect(command.byteSize).toBe(new TextEncoder().encode('{"n":1}{"n":2}').byteLength);
    const payload = commandToJournalPayload(command);
    expect(payload).toEqual({
      type: "asset.setDocument",
      from: { n: 1 },
      to: { n: 2 },
      mergeKey: "tilemap-stroke:abc",
    });
    const revived = reviveCommand(payload) as SetAssetDocumentCommand | null;
    expect(revived).toBeInstanceOf(SetAssetDocumentCommand);
    expect(revived!.mergeKey).toBe("tilemap-stroke:abc");
    expect(revived!.apply({ n: 1 })).toEqual({ n: 2 });
    expect(revived!.byteSize).toBe(command.byteSize);
  });
});
