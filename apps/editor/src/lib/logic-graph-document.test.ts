import { describe, expect, it } from "vitest";
import { classHeaderMeta, createDefaultScene, type SerializedGraph } from "@haptic/core";
import { createDefaultAnimGraph } from "@haptic/anim-graph";
import { DocumentEditStack, SetAssetDocumentCommand } from "@haptic/edit";
import {
  classGraphFromHeaderPayload,
  collectClassGraphsForPalette,
  collectClassHeaderGraphs,
  collectFunctionLibrariesForPalette,
  collectGraphTypeAssets,
  typeAssetPickerEntries,
  typeSchemasFromGraphAssets,
  collectSceneDocumentsForPalette,
  collectSubsystemClassesForPalette,
  commitLogicGraph,
  replaceSerializedGraphInDocument,
  serializedGraphFromDocument,
  withOpenClassGraphs,
  withOpenScenesForPalette,
} from "./logic-graph-document";
import { classParentLookup } from "./content-browser-helpers";
import { classIdForGraphPath } from "../services/script-compiler";

const graph: SerializedGraph = {
  nodes: [{ id: "n1", type: "flow.event.beginPlay", position: { x: 0, y: 0 }, data: {} }],
  edges: [],
  members: [{ id: "fn-1", kind: "function", name: "Jump" }],
};

describe("serializedGraphFromDocument", () => {
  it("reads a Class document body as the logic graph", () => {
    expect(serializedGraphFromDocument("graph", graph)).toEqual(graph);
  });

  it("returns null for non-logic document kinds", () => {
    expect(serializedGraphFromDocument("scene", { actors: [] })).toBeNull();
  });

  it("reads Animation Object graphs and injects variable members", () => {
    const doc = createDefaultAnimGraph();
    doc.variables = [
      { id: "var-moving", name: "moving", typeId: "bool", defaultValue: false },
    ];
    const graph = serializedGraphFromDocument("anim-graph-3d", doc);
    expect(graph?.nodes.some((node) => node.type === "anim.event.initialize")).toBe(
      true,
    );
    expect(graph?.members).toEqual([
      {
        id: "var-moving",
        kind: "variable",
        name: "moving",
        typeId: "bool",
        defaultValue: false,
      },
    ]);
  });
});

describe("replaceSerializedGraphInDocument", () => {
  it("replaces a Class document body", () => {
    const next: SerializedGraph = { nodes: [], edges: [], members: [] };
    expect(replaceSerializedGraphInDocument("graph", graph, next)).toEqual(next);
  });
});

describe("collectSubsystemClassesForPalette", () => {
  it("lists every project and plugin subsystem class by compile id with its base", () => {
    const assets = [
      { path: "assets/Rain-Weather.class.hasset", header: { type: "Class", name: "Rain-Weather", parentClass: "Weather" } },
      { path: "assets/Weather.class.hasset", header: { type: "Class", name: "Weather", parentClass: "SceneSubsystem" } },
      { path: "assets/Save.class.hasset", header: { type: "Class", name: "Save", parentClass: "GameSubsystem" } },
      { path: "assets/Hero.class.hasset", header: { type: "Class", name: "Hero", parentClass: "Actor" } },
      { path: "assets/MyGame.class.hasset", header: { type: "Class", name: "MyGame", parentClass: "GameInstance" } },
      { path: "plugins/pack/assets/Quest.class.hasset", header: { type: "Class", name: "Quest", parentClass: "GameSubsystem" } },
    ];
    expect(
      collectSubsystemClassesForPalette({
        assets,
        openDocuments: [{ ref: { kind: "graph", path: "assets/Save.class.hasset" } }],
        parentOf: classParentLookup(assets),
        classIdForPath: classIdForGraphPath,
      }),
    ).toEqual([
      { classId: "Quest", base: "GameSubsystem" },
      { classId: "Rain_Weather", base: "SceneSubsystem" },
      { classId: "Save", base: "GameSubsystem" },
      { classId: "Weather", base: "SceneSubsystem" },
    ]);
  });
});

describe("collectFunctionLibrariesForPalette", () => {
  const parentOf = (id: string) => {
    if (id === "MathLib") return "FunctionLibrary";
    if (id === "FunctionLibrary") return "Object";
    if (id === "EditorMath") return "EditorFunctionLibrary";
    if (id === "EditorFunctionLibrary") return "FunctionLibrary";
    if (id === "Hero") return "Actor";
    return null;
  };

  it("reads header functions for closed libraries and live members for open ones", () => {
    const libraries = collectFunctionLibrariesForPalette({
      assets: [
        {
          path: "assets/MathLib.class.hasset",
          header: {
            type: "Class",
            name: "MathLib",
            parentClass: "FunctionLibrary",
            payload: {
              functions: [
                {
                  name: "Add",
                  pins: [
                    { name: "a", typeId: "float", direction: "in" },
                    {
                      name: "pawn",
                      typeId: "object",
                      direction: "in",
                      typeClassId: "Pawn",
                    },
                  ],
                },
              ],
            },
          },
        },
        {
          path: "assets/EditorMath.class.hasset",
          header: {
            type: "Class",
            name: "EditorMath",
            parentClass: "EditorFunctionLibrary",
            payload: { functions: [{ name: "Stale", pins: [] }] },
          },
        },
        {
          path: "assets/Hero.class.hasset",
          header: {
            type: "Class",
            name: "Hero",
            parentClass: "Actor",
            payload: {},
          },
        },
      ],
      openDocuments: [
        {
          ref: { kind: "graph", path: "assets/EditorMath.class.hasset" },
          content: {
            nodes: [],
            edges: [],
            members: [{ id: "fn-1", kind: "function", name: "Snap", pins: [] }],
          },
        },
      ],
      parentOf,
      classIdForPath: (path) =>
        path.includes("MathLib")
          ? "MathLib"
          : path.includes("EditorMath")
            ? "EditorMath"
            : "Hero",
    });
    expect(libraries).toEqual([
      {
        classId: "MathLib",
        parentClass: "FunctionLibrary",
        functions: [
          {
            name: "Add",
            pins: [
              { name: "a", typeId: "float", direction: "in" },
              {
                name: "pawn",
                typeId: "object",
                direction: "in",
                typeClassId: "Pawn",
              },
            ],
          },
        ],
      },
      {
        classId: "EditorMath",
        parentClass: "EditorFunctionLibrary",
        // Its Calls name it by member id, so the palette row carries it.
        functions: [{ id: "fn-1", name: "Snap", pins: [] }],
      },
    ]);
  });
});

describe("collectClassGraphsForPalette", () => {
  it("keeps a Class's own Root Scale through a closed Class header, and none when it inherits one", () => {
    const header = classHeaderMeta({ components: [], actorDefaults: { rootScale: [2, 0.5, 1] } });
    expect(classGraphFromHeaderPayload(JSON.parse(JSON.stringify(header))).actorDefaults).toEqual({ rootScale: [2, 0.5, 1] });
    // 1, 1, 1 is stored only to override a parent's, and must survive the header too.
    const reset = classHeaderMeta({ components: [], actorDefaults: { rootScale: [1, 1, 1] } });
    expect(classGraphFromHeaderPayload(JSON.parse(JSON.stringify(reset))).actorDefaults).toEqual({ rootScale: [1, 1, 1] });
    const inherits = classHeaderMeta({ components: [], actorDefaults: { rootScale: [0, 1, 1] } });
    expect(classGraphFromHeaderPayload(JSON.parse(JSON.stringify(inherits))).actorDefaults).toBeUndefined();
  });

  it("keeps member categories through a closed Class header", () => {
    const header = classHeaderMeta({
      members: [
        { id: "fn-1", kind: "function", name: "Alert", category: " Combat | AI " },
        { id: "var-1", kind: "variable", name: "Health", typeId: "float", category: "Stats" },
        { id: "var-2", kind: "variable", name: "Speed", typeId: "float" },
      ],
    });
    expect(
      classGraphFromHeaderPayload(header as unknown as Record<string, unknown>).members,
    ).toEqual([
      { id: "fn-1", kind: "function", name: "Alert", pins: [], category: "Combat|AI" },
      { id: "var-1", kind: "variable", name: "Health", typeId: "float", category: "Stats" },
      { id: "var-2", kind: "variable", name: "Speed", typeId: "float" },
    ]);
  });

  it("keeps a Pure function Pure through a closed Class header", () => {
    const header = classHeaderMeta({
      members: [
        { id: "fn-1", kind: "function", name: "Measure", pure: true },
        { id: "fn-2", kind: "function", name: "Move" },
      ],
    });
    expect(
      classGraphFromHeaderPayload(JSON.parse(JSON.stringify(header))).members,
    ).toEqual([
      { id: "fn-1", kind: "function", name: "Measure", pins: [], pure: true },
      { id: "fn-2", kind: "function", name: "Move", pins: [] },
    ]);
  });

  it("keeps a Pass-By-Reference input through a closed Class header, so its Calls still pass the variable", () => {
    const header = classHeaderMeta({
      members: [
        { id: "fn-1", kind: "function", name: "Reroll", pins: [
          { name: "Seed", typeId: "int", direction: "in", byReference: true },
          { name: "Roll", typeId: "int", direction: "out", byReference: true },
        ] },
      ],
    });
    expect(
      classGraphFromHeaderPayload(JSON.parse(JSON.stringify(header))).members,
    ).toEqual([
      { id: "fn-1", kind: "function", name: "Reroll", pins: [
        { name: "Seed", typeId: "int", direction: "in", byReference: true },
        // Only inputs pass by reference.
        { name: "Roll", typeId: "int", direction: "out" },
      ] },
    ]);
  });

  it("keeps variable and input units through a closed Class header, only on number and vector types", () => {
    const header = classHeaderMeta({
      members: [
        { id: "fn-1", kind: "function", name: "Turn", pins: [
          { name: "Angle", typeId: "float", direction: "in", unit: "deg" },
          { name: "Label", typeId: "string", direction: "in", unit: "px" },
        ] },
        { id: "var-1", kind: "variable", name: "Spin", typeId: "vec3", unit: "deg" },
        { id: "var-2", kind: "variable", name: "Title", typeId: "string", unit: "ms" },
      ],
    });
    expect(
      classGraphFromHeaderPayload(JSON.parse(JSON.stringify(header))).members,
    ).toEqual([
      { id: "fn-1", kind: "function", name: "Turn", pins: [
        { name: "Angle", typeId: "float", direction: "in", unit: "deg" },
        { name: "Label", typeId: "string", direction: "in" },
      ] },
      { id: "var-1", kind: "variable", name: "Spin", typeId: "vec3", unit: "deg" },
      { id: "var-2", kind: "variable", name: "Title", typeId: "string" },
    ]);
  });

  it("keeps array pins of functions and dispatchers through a closed Class header", () => {
    const members = [
      { id: "fn-1", kind: "function" as const, name: "Options", pure: true as const, pins: [
        { name: "Options", typeId: "string", direction: "out" as const, container: "array" as const },
      ] },
      { id: "disp-1", kind: "dispatcher" as const, name: "On Choice", pins: [
        { name: "Prompt", typeId: "string", direction: "in" as const },
        { name: "Options", typeId: "string", direction: "in" as const, container: "array" as const },
      ] },
    ];
    expect(classGraphFromHeaderPayload(JSON.parse(JSON.stringify(classHeaderMeta({ members })))).members).toEqual(members);
  });

  it("keeps required spawn inputs and external dispatchers through a closed Class header", () => {
    const members = [
      {
        id: "var-1", kind: "variable" as const, name: "Dialogue", typeId: "asset", typeClassId: "extension.guid.dialogue.graph",
        exposeOnSpawn: true as const, required: true as const,
      },
      { id: "disp-1", kind: "dispatcher" as const, name: "On Line", pins: [], external: true as const },
      { id: "disp-2", kind: "dispatcher" as const, name: "On Hit", pins: [] },
    ];
    const header = classHeaderMeta({ members });
    expect(classGraphFromHeaderPayload(JSON.parse(JSON.stringify(header))).members).toEqual(members);
    // Required belongs to Expose on Spawn: a variable without it keeps neither in the header.
    const hidden = classHeaderMeta({ members: [{ id: "var-1", kind: "variable", name: "Dialogue", typeId: "string", required: true }] });
    expect(classGraphFromHeaderPayload(JSON.parse(JSON.stringify(hidden))).members).toEqual([
      { id: "var-1", kind: "variable", name: "Dialogue", typeId: "string" },
    ]);
  });

  it("keeps component names, Class variable values and Material Instances through a closed Class header", () => {
    // Open-time sync copies each from the Class onto its instances, so a closed Class that lost them
    // would strip them from every placed instance.
    const components = [
      {
        id: "trigger",
        classId: "ColliderComponent",
        name: "Launch Trigger",
        properties: { isTrigger: true },
        variables: { "member-force": 12 },
        parentId: null,
        transform: { position: [0, 0.5, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
        materialInstance: {
          materialGuid: "material-1",
          parameters: { Tint: { kind: "color" as const, value: [1, 0.5, 0, 1] as [number, number, number, number] } },
        },
      },
    ] satisfies NonNullable<SerializedGraph["components"]>;
    const header = classHeaderMeta({ members: [], components });
    expect(
      classGraphFromHeaderPayload(header as unknown as Record<string, unknown>).components,
    ).toEqual(components);
  });

  it("keeps Array and Map variables through a closed Class header", () => {
    const members = [
      { id: "var-1", kind: "variable" as const, name: "Waypoints", typeId: "vec3", container: "array" as const },
      {
        id: "var-2", kind: "variable" as const, name: "Loot", typeId: "asset", typeClassId: "Audio",
        container: "map" as const, keyTypeId: "class", keyTypeClassId: "Actor", loading: "soft" as const,
      },
    ];
    const header = classHeaderMeta({ members });
    expect(
      classGraphFromHeaderPayload(header as unknown as Record<string, unknown>).members,
    ).toEqual(members);
  });

  it("rebuilds members from a closed Class header and prefers open documents", () => {
    expect(
      classGraphFromHeaderPayload({
        functions: [
          {
            id: "fn-1",
            name: "Alert",
            pins: [
              { name: "exec", typeId: "exec", direction: "in" },
              {
                name: "target",
                typeId: "object",
                direction: "in",
                typeClassId: "Hero",
              },
            ],
          },
        ],
        variables: [
          { id: "var-1", name: "Health", typeId: "float" },
          { id: "var-2", name: "Pawn", typeId: "object", typeClassId: "Actor" },
        ],
        events: [{ id: "evt-1", name: "On Hit", pins: [] }],
      }).members,
    ).toEqual([
      {
        id: "fn-1",
        kind: "function",
        name: "Alert",
        pins: [
          { name: "exec", typeId: "exec", direction: "in" },
          {
            name: "target",
            typeId: "object",
            direction: "in",
            typeClassId: "Hero",
          },
        ],
      },
      { id: "var-1", kind: "variable", name: "Health", typeId: "float" },
      {
        id: "var-2",
        kind: "variable",
        name: "Pawn",
        typeId: "object",
        typeClassId: "Actor",
      },
      { id: "evt-1", kind: "event", name: "On Hit", pins: [] },
    ]);

    const graphs = collectClassGraphsForPalette({
      assets: [
        {
          path: "assets/Guard.class.hasset",
          header: {
            type: "Class",
            name: "Guard",
            parentClass: "Actor",
            payload: {
              functions: [{ id: "fn-1", name: "Alert", pins: [] }],
              variables: [{ id: "var-1", name: "Health", typeId: "float" }],
              events: [{ id: "evt-1", name: "On Alert", pins: [] }],
            },
          },
        },
        {
          path: "assets/Hero.class.hasset",
          header: {
            type: "Class",
            name: "Hero",
            parentClass: "Actor",
            payload: {
              functions: [{ id: "stale", name: "Stale", pins: [] }],
            },
          },
        },
      ],
      openDocuments: [
        {
          ref: { kind: "graph", path: "assets/Hero.class.hasset" },
          content: {
            nodes: [],
            edges: [],
            members: [{ id: "fn-live", kind: "function", name: "Jump", pins: [] }],
          },
        },
      ],
      classIdForPath: (path) =>
        path.includes("Guard") ? "Guard" : "Hero",
    });
    expect(graphs.Guard?.members).toEqual([
      { id: "fn-1", kind: "function", name: "Alert", pins: [] },
      { id: "var-1", kind: "variable", name: "Health", typeId: "float" },
      { id: "evt-1", kind: "event", name: "On Alert", pins: [] },
    ]);
    expect(graphs.Hero?.members).toEqual([
      { id: "fn-live", kind: "function", name: "Jump", pins: [] },
    ]);
  });

  it("does not treat an open Animation Graph as a Class palette graph", () => {
    const graphs = collectClassGraphsForPalette({
      assets: [],
      openDocuments: [
        {
          ref: { kind: "anim-graph-3d", path: "assets/Loco.anim3d.hasset" },
          content: createDefaultAnimGraph(),
        },
      ],
      classIdForPath: () => "Loco_anim",
    });
    expect(graphs).toEqual({});
  });

  it("lays open Classes over a copy, so the shared header record keeps the saved graphs", () => {
    const headers = collectClassHeaderGraphs({
      assets: [{ path: "assets/Hero.class.hasset", header: { type: "Class", name: "Hero", payload: {} } }],
      classIdForPath: () => "Hero",
    });
    const live: SerializedGraph = { nodes: [], edges: [], members: [{ id: "fn-live", kind: "function", name: "Jump", pins: [] }] };
    const graphs = withOpenClassGraphs(
      headers,
      [{ ref: { kind: "graph", path: "assets/Hero.class.hasset" }, content: live }],
      () => "Hero",
      [],
    );
    expect(graphs.Hero).toBe(live);
    expect(headers.Hero).toEqual({ nodes: [], edges: [], members: [] });
  });
});

describe("collectSceneDocumentsForPalette", () => {
  it("reads a restored Scene tab that has not loaded (null content) from its header", () => {
    const scenes = collectSceneDocumentsForPalette({
      assets: [{ path: "assets/Hall.scene.hasset", header: { guid: "scene-1", type: "Scene", name: "Hall", payload: {
        name: "Main Hall", actors: [{ id: "door", name: "Door", classId: "Actor", components: [{ id: "box", classId: "BoxTriggerComponent", properties: {} }] }],
      } } }],
      openDocuments: [{ ref: { kind: "scene", path: "assets/Hall.scene.hasset" }, content: null }],
    });
    expect(scenes).toMatchObject([{ guid: "scene-1", name: "Hall", actors: [{ name: "Door", components: [{ id: "box", classId: "BoxTriggerComponent" }] }] }]);
  });

  it("names a closed Scene, and an open one, by its asset", () => {
    const hall = { path: "assets/Hall.scene.hasset", header: { guid: "scene-1", type: "Scene", name: "Hall" } };
    // A saved Scene's header holds no name of its own.
    expect(collectSceneDocumentsForPalette({ assets: [hall], openDocuments: [] })).toEqual([{ guid: "scene-1", name: "Hall", actors: [] }]);
    expect(collectSceneDocumentsForPalette({
      assets: [hall],
      openDocuments: [{ ref: { kind: "scene", path: hall.path }, content: createDefaultScene() }],
    })[0]!.name).toBe("Hall");
  });

  it("indexes Scene assets by guid and prefers open document actors", () => {
    const scenes = collectSceneDocumentsForPalette({
      assets: [
        {
          path: "assets/Hall.scene.hasset",
          header: {
            guid: "scene-1",
            type: "Scene",
            name: "Hall",
            payload: {
              name: "Main Hall",
              actors: [
                {
                  id: "hero",
                  name: "Hero",
                  classId: "Actor",
                  components: [
                    { id: "mesh-hero", classId: "MeshComponent", properties: {} },
                  ],
                },
              ],
            },
          },
        },
      ],
      openDocuments: [
        {
          ref: { kind: "scene", path: "assets/Hall.scene.hasset" },
          content: {
            name: "Main Hall Live",
            actors: [
              {
                id: "hero",
                name: "Hero",
                classId: "Actor",
                components: [
                  { id: "cam-1", classId: "CameraComponent", properties: {} },
                ],
              },
            ],
          },
        },
      ],
    });
    expect(scenes).toEqual([
      {
        guid: "scene-1",
        name: "Hall",
        actors: [
          {
            name: "Hero",
            components: [
              { id: "cam-1", classId: "CameraComponent", properties: {} },
            ],
          },
        ],
      },
    ]);
  });
});

describe("withOpenScenesForPalette", () => {
  it("keeps the projection of an actor list an edit left alone", () => {
    const scene = createDefaultScene();
    const open = (content: unknown) => [{ ref: { kind: "scene", path: "assets/Hall.scene.hasset" }, content }];
    const guidForPath = () => "scene-1";
    const [before] = withOpenScenesForPalette([], open(scene), guidForPath);
    // A Level Script or settings edit replaces the Scene but keeps its actors.
    const [after] = withOpenScenesForPalette([], open({ ...scene, name: "Renamed" }), guidForPath);
    expect(after!.name).toBe("Renamed");
    expect(after!.actors).toBe(before!.actors);
  });
});

describe("commitLogicGraph", () => {
  it("returns a Class graph commit", () => {
    const next: SerializedGraph = { nodes: [], edges: [], members: [] };
    expect(commitLogicGraph("graph", graph, next)).toEqual({
      kind: "graph",
      graph: next,
    });
  });

  it("drops custom event members whose canvas nodes were deleted", () => {
    const next: SerializedGraph = {
      nodes: [],
      edges: [],
      members: [
        { id: "evt-1", kind: "event", name: "On Hit" },
        { id: "fn-1", kind: "function", name: "Jump" },
      ],
    };
    expect(commitLogicGraph("graph", graph, next)).toEqual({
      kind: "graph",
      graph: {
        nodes: [],
        edges: [],
        members: [{ id: "fn-1", kind: "function", name: "Jump" }],
      },
    });
  });

  it("reads and writes a Scene's script without the Actor-only parts", () => {
    const scene = { ...createDefaultScene(), name: "Level" };
    expect(serializedGraphFromDocument("scene", scene)).toBeNull();
    const next: SerializedGraph = { nodes: [], edges: [], members: [], components: [], actorDefaults: { eventTick: "disabled" } };
    const commit = commitLogicGraph("scene", scene, next);
    expect(commit).toEqual({ kind: "scene", scene: { ...scene, script: { nodes: [], edges: [], members: [] } } });
    if (commit.kind !== "scene") return;
    expect(serializedGraphFromDocument("scene-layer", commit.scene)).toEqual({ nodes: [], edges: [], members: [] });
  });

  it("writes Animation Object graphs without dropping State Machines", () => {
    const doc = createDefaultAnimGraph();
    const next: SerializedGraph = {
      nodes: [
        {
          id: "event-initialize",
          type: "anim.event.initialize",
          position: { x: 40, y: 40 },
          data: { title: "Event Initialize Animation" },
        },
      ],
      edges: [],
      members: [{ id: "var-speed", kind: "variable", name: "speed", typeId: "float" }],
    };
    const commit = commitLogicGraph("anim-graph-3d", doc, next);
    expect(commit.kind).toBe("asset-payload");
    if (commit.kind !== "asset-payload") return;
    expect(commit.payload.stateMachine).toEqual(doc.stateMachine);
    expect(commit.payload.animationObject).toEqual({
      nodes: next.nodes,
      edges: next.edges,
    });
  });

  it("records an Animation Object pin default scrub as one undo step", () => {
    const stack = new DocumentEditStack<Record<string, unknown>>({ maxEntries: 50, maxBytes: 1_000_000 });
    const initial = createDefaultAnimGraph() as unknown as Record<string, unknown>;
    let current = initial;
    const scrub = (value: number) => {
      const graph = serializedGraphFromDocument("anim-graph-3d", current)!;
      const [first, ...rest] = graph.nodes;
      const commit = commitLogicGraph("anim-graph-3d", current, {
        ...graph,
        nodes: [{ ...first!, data: { ...first!.data, "default:rate": value } }, ...rest],
      });
      if (commit.kind !== "asset-payload") throw new Error("expected an Animation Object commit");
      current = stack.apply(current, new SetAssetDocumentCommand(current, commit.payload, commit.mergeKey)).doc;
    };
    scrub(0.5);
    scrub(0.75);
    scrub(1);
    expect(stack.undoDepth).toBe(1);
    expect(stack.undo(current)!.doc).toEqual(initial);
  });
});

describe("collectGraphTypeAssets", () => {
  it.each([null, undefined])("keeps saved Data Definition fields available when a restored tab has %s content", (content) => {
    const fields = [{ id: "damage", name: "Damage", typeId: "int", defaultValue: 12 }];
    const catalog = collectGraphTypeAssets({
      assets: [{ path: "assets/ItemStats.hasset", header: {
        type: "DataDefinition", guid: "stats", name: "ItemStats", payload: { kind: "dataDefinition", fields },
      } }],
      openDocuments: [{ ref: { kind: "data-definition", path: "assets/ItemStats.hasset" }, content }],
    });
    expect(catalog.dataDefinitions).toEqual([{ guid: "stats", name: "ItemStats", fields }]);
    expect(typeSchemasFromGraphAssets(catalog).dataDefinitions?.stats?.fields).toEqual(fields);
  });

  it("keeps Data Definitions independent and projects unsaved fields into graph value schemas", () => {
    const catalog = collectGraphTypeAssets({
      assets: [
        { path: "assets/Stats.hasset", header: { type: "DataDefinition", guid: "stats", name: "Stats", payload: {
          fields: [{ id: "health", name: "Health", typeId: "float", defaultValue: 10 }],
        } } },
        { path: "assets/Vector.hasset", header: { type: "Structure", guid: "vector", name: "Vector", payload: { fields: [] } } },
      ],
      openDocuments: [{ ref: { kind: "data-definition", path: "assets/Stats.hasset" }, content: {
        fields: [{ id: "health", name: "HitPoints", typeId: "float", defaultValue: 25 }],
      } }],
    });
    expect(catalog.dataDefinitions).toEqual([{ guid: "stats", name: "Stats", fields: [
      { id: "health", name: "HitPoints", typeId: "float", defaultValue: 25 },
    ] }]);
    expect(catalog.structures.some((entry) => entry.guid === "stats")).toBe(false);
    const schemas = typeSchemasFromGraphAssets(catalog);
    expect(schemas.dataDefinitions?.stats).toEqual({ name: "Stats", fields: catalog.dataDefinitions[0]!.fields });
    expect(schemas.structs.stats).toEqual(schemas.dataDefinitions?.stats);
    expect(schemas.dataDefinitions?.vector).toBeUndefined();
  });

  it("omits malformed definitions without breaking unrelated type catalogs", () => {
    const catalog = collectGraphTypeAssets({
      assets: [
        { path: "assets/Broken.hasset", header: { type: "DataDefinition", guid: "broken", name: "Broken", payload: { fields: [{ name: "Bad" }] } } },
        { path: "assets/Good.hasset", header: { type: "DataDefinition", guid: "good", name: "Good", payload: { fields: [] } } },
      ],
      openDocuments: [],
    });
    expect(catalog.dataDefinitions.map((entry) => entry.guid)).toEqual(["good"]);
    expect(catalog.structures.some((entry) => entry.guid === "engine:HitResult")).toBe(true);
  });

  it("lists the project's custom easing curves after the members of the curve enums, for Make, Switch and Select", () => {
    const catalog = collectGraphTypeAssets({
      assets: [
        { path: "assets/Snap.class.hasset", header: { type: "Class", guid: "snap", name: "Snap", parentClass: "CustomEasingCurve" } },
        { path: "assets/Hero.class.hasset", header: { type: "Class", guid: "hero", name: "Hero", parentClass: "Actor" } },
      ],
      openDocuments: [],
    });
    const members = (guid: string) => catalog.enums.find((entry) => entry.guid === guid)!.members;
    expect(members("engine:EasingCurve").slice(-2)).toEqual([{ name: "bounceInOut", value: 30 }, { name: "class:Snap", value: 31 }]);
    expect(members("engine:CurveInterpolation").at(-1)?.name).toBe("class:Snap");
    expect(members("engine:Text2DAppearTransition").at(-1)?.name).toBe("class:Snap");
    expect(members("engine:Text2DAppearMode").some((member) => member.name.startsWith("class:"))).toBe(false);
  });

  it("lists the project's Structures and Enums before the engine's, and so do type pickers", () => {
    const catalog = collectGraphTypeAssets({
      assets: [
        { path: "assets/Stats.hasset", header: { type: "Structure", guid: "stats", name: "Stats", payload: { fields: [] } } },
        { path: "assets/Mood.hasset", header: { type: "Enum", guid: "mood", name: "Mood", payload: { members: [] } } },
      ],
      openDocuments: [],
    });
    expect(catalog.structures.slice(0, 2).map((entry) => entry.guid)).toEqual(["stats", expect.stringMatching(/^engine:/)]);
    expect(catalog.enums.slice(0, 2).map((entry) => entry.guid)).toEqual(["mood", expect.stringMatching(/^engine:/)]);
    const names = (type: string) => typeAssetPickerEntries(catalog).filter((entry) => entry.type === type).map((entry) => entry.name);
    expect([names("Structure")[0], names("Enum")[0]]).toEqual(["Stats", "Mood"]);
  });

  it("merges Structure and Enum assets with open documents", () => {
    const catalog = collectGraphTypeAssets({
      assets: [
        {
          header: {
            type: "Structure",
            guid: "struct-stats",
            name: "Stats",
            payload: {
              guid: "struct-stats",
              name: "Stats",
              fields: [{ id: "Health", name: "Health", typeId: "int" }],
            },
          },
        },
        {
          header: {
            type: "Enum",
            guid: "enum-team",
            name: "Team",
            payload: {
              guid: "enum-team",
              members: [{ name: "None", value: 0 }],
            },
          },
        },
      ],
      openDocuments: [
        {
          ref: { kind: "enum" },
          content: {
            kind: "enum",
            guid: "enum-team",
            name: "Team",
            members: [
              { name: "Red", value: 1 },
              { name: "Blue", value: 2 },
            ],
          },
        },
      ],
    });
    expect(catalog.structures).toEqual(expect.arrayContaining([
      {
        guid: "engine:HitResult",
        name: "Hit Result",
        fields: [
          { id: "engine:HitResult.Hit", name: "Hit", typeId: "bool" },
          { id: "engine:HitResult.Location", name: "Location", typeId: "vec3" },
          { id: "engine:HitResult.Normal", name: "Normal", typeId: "vec3" },
          { id: "engine:HitResult.Actor", name: "Actor", typeId: "object", typeClassId: "Actor" },
          { id: "engine:HitResult.Distance", name: "Distance", typeId: "float" },
        ],
      },
      expect.objectContaining({ guid: "engine:InputType", name: "Input Type" }),
      expect.objectContaining({ guid: "engine:InputBinding", name: "Input Binding" }),
      expect.objectContaining({
        guid: "engine:ScalabilitySnapshot", name: "Scalability Snapshot",
        fields: expect.arrayContaining([
          { id: "engine:ScalabilitySnapshot.requested", name: "requested", typeId: "struct", typeClassId: "engine:RuntimeRenderingSettings" },
          { id: "engine:ScalabilitySnapshot.effective", name: "effective", typeId: "struct", typeClassId: "engine:RuntimeRenderingSettings" },
        ]),
      }),
      {
        guid: "struct-stats",
        name: "Stats",
        fields: [{ id: "Health", name: "Health", typeId: "int" }],
      },
    ]));
    expect(catalog.enums).toEqual(expect.arrayContaining([
      {
        guid: "engine:CollisionChannel",
        name: "Collision Channel",
        members: [
          { name: "All", value: 0 },
          { name: "Static", value: 1 },
          { name: "Dynamic", value: 2 },
          { name: "Character", value: 3 },
          { name: "Solid", value: 4 },
          { name: "Triggers", value: 5 },
        ],
      },
      expect.objectContaining({ guid: "engine:Key", name: "Key" }),
      expect.objectContaining({ guid: "engine:InputComponent", name: "Input Component" }),
      { guid: "engine:RenderMode", name: "Render Mode", members: [{ name: "pbr", value: 0 }, { name: "cel", value: 1 }] },
      {
        guid: "enum-team",
        name: "Team",
        members: [
          { name: "Red", value: 1 },
          { name: "Blue", value: 2 },
        ],
      },
    ]));
    expect(catalog.structures.filter((entry) => entry.guid === "struct-stats")).toHaveLength(1);
    expect(catalog.enums.filter((entry) => entry.guid === "enum-team")).toHaveLength(1);
  });
});
