import { describe, expect, it } from "vitest";
import type { SerializedGraph } from "@haptic/core";
import {
  ensureEventNodeOnGraph,
  isScriptCatalogNodeAllowed,
  nativeEventStubs,
} from "./class-members";

describe("nativeEventStubs", () => {
  it("lists Actor lifecycle events", () => {
    const stubs = nativeEventStubs({ parentClass: "Actor" });
    expect(stubs.map((stub) => stub.eventType)).toEqual([
      "flow.event.beginPlay",
      "flow.event.tick",
      "flow.event.physicsTick",
      "flow.event.destroyed",
      "flow.event.stateRestored",
      "flow.event.navigationGenerationFinished",
      "flow.event.portalTraveled",
    ]);
    expect(stubs.find((stub) => stub.eventType === "flow.event.physicsTick")?.name).toBe("Event Physics Tick");
  });

  it("defaults to Actor events when no parent class is given", () => {
    expect(nativeEventStubs().map((stub) => stub.eventType)).toEqual([
      "flow.event.beginPlay",
      "flow.event.tick",
      "flow.event.physicsTick",
      "flow.event.destroyed",
      "flow.event.stateRestored",
      "flow.event.navigationGenerationFinished",
      "flow.event.portalTraveled",
    ]);
  });

  it("offers Event Physics Tick on Actors, components and Scene and Scene Layer scripts only", () => {
    const parents: Record<string, string> = {
      Hud: "SceneLayerActor", SceneLayerActor: "Actor", Counter: "ActorComponent", ActorComponent: "Object",
      Save: "GameSubsystem", GameSubsystem: "Subsystem", Weather: "SceneSubsystem", SceneSubsystem: "Subsystem", Subsystem: "Object",
      Tools: "FunctionLibrary", Task: "BTTask", Scene: "Object", SceneLayer: "Object", Note: "Object",
    };
    const parentOf = (id: string) => parents[id] ?? null;
    const tickable: SerializedGraph = {
      nodes: [], edges: [], members: [{ id: "tickable", kind: "interface", name: "Tickable Object", assetGuid: "engine:TickableObject" }],
    };
    const offers = (parentClass: string, graph?: SerializedGraph) => {
      const options = { parentClass, parentOf, ...(graph ? { graph } : {}) };
      const listed = nativeEventStubs(options).some((stub) => stub.eventType === "flow.event.physicsTick");
      // Events + and Add Node agree.
      expect(isScriptCatalogNodeAllowed("flow.event.physicsTick", options)).toBe(listed);
      return listed;
    };
    for (const parentClass of ["Actor", "Hud", "Counter", "Scene", "SceneLayer"]) expect(offers(parentClass)).toBe(true);
    for (const parentClass of ["GameInstance", "Save", "Weather", "Tools", "Task"]) expect(offers(parentClass)).toBe(false);
    expect(offers("Note", tickable)).toBe(false);
  });

  it("exposes lifecycle events on ActorComponent descendants without Actor collision events", () => {
    const options = { parentClass: "Counter", parentOf: (id: string) => id === "Counter" ? "ActorComponent" : id === "ActorComponent" ? "Object" : null };
    expect(nativeEventStubs(options).map((stub) => stub.eventType)).toEqual(["flow.event.beginPlay", "flow.event.tick", "flow.event.physicsTick", "flow.event.destroyed"]);
    for (const event of nativeEventStubs(options)) expect(isScriptCatalogNodeAllowed(event.eventType, options)).toBe(true);
    expect(isScriptCatalogNodeAllowed("flow.event.hit", options)).toBe(false);
  });

  it("gives a Scene or Scene Layer script Begin Play, Tick and Destroyed but no Actor events", () => {
    for (const parentClass of ["Scene", "SceneLayer"]) {
      const options = { parentClass, parentOf: (id: string) => (id === "Scene" || id === "SceneLayer" ? "Object" : null) };
      const stubs = nativeEventStubs(options).map((stub) => stub.eventType);
      expect(stubs).toEqual(expect.arrayContaining(["flow.event.beginPlay", "flow.event.tick", "flow.event.destroyed"]));
      for (const event of stubs) expect(isScriptCatalogNodeAllowed(event, options)).toBe(true);
      expect(isScriptCatalogNodeAllowed("flow.event.hit", options)).toBe(false);
      expect(isScriptCatalogNodeAllowed("flow.event.beginOverlap", options)).toBe(false);
      // No Call Parent: the script runs as the Scene or layer itself.
      const seeded = ensureEventNodeOnGraph({ nodes: [], edges: [] }, "flow.event.destroyed", { title: "Event Destroyed", parentClassId: parentClass });
      expect(seeded.nodes.map((node) => node.type)).toEqual(["flow.event.destroyed"]);
    }
  });

  it("lists On Init on an Object class, and Tick only once it or a parent implements Tickable Object", () => {
    const tickable: SerializedGraph = {
      nodes: [], edges: [], members: [{ id: "tickable", kind: "interface", name: "Tickable Object", assetGuid: "engine:TickableObject" }],
    };
    const parentOf = (id: string) => (id === "Counter" ? "Object" : null);
    const types = (options: Parameters<typeof nativeEventStubs>[0]) => nativeEventStubs(options).map((stub) => stub.eventType);
    expect(types({ parentClass: "Object" })).toEqual(["flow.event.init"]);
    expect(isScriptCatalogNodeAllowed("flow.event.tick", { parentClass: "Object" })).toBe(false);
    expect(isScriptCatalogNodeAllowed("flow.event.beginPlay", { parentClass: "Object" })).toBe(false);
    expect(types({ parentClass: "Object", graph: tickable })).toEqual(["flow.event.init", "flow.event.tick"]);
    expect(isScriptCatalogNodeAllowed("flow.event.tick", { parentClass: "Object", graph: tickable })).toBe(true);
    // Inherited from the parent Class's graph.
    const child = { parentClass: "Counter", parentOf, parentGraphs: { Counter: tickable } };
    expect(types(child)).toEqual(["flow.event.init", "flow.event.tick"]);
    // An Actor neither gains On Init nor depends on the interface for Tick.
    expect(types({ parentClass: "Actor", graph: tickable })).not.toContain("flow.event.init");
  });

  it("lists Game Instance lifecycle and scene events, not Actor Begin Play or Destroyed", () => {
    expect(
      nativeEventStubs({ parentClass: "GameInstance" }).map((stub) => stub.eventType),
    ).toEqual([
      "flow.event.gameLoaded",
      "flow.event.scalabilityChanged",
      "flow.event.init",
      "flow.event.tick",
      "flow.event.end",
      "flow.event.firstSceneLoaded",
      "flow.event.sceneStartLoading",
      "flow.event.sceneFinishLoading",
      "flow.event.sceneExit",
      "flow.event.navigationGenerationFinished",
    ]);
    expect(
      isScriptCatalogNodeAllowed("flow.event.beginPlay", {
        parentClass: "GameInstance",
      }),
    ).toBe(false);
    expect(
      isScriptCatalogNodeAllowed("flow.event.destroyed", {
        parentClass: "GameInstance",
      }),
    ).toBe(false);
    expect(
      isScriptCatalogNodeAllowed("flow.event.tick", {
        parentClass: "GameInstance",
      }),
    ).toBe(true);
    expect(
      isScriptCatalogNodeAllowed("flow.event.init", { parentClass: "Actor" }),
    ).toBe(false);
    expect(
      isScriptCatalogNodeAllowed("flow.event.sceneExit", {
        parentClass: "Actor",
      }),
    ).toBe(false);
    expect(
      isScriptCatalogNodeAllowed("gameInstance.getSceneReference", {
        parentClass: "GameInstance",
      }),
    ).toBe(true);
    expect(
      isScriptCatalogNodeAllowed("gameInstance.getSceneLoadingProgress", {
        parentClass: "Actor",
      }),
    ).toBe(false);
  });

  describe("subsystem lineages", () => {
    // Project classes: Save -> GameSubsystem, Weather -> SceneSubsystem,
    // RainWeather -> Weather (user -> user chain).
    const parents: Record<string, string> = {
      Save: "GameSubsystem",
      Weather: "SceneSubsystem",
      RainWeather: "Weather",
      GameSubsystem: "Subsystem",
      SceneSubsystem: "Subsystem",
      Subsystem: "Object",
    };
    const parentOf = (id: string) => parents[id] ?? null;
    const game = { parentClass: "Save", parentOf };
    const scene = { parentClass: "RainWeather", parentOf };
    const sceneEvents = [
      "flow.event.sceneLoaded",
      "flow.event.streamedSceneLoaded",
      "flow.event.streamedSceneUnloaded",
      "flow.event.sceneLayerAdded",
      "flow.event.sceneLayerRemoved",
      "flow.event.sceneActorSpawned",
      "flow.event.sceneActorDestroyed",
    ];

    it("gives a GameSubsystem class exactly the Game Instance events", () => {
      expect(nativeEventStubs(game).map((stub) => stub.eventType)).toEqual([
        "flow.event.gameLoaded",
        "flow.event.scalabilityChanged",
        "flow.event.init",
        "flow.event.tick",
        "flow.event.end",
        "flow.event.firstSceneLoaded",
        "flow.event.sceneStartLoading",
        "flow.event.sceneFinishLoading",
        "flow.event.sceneExit",
        "flow.event.navigationGenerationFinished",
      ]);
    });

    it("gives a SceneSubsystem subclass Init, Tick, End and the scene events", () => {
      expect(nativeEventStubs(scene).map((stub) => stub.name)).toEqual([
        "Event On Init",
        "Event Tick",
        "Event On End",
        "Event On Scene Loaded",
        "Event On Streamed Scene Loaded",
        "Event On Streamed Scene Unloaded",
        "Event On Scene Layer Added",
        "Event On Scene Layer Removed",
        "Event On Scene Actor Spawned",
        "Event On Scene Actor Destroyed",
        "Event On Navigation Generation Finished",
      ]);
    });

    it("offers the scene events only in SceneSubsystem lineages", () => {
      for (const eventType of sceneEvents) {
        expect(isScriptCatalogNodeAllowed(eventType, scene)).toBe(true);
        expect(isScriptCatalogNodeAllowed(eventType, game)).toBe(false);
        expect(
          isScriptCatalogNodeAllowed(eventType, { parentClass: "GameInstance" }),
        ).toBe(false);
        expect(
          isScriptCatalogNodeAllowed(eventType, { parentClass: "Actor" }),
        ).toBe(false);
      }
    });

    it("gates Game Instance events, getters, Tick and Scalability by subsystem lineage", () => {
      const allowed = (nodeId: string, options: typeof game) =>
        isScriptCatalogNodeAllowed(nodeId, options);
      expect(allowed("flow.event.sceneExit", game)).toBe(true);
      expect(allowed("flow.event.sceneExit", scene)).toBe(false);
      expect(allowed("gameInstance.getSceneLoadingProgress", game)).toBe(true);
      expect(allowed("gameInstance.getSceneLoadingProgress", scene)).toBe(false);
      expect(allowed("gameInstance.getSceneReference", game)).toBe(true);
      expect(allowed("gameInstance.getSceneReference", scene)).toBe(true);
      expect(allowed("flow.event.tick", game)).toBe(true);
      expect(allowed("flow.event.tick", scene)).toBe(true);
      expect(allowed("flow.event.scalabilityChanged", game)).toBe(true);
      expect(allowed("flow.event.scalabilityChanged", scene)).toBe(false);
      expect(allowed("flow.event.beginPlay", scene)).toBe(false);
    });
  });

  describe("On Game Loaded and Scalability Changed hosts", () => {
    // A project class on each engine host, user subclass first; Scene and Scene Layer scripts by asset class.
    const parents: Record<string, string> = {
      MyGame: "GameInstance", GameInstance: "Object",
      Inventory: "GameSubsystem", GameSubsystem: "Subsystem", Weather: "SceneSubsystem", SceneSubsystem: "Subsystem", Subsystem: "Object",
      "SceneLayer:hud": "SceneLayer", SceneLayer: "Object", "Scene:level": "Scene", Scene: "Object",
      HudButton: "SceneLayerActor", Menu: "SceneLayerActorSwitcher", SceneLayerActorSwitcher: "SceneLayerActor", SceneLayerActor: "Actor",
      Hero: "Actor", Actor: "Object", Counter: "ActorComponent", ActorComponent: "Object",
    };
    const parentOf = (id: string) => parents[id] ?? null;
    // Parent class, then whether it gets On Game Loaded and Scalability Changed.
    it.each<[string, boolean, boolean]>([
      ["MyGame", true, true],
      ["Inventory", true, true],
      ["SceneLayer", false, true],
      ["SceneLayer:hud", false, true],
      ["HudButton", false, true],
      ["Menu", false, true],
      ["Hero", false, false],
      ["Counter", false, false],
      ["Scene", false, false],
      ["Scene:level", false, false],
      ["Weather", false, false],
    ])("%s: Events menu and Add Node offer On Game Loaded %s, Scalability Changed %s", (parentClass, gameLoaded, scalability) => {
      const options = { parentClass, parentOf };
      const listed = nativeEventStubs(options).map((stub) => stub.eventType);
      for (const [eventType, expected] of [["flow.event.gameLoaded", gameLoaded], ["flow.event.scalabilityChanged", scalability]] as const) {
        expect([isScriptCatalogNodeAllowed(eventType, options), listed.includes(eventType)], eventType).toEqual([expected, expected]);
      }
    });
  });

  it("offers Get Game Instance in runtime hosts only and never the generic Get Subsystem", () => {
    for (const parentClass of ["Actor", "GameInstance", "FunctionLibrary", "BTTask", "Object"]) {
      expect(isScriptCatalogNodeAllowed("gameInstance.get", { parentClass })).toBe(true);
    }
    const editorParentOf = (id: string) =>
      id === "EditorFunctionLibrary" ? "FunctionLibrary" : id === "Object" ? null : "Object";
    for (const parentClass of ["EditorUtilityObject", "EditorFunctionLibrary"]) {
      expect(
        isScriptCatalogNodeAllowed("gameInstance.get", { parentClass, parentOf: editorParentOf }),
      ).toBe(false);
    }
    expect(isScriptCatalogNodeAllowed("subsystem.get", { parentClass: "Actor" })).toBe(false);
  });

  it("does not treat leftover EditorUtilityInterface as a logic host", () => {
    expect(
      nativeEventStubs({
        assetType: "EditorUtilityInterface",
        parentClass: "Object",
      }),
    ).toEqual([]);
  });

  it("lists editor lifecycle events when ancestry includes EditorUtilityObject", () => {
    const stubs = nativeEventStubs({
      parentClass: "EditorUtilityObject",
      parentOf: (id) => (id === "EditorUtilityObject" ? "Object" : null),
    });
    expect(stubs.map((stub) => stub.eventType)).toEqual([
      "flow.event.editorBeginPlay",
      "flow.event.editorStartup",
      "flow.event.sceneOpen",
      "flow.event.sceneSaved",
      "flow.event.editorShutdown",
    ]);
  });

  it("adds On Command Run when ancestry includes DebugCommand", () => {
    const stubs = nativeEventStubs({
      parentClass: "DebugCommand",
      parentOf: (id) => (id === "DebugCommand" ? "Object" : null),
    });
    expect(stubs.some((stub) => stub.eventType === "flow.event.commandRun")).toBe(
      true,
    );
    expect(stubs.some((stub) => stub.eventType === "flow.event.beginPlay")).toBe(
      false,
    );
  });

  it("lists On Activate, On Tick, and On Abort for BTTask instead of Begin Play", () => {
    expect(nativeEventStubs({ parentClass: "BTTask" }).map((stub) => stub.eventType)).toEqual(
      ["bt.event.activate", "bt.event.tick", "bt.event.abort"],
    );
  });

  it("lists On Evaluate for BTDecorator instead of Begin Play", () => {
    expect(
      nativeEventStubs({ parentClass: "BTDecorator" }).map((stub) => stub.eventType),
    ).toEqual(["bt.event.evaluate"]);
  });

  it("lists On Tick for BTService instead of Begin Play", () => {
    expect(nativeEventStubs({ parentClass: "BTService" }).map((stub) => stub.eventType)).toEqual(
      ["bt.event.tick"],
    );
  });

  it.each([
    ["RichText2DAppearMode", "flow.event.richTextLetterAppear", "Event On Letter Appear"],
    ["RichText2DLetterEffect", "flow.event.richTextUpdateLetters", "Event On Update Letters"],
  ])("offers %s its letter event alone, and no other lineage", (parentClass, eventType, name) => {
    expect(nativeEventStubs({ parentClass })).toEqual([{ eventType, name }]);
    expect(isScriptCatalogNodeAllowed(eventType, { parentClass })).toBe(true);
    for (const other of ["Actor", "Object", "GameInstance", "BTService", parentClass === "RichText2DAppearMode" ? "RichText2DLetterEffect" : "RichText2DAppearMode"]) {
      expect(isScriptCatalogNodeAllowed(eventType, { parentClass: other }), other).toBe(false);
    }
  });

  it("offers a Custom Easing Curve no events: the engine only calls its Evaluate", () => {
    expect(nativeEventStubs({ parentClass: "CustomEasingCurve" })).toEqual([]);
    expect(isScriptCatalogNodeAllowed("flow.event.init", { parentClass: "CustomEasingCurve" })).toBe(false);
  });

  it("offers a Rich Text Decorator no events: the engine only calls its Get Tag and Decorate", () => {
    expect(nativeEventStubs({ parentClass: "RichText2DDecorator" })).toEqual([]);
    expect(isScriptCatalogNodeAllowed("flow.event.richTextUpdateLetters", { parentClass: "RichText2DDecorator" })).toBe(false);
  });

  it("offers Get Tag Value only in Letter Effect and Decorator graphs, where its tag is", () => {
    expect(isScriptCatalogNodeAllowed("richText.getTagValue", { parentClass: "RichText2DLetterEffect" })).toBe(true);
    expect(isScriptCatalogNodeAllowed("richText.getTagValue", { parentClass: "RichText2DDecorator" })).toBe(true);
    for (const other of ["Actor", "Object", "SceneLayerActor", "RichText2DAppearMode", "FunctionLibrary", "CustomEasingCurve"]) {
      expect(isScriptCatalogNodeAllowed("richText.getTagValue", { parentClass: other }), other).toBe(false);
    }
  });

  it.each([
    "flow.event.richTextLetterShown", "flow.event.richTextAppearFinished", "flow.event.richTextDisappearFinished",
  ])("binds %s to an attached 2D Rich Text on an Actor, never in a Function Library", (eventType) => {
    expect(isScriptCatalogNodeAllowed(eventType, { parentClass: "SceneLayerActor" })).toBe(true);
    expect(isScriptCatalogNodeAllowed(eventType, { parentClass: "FunctionLibrary" })).toBe(false);
  });

  it("allows collision events only on Actor graphs", () => {
    expect(
      isScriptCatalogNodeAllowed("flow.event.hit", { parentClass: "Actor" }),
    ).toBe(true);
    expect(
      isScriptCatalogNodeAllowed("flow.event.beginOverlap", {
        parentClass: "Actor",
      }),
    ).toBe(true);
    expect(
      isScriptCatalogNodeAllowed("flow.event.hit", {
        parentClass: "Object",
      }),
    ).toBe(false);
    expect(
      isScriptCatalogNodeAllowed("flow.event.hit", {
        parentClass: "FunctionLibrary",
      }),
    ).toBe(false);
  });

  it("lists actor selection events but no component mouse events as SceneLayerActor natives", () => {
    expect(
      nativeEventStubs({ parentClass: "SceneLayerActor" }).map(
        (stub) => stub.eventType,
      ),
    ).toEqual([
      "flow.event.beginPlay",
      "flow.event.tick",
      "flow.event.physicsTick",
      "flow.event.destroyed",
      "flow.event.scalabilityChanged",
      "flow.event.sceneLayerActorSwitchedTo",
      "flow.event.sceneLayerActorSwitchedFrom",
    ]);
    expect(
      isScriptCatalogNodeAllowed("flow.event.onClick", {
        parentClass: "SceneLayerActor",
      }),
    ).toBe(true);
    expect(
      isScriptCatalogNodeAllowed("flow.event.onClick", { parentClass: "Actor" }),
    ).toBe(false);
  });

  it("offers switcher events only on the switcher lineage with readable titles", () => {
    const parents: Record<string, string> = { CustomMenu: "SceneLayerActorSwitcher", SceneLayerActorSwitcher: "SceneLayerActor", SceneLayerActor: "Actor", Actor: "Object" };
    const options = { parentClass: "CustomMenu", parentOf: (id: string) => parents[id] };
    const events = nativeEventStubs(options);
    expect(events).toContainEqual({ eventType: "flow.event.sceneLayerActorSwitching", name: "Event On Scene Layer Actor Switching" });
    expect(events).toContainEqual({ eventType: "flow.event.sceneLayerActorSwitched", name: "Event On Scene Layer Actor Switched" });
    expect(events).toContainEqual({ eventType: "flow.event.sceneLayerActorSwitchedTo", name: "Event On Scene Layer Actor Switched to" });
    expect(isScriptCatalogNodeAllowed("flow.event.sceneLayerActorSwitching", options)).toBe(true);
    expect(isScriptCatalogNodeAllowed("flow.event.sceneLayerActorSwitching", { parentClass: "SceneLayerActor" })).toBe(false);
    expect(isScriptCatalogNodeAllowed("flow.event.sceneLayerActorSwitchedTo", { parentClass: "Actor" })).toBe(false);
  });

  it("lists no native events for FunctionLibrary and EditorFunctionLibrary", () => {
    expect(nativeEventStubs({ parentClass: "FunctionLibrary" })).toEqual([]);
    expect(
      nativeEventStubs({
        parentClass: "EditorFunctionLibrary",
        parentOf: (id) =>
          id === "EditorFunctionLibrary" ? "FunctionLibrary" : "Object",
      }),
    ).toEqual([]);
  });

  it("uses BT ancestry for a project subclass of BTTask", () => {
    const stubs = nativeEventStubs({
      parentClass: "BTTask_Patrol",
      parentOf: (id) => (id === "BTTask_Patrol" ? "BTTask" : id === "BTTask" ? "Object" : null),
    });
    expect(stubs.map((stub) => stub.eventType)).toEqual([
      "bt.event.activate",
      "bt.event.tick",
      "bt.event.abort",
    ]);
  });
});

describe("ensureEventNodeOnGraph", () => {
  it("inserts a missing Begin Play node", () => {
    const graph: SerializedGraph = { nodes: [], edges: [] };
    const next = ensureEventNodeOnGraph(graph, "flow.event.beginPlay");
    expect(next.nodes).toHaveLength(1);
    expect(next.nodes[0]?.type).toBe("flow.event.beginPlay");
  });

  it("returns the existing node when Begin Play is already on the graph", () => {
    const graph: SerializedGraph = {
      nodes: [
        {
          id: "begin",
          type: "flow.event.beginPlay",
          position: { x: 0, y: 0 },
          data: {},
        },
      ],
      edges: [],
    };
    const next = ensureEventNodeOnGraph(graph, "flow.event.beginPlay");
    expect(next).toBe(graph);
    expect(next.nodes[0]?.id).toBe("begin");
  });

  it("allows two On Click nodes bound to different 2D Buttons", () => {
    let graph: SerializedGraph = { nodes: [], edges: [] };
    graph = ensureEventNodeOnGraph(graph, "flow.event.onClick", {
      componentId: "btn-1",
      eventQualifier: "2D Button",
    });
    graph = ensureEventNodeOnGraph(graph, "flow.event.onClick", {
      componentId: "btn-2",
      eventQualifier: "2D Button 2",
    });
    expect(graph.nodes).toHaveLength(2);
    expect(graph.nodes.map((node) => node.data.componentId)).toEqual([
      "btn-1",
      "btn-2",
    ]);
    expect(graph.nodes[0]?.data.title).toBe("Event On Click (2D Button)");
    expect(graph.nodes[1]?.data.title).toBe("Event On Click (2D Button 2)");
  });

  it("does not insert a second node for the same component event binding", () => {
    let graph: SerializedGraph = { nodes: [], edges: [] };
    graph = ensureEventNodeOnGraph(graph, "flow.event.onClick", {
      componentId: "btn-1",
      eventQualifier: "2D Button",
    });
    const firstId = graph.nodes[0]?.id;
    const next = ensureEventNodeOnGraph(graph, "flow.event.onClick", {
      componentId: "btn-1",
      eventQualifier: "2D Button",
    });
    expect(next.nodes).toHaveLength(1);
    expect(next.nodes[0]?.id).toBe(firstId);
  });

  it("stamps Inherited on parent custom event overrides", () => {
    const next = ensureEventNodeOnGraph(
      { nodes: [], edges: [] },
      "flow.event.custom",
      {
        name: "On Foo",
        parentClassId: "Pawn",
        eventQualifier: "Inherited",
      },
    );
    expect(next.nodes[0]?.data).toMatchObject({
      name: "On Foo",
      title: "Event On Foo (Inherited)",
      eventQualifier: "Inherited",
    });
  });

  it("allows leftover text-changed catalog nodes on Actor graphs", () => {
    expect(
      isScriptCatalogNodeAllowed("flow.event.textChanged", {
        parentClass: "Actor",
      }),
    ).toBe(true);
  });

  it("allows leftover audio-finished catalog nodes on Actor graphs", () => {
    expect(
      isScriptCatalogNodeAllowed("flow.event.audioFinished", {
        parentClass: "Actor",
      }),
    ).toBe(true);
  });
});
