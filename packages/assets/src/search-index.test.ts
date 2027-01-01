import { afterEach, describe, expect, it, vi } from "vitest";
import { MemoryStorageAdapter } from "@haptic/vfs";
import { encodeAssetDocument } from "./asset-document";
import { encodeHasset } from "./hasset";
import { extensionGeneratedContentRootId, projectContentRoot } from "./content-root";
import { AssetRegistry, type IndexedAsset } from "./registry";
import { ProjectSearchIndex } from "./search-index";

const readStoredAssetDocument = vi.hoisted(() => vi.fn());

vi.mock("./asset-document", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./asset-document")>();
  readStoredAssetDocument.mockImplementation((...args: unknown[]) =>
    (
      actual.readStoredAssetDocument as (
        ...inner: unknown[]
      ) => ReturnType<typeof actual.readStoredAssetDocument>
    )(...args),
  );
  return { ...actual, readStoredAssetDocument };
});

async function createStorage(): Promise<MemoryStorageAdapter> {
  const storage = new MemoryStorageAdapter("documents");
  await storage.openDocumentsProject("search.hproject");
  return storage;
}

async function writeDocument(
  storage: MemoryStorageAdapter,
  path: string,
  document: {
    guid: string;
    type: string;
    name: string;
    payload: Record<string, unknown>;
    parentClass?: string | null;
  },
): Promise<void> {
  const dir = path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";
  if (dir) await storage.mkdir(dir, true);
  const bytes = await encodeAssetDocument({
    type: document.type,
    name: document.name,
    guid: document.guid,
    version: 1,
    payload: document.payload,
  });
  await storage.writeBinary(path, bytes);
}

async function writeTexture(
  storage: MemoryStorageAdapter,
  path: string,
  options: { guid: string; name: string; payloadBytes: Uint8Array },
): Promise<void> {
  const dir = path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";
  if (dir) await storage.mkdir(dir, true);
  const bytes = await encodeHasset({
    header: {
      dependencyMetadataVersion: 1, requiredDependencies: [],
      guid: options.guid,
      type: "Texture",
      name: options.name,
      engineVersion: "0.0.0",
      version: 1,
      mode: "thin",
      dependencies: [],
      parentClass: null,
      payload: {},
    },
    chunks: [
      {
        id: "payload",
        kind: "payload",
        mime: "application/octet-stream",
        data: options.payloadBytes,
      },
    ],
  });
  await storage.writeBinary(path, bytes);
}

describe("ProjectSearchIndex", () => {
  it("returns no rows for an empty query", async () => {
    const storage = await createStorage();
    await writeDocument(storage, "assets/main.scene.hasset", {
      guid: "scene-1",
      type: "Scene",
      name: "Main",
      payload: {
        name: "Main",
        viewportMode: "3d",
        actors: [{ id: "actor-1", name: "Cube", classId: "Actor", components: [] }],
      },
    });
    const registry = new AssetRegistry(storage);
    await registry.mountRoot(projectContentRoot());
    const index = new ProjectSearchIndex(storage);
    await index.rebuild(registry);

    expect(index.query("")).toEqual([]);
    expect(index.query("   ")).toEqual([]);
  });

  it("indexes asset headers and scene actors without loading texture payloads", async () => {
    const storage = await createStorage();
    await writeTexture(storage, "assets/hero.hasset", {
      guid: "tex-1",
      name: "HeroTex",
      payloadBytes: new Uint8Array(512).fill(9),
    });
    await writeDocument(storage, "assets/main.scene.hasset", {
      guid: "scene-1",
      type: "Scene",
      name: "Main",
      payload: {
        name: "Main",
        viewportMode: "3d",
        actors: [
          {
            id: "actor-1",
            name: "Cube",
            classId: "Actor",
            components: [
              {
                id: "component-1",
                classId: "MeshComponent",
                properties: { meshKind: "box" },
              },
            ],
          },
        ],
      },
    });

    const registry = new AssetRegistry(storage);
    await registry.mountRoot(projectContentRoot());
    expect(registry.accountedPayloadBytes).toBe(0);

    const index = new ProjectSearchIndex(storage);
    await index.rebuild(registry);

    expect(registry.accountedPayloadBytes).toBe(0);

    const texHits = index.query("herotex");
    expect(texHits.some((hit) => hit.kind === "asset" && hit.label === "HeroTex")).toBe(
      true,
    );

    const actorHits = index.query("cube");
    expect(actorHits.some((hit) => hit.kind === "actor" && hit.label === "Cube")).toBe(
      true,
    );
    const actor = actorHits.find((hit) => hit.kind === "actor");
    expect(actor?.target).toEqual({
      kind: "scene-actor",
      scenePath: "assets/main.scene.hasset",
      sceneType: "Scene",
      actorId: "actor-1",
    });

    const componentHits = index.query("meshcomponent");
    expect(
      componentHits.some(
        (hit) => hit.kind === "component" && hit.target.kind === "scene-component",
      ),
    ).toBe(true);
  });

  it("describes each asset by the name of its type, and finds it by that name", async () => {
    const labels = [
      ["SceneLayer", "Scene Layer"],
      ["SpriteAnimation", "Sprite Animation"],
      ["AnimationGraph3D", "3D Animation Graph"],
      ["AnimationGraph2D", "2D Animation Graph"],
      ["BlendSpace", "Blend Space"],
      ["SpriteBlendSpace", "Sprite Blend Space"],
      ["BehaviourTree", "Behaviour Tree"],
      ["SaveGame", "Save Game"],
      ["MaterialFunction", "Material Function"],
      ["MaterialInstance", "Material Instance"],
      ["DataDefinition", "Data Definition"],
      ["DataTree", "Data Tree"],
      ["GlobalParameterCollection", "Global Parameter Collection"],
      ["FloatCurve", "Float Curve"],
      ["VectorCurve", "Vector Curve"],
      ["ColorCurve", "Color Curve"],
      ["TimelineClip2D", "2D Timeline Clip"],
      ["TimelineClip3D", "3D Timeline Clip"],
      ["ScriptInterface", "Script Interface"],
      ["GlobalEvent", "Global Event"],
      ["PluginSettings", "Plugin Settings"],
      ["InputAction", "Input Action"],
      ["InputAxis", "Input Axis"],
      ["AudioMixer", "Audio Mixer"],
      ["AudioChannel", "Audio Channel"],
      ["SoundAttenuation", "Sound Attenuation"],
      ["CameraShake", "Camera Shake"],
      ["ParticleEmitter", "Basic Particle Emitter"],
      ["ParticleGraph", "Particle Graph"],
      ["ParticleSystem", "Particle System"],
      ["SkyboxCreator", "Skybox Creator"],
      ["RenderTarget", "Render Target"],
      ["RenderTargetTexture", "Render Target Texture"],
      ["extension.weather.preset", "Weather Preset"],
    ] as const;
    const storage = await createStorage();
    for (const [index, [type]] of labels.entries()) {
      await writeDocument(storage, `assets/item${index}.hasset`, { guid: `guid-${index}`, type, name: `Item${index}`, payload: {} });
    }
    const registry = new AssetRegistry(storage);
    await registry.mountRoot(projectContentRoot());
    const index = new ProjectSearchIndex(storage, {
      extensionAssetTypeTitle: (type) => (type === "extension.weather.preset" ? "Weather Preset" : undefined),
    });
    await index.rebuild(registry);

    for (const [position, [type, label]] of labels.entries()) {
      const hit = index.query(`Item${position}`).find((entry) => entry.label === `Item${position}`);
      expect(hit?.description, type).toBe(`${label}, assets/item${position}.hasset`);
    }
    expect(index.query("material instance").map((entry) => entry.label)).toContain("Item9");
  });

  it("indexes graph nodes, variable names, and skips ExecuteScript bodies", async () => {
    const storage = await createStorage();
    await writeDocument(storage, "assets/main.class.hasset", {
      guid: "graph-1",
      type: "Class",
      name: "MainGraph",
      payload: {
        nodes: [
          {
            id: "log-1",
            type: "debug.log",
            data: { "default:message": "Hello from Haptic" },
          },
          {
            id: "var-1",
            type: "variables.get",
            data: { variableName: "health" },
          },
          {
            id: "var-2",
            type: "variables.getValidated",
            data: { variableName: "targetActor" },
          },
          {
            id: "js-1",
            type: "debug.executeScript",
            data: { body: "uniqueBodyTokenShouldNotMatch" },
          },
          { id: "knot-1", type: "flow.reroute", data: { __reroute: true, title: "Reroute" } },
        ],
        edges: [],
      },
    });

    const registry = new AssetRegistry(storage);
    await registry.mountRoot(projectContentRoot());
    const index = new ProjectSearchIndex(storage, {
      nodeTitle: (typeId, data) => (typeId.startsWith("variables.") ? `Get ${String(data.variableName)}` : typeId === "flow.reroute" ? "Reroute" : "Log"),
      nodeTypeTitle: (typeId) => (typeId === "variables.get" ? "Get Variable" : ""),
    });
    await index.rebuild(registry);
    // A Reroute knot is wiring, not something to find.
    expect(index.query("reroute").filter((hit) => hit.kind === "graph-node")).toEqual([]);

    const hello = index.query("hello from");
    expect(hello.some((hit) => hit.kind === "graph-node" && hit.target.kind === "graph-node")).toBe(
      true,
    );
    expect(
      hello.find((hit) => hit.kind === "graph-node")?.target,
    ).toMatchObject({
      kind: "graph-node",
      graphPath: "assets/main.class.hasset",
      nodeId: "log-1",
    });

    // Named as in the graph, with the graph they are in.
    expect(index.query("health").map((hit) => [hit.kind, hit.label, hit.description])).toEqual([
      ["graph-node", "Get health", "Event Graph, assets/main.class.hasset"],
    ]);
    // Still found by its type.
    expect(index.query("get variable").map((hit) => hit.label)).toEqual(["Get health"]);
    expect(index.query("targetActor").map((hit) => hit.target)).toEqual([
      { kind: "graph-node", graphPath: "assets/main.class.hasset", host: "Class", nodeId: "var-2" },
    ]);

    // Words in another order are found in the name alone: "assets" is only in its description.
    expect(index.query("health get").map((hit) => hit.label)).toEqual(["Get health"]);
    expect(index.query("health assets")).toEqual([]);

    expect(index.query("uniqueBodyTokenShouldNotMatch")).toEqual([]);
  });

  it("tells two Classes of one name in different folders apart", async () => {
    const storage = await createStorage();
    for (const folder of ["assets", "assets/enemies"]) await writeDocument(storage, `${folder}/Hero.class.hasset`, { guid: `hero-in-${folder}`, type: "Class", name: "Hero", payload: { nodes: [], edges: [] } });
    const registry = new AssetRegistry(storage);
    await registry.mountRoot(projectContentRoot());
    const index = new ProjectSearchIndex(storage);
    await index.rebuild(registry);
    const classes = index.query("hero").filter((entry) => entry.kind === "class");
    // The search window goes from row to row by their ids.
    expect([classes.length, new Set(classes.map((entry) => entry.id)).size]).toEqual([2, 2]);
  });

  it("indexes logic graph nodes stored on Class assets", async () => {
    const storage = await createStorage();
    await writeDocument(storage, "assets/hero.class.hasset", {
      guid: "class-1",
      type: "Class",
      name: "Hero",
      payload: {
        nodes: [
          {
            id: "log-1",
            type: "debug.log",
            data: { "default:message": "Class owned hello" },
          },
        ],
        edges: [],
      },
    });
    const registry = new AssetRegistry(storage);
    await registry.mountRoot(projectContentRoot());
    const index = new ProjectSearchIndex(storage, {
      nodeTitle: () => "Log",
    });
    await index.rebuild(registry);
    expect(
      index.query("class owned hello").some(
        (hit) =>
          hit.kind === "graph-node" &&
          hit.target.kind === "graph-node" &&
          hit.target.graphPath === "assets/hero.class.hasset",
      ),
    ).toBe(true);
  });

  it("indexes the nodes of a Class's function graphs, not only its Event Graph", async () => {
    const storage = await createStorage();
    await writeDocument(storage, "assets/hero.class.hasset", {
      guid: "class-1",
      type: "Class",
      name: "Hero",
      payload: {
        nodes: [{ id: "begin", type: "flow.event.beginPlay", data: {} }],
        edges: [],
        functionGraphs: {
          "fn-heal": { nodes: [{ id: "heal-log", type: "debug.log", data: { "default:message": "healing now" } }], edges: [] },
        },
      },
    });
    const registry = new AssetRegistry(storage);
    await registry.mountRoot(projectContentRoot());
    const index = new ProjectSearchIndex(storage, { nodeTitle: () => "Log" });
    await index.rebuild(registry);
    expect(index.query("healing now").map((hit) => hit.target)).toEqual([
      { kind: "graph-node", graphPath: "assets/hero.class.hasset", host: "Class", nodeId: "heal-log" },
    ]);
  });

  it("finds a script's functions, variables and Event Dispatchers, and names each Call with the graph it is in", async () => {
    const storage = await createStorage();
    const call = (id: string) => ({ id, type: "functions.call", data: { functionName: "SetGlow", classId: "PlanetBody" } });
    await writeDocument(storage, "assets/PlanetBody.class.hasset", {
      guid: "class-1",
      type: "Class",
      name: "PlanetBody",
      payload: {
        nodes: [call("call-1"), { id: "fade", type: "flow.event.custom", data: { name: "FadeFlash" } }],
        edges: [],
        members: [
          { id: "fn-glow", kind: "function", name: "SetGlow", pins: [] },
          { id: "fn-orbit", kind: "function", name: "Orbit", pins: [] },
          { id: "var-radius", kind: "variable", name: "OrbitRadius", typeId: "float" },
          { id: "var-angle", kind: "variable", name: "LocalAngle", typeId: "float", functionId: "fn-orbit" },
          { id: "on-eclipse", kind: "dispatcher", name: "OnEclipse", pins: [] },
          { id: "fade", kind: "event", name: "Fade Flash" },
        ],
        functionGraphs: {
          "fn-glow": { nodes: [{ id: "glow-in", type: "flow.function.input", data: {} }], edges: [] },
          "fn-orbit": { nodes: [{ id: "orbit-in", type: "flow.function.input", data: {} }, call("call-2"), { id: "expression", type: "math.expression", data: { formula: "lives - 1" } }], edges: [] },
        },
      },
    });
    const registry = new AssetRegistry(storage);
    await registry.mountRoot(projectContentRoot());
    const index = new ProjectSearchIndex(storage, {
      nodeTitle: (typeId, data) => (typeId === "functions.call" ? String(data.functionName) : typeId === "flow.event.custom" ? "Event Fade Flash" : "Input"),
    });
    await index.rebuild(registry);
    const path = "assets/PlanetBody.class.hasset";
    const rows = (needle: string) => index.query(needle).map(({ kind, label, description }) => [kind, label, description]);
    const target = (needle: string) => index.query(needle)[0]!.target;
    expect(rows("SetGlow")).toEqual([
      ["function", "SetGlow", `Function, ${path}`],
      ["graph-node", "SetGlow", `Event Graph, ${path}`],
      ["graph-node", "SetGlow", `Orbit, ${path}`],
    ]);
    // A Math Expression by its formula.
    expect(target("lives - 1")).toEqual({ kind: "graph-node", graphPath: path, host: "Class", nodeId: "expression" });
    expect(rows("OrbitRadius")).toEqual([["variable", "OrbitRadius", `Variable, ${path}`]]);
    expect(rows("LocalAngle")).toEqual([["variable", "LocalAngle", `Variable of Orbit, ${path}`]]);
    expect(rows("OnEclipse")).toEqual([["variable", "OnEclipse", `Event Dispatcher, ${path}`]]);
    // A custom event is its node, listed once.
    expect(rows("Fade Flash")).toEqual([["graph-node", "Event Fade Flash", `Event Graph, ${path}`]]);
    // A function opens at the start of its graph, and so does a variable of its own; other members are selected.
    const member = { kind: "script-member", graphPath: path, host: "Class" };
    expect(target("SetGlow")).toEqual({ ...member, memberId: "fn-glow", nodeId: "glow-in" });
    expect(target("LocalAngle")).toEqual({ ...member, memberId: "var-angle", nodeId: "orbit-in" });
    expect(target("OrbitRadius")).toEqual({ ...member, memberId: "var-radius" });
  });

  it("looks inside the scripts of Scenes and Scene Layers", async () => {
    const storage = await createStorage();
    const script = (word: string) => ({
      nodes: [{ id: `${word}-node`, type: "debug.log", data: { "default:message": `${word} message` } }],
      edges: [],
      members: [{ id: `${word}-speed`, kind: "variable", name: `${word} Speed`, typeId: "float" }, { id: `${word}-fn`, kind: "function", name: `${word} Word`, pins: [] }],
      functionGraphs: { [`${word}-fn`]: { nodes: [{ id: `${word}-in`, type: "flow.function.input", data: {} }], edges: [] } },
    });
    await writeDocument(storage, "assets/main.scene.hasset", { guid: "scene-1", type: "Scene", name: "Main", payload: { actors: [], script: script("Fall") } });
    await writeDocument(storage, "assets/board.layer.hasset", { guid: "layer-1", type: "SceneLayer", name: "Board", payload: { actors: [], script: script("Forge") } });
    const registry = new AssetRegistry(storage);
    await registry.mountRoot(projectContentRoot());
    const index = new ProjectSearchIndex(storage);
    await index.rebuild(registry);
    const targets = (needle: string) => index.query(needle).map((hit) => hit.target);
    const scene = { graphPath: "assets/main.scene.hasset", host: "Scene" };
    const layer = { graphPath: "assets/board.layer.hasset", host: "SceneLayer" };
    expect(targets("fall speed")).toEqual([{ kind: "script-member", ...scene, memberId: "Fall-speed" }]);
    expect(targets("fall message")).toEqual([{ kind: "graph-node", ...scene, nodeId: "Fall-node" }]);
    expect(targets("forge word")).toEqual([{ kind: "script-member", ...layer, memberId: "Forge-fn", nodeId: "Forge-in" }]);
    expect(targets("forge message")).toEqual([{ kind: "graph-node", ...layer, nodeId: "Forge-node" }]);
  });

  it("finds a Script Interface's functions, as its open tab has them", async () => {
    const storage = await createStorage();
    await writeDocument(storage, "assets/Heatable.interface.hasset", {
      guid: "interface-1", type: "ScriptInterface", name: "Heatable", payload: { methods: [{ id: "m-1", name: "Set Heat", pins: [] }] },
    });
    const registry = new AssetRegistry(storage);
    await registry.mountRoot(projectContentRoot());
    const index = new ProjectSearchIndex(storage);
    await index.rebuild(registry);
    expect(index.query("set heat").map(({ kind, label, description, target }) => ({ kind, label, description, target }))).toEqual([{
      kind: "function", label: "Set Heat", description: "Heatable, assets/Heatable.interface.hasset",
      target: { kind: "asset", path: "assets/Heatable.interface.hasset", guid: "interface-1", assetType: "ScriptInterface" },
    }]);
    await index.rebuild(registry, { openDocuments: [{ path: "assets/Heatable.interface.hasset", payload: { methods: [{ id: "m-1", name: "Cool Down", pins: [] }] } }] });
    expect(index.query("set heat")).toEqual([]);
    expect(index.query("cool down")).toHaveLength(1);
  });

  it("names a component as the Inspector does, and finds it by its own name, its type and its class id", async () => {
    const storage = await createStorage();
    await writeDocument(storage, "assets/garden.scene.hasset", {
      guid: "scene-1",
      type: "Scene",
      name: "Garden",
      payload: {
        actors: [{
          id: "flower", name: "Flower", classId: "Actor", components: [
            { id: "petal", classId: "MeshComponent", name: "Petal1", properties: {} },
            { id: "label", classId: "2DTextComponent", properties: {} },
          ],
        }],
      },
    });
    const registry = new AssetRegistry(storage);
    await registry.mountRoot(projectContentRoot());
    const names: Record<string, string> = { MeshComponent: "Mesh", "2DTextComponent": "2D Text" };
    const index = new ProjectSearchIndex(storage, { componentLabel: (classId) => names[classId] ?? classId, catalogClassIds: ["2DTextComponent"] });
    await index.rebuild(registry);
    const rows = (needle: string) => index.query(needle).map(({ kind, label, description }) => [kind, label, description]);
    const petal = ["component", "Petal1", "Mesh on Flower, assets/garden.scene.hasset"];
    expect(rows("petal1")).toEqual([petal]);
    expect(rows("meshcomponent")).toEqual([petal]);
    expect(rows("2d text")).toEqual([
      ["component", "2D Text", "Flower, assets/garden.scene.hasset"],
      // The engine class, by the name of its component.
      ["class", "2DTextComponent", "Engine class"],
    ]);
  });

  it("names an engine class as the class pickers do, in its own row and in the rows of its actors and children, and still finds it by its id", async () => {
    const storage = await createStorage();
    await storage.mkdir("assets", true);
    await storage.writeBinary("assets/Card.class.hasset", await encodeAssetDocument(
      { guid: "card", type: "Class", name: "Card", version: 1, payload: { nodes: [], edges: [] } }, { parentClass: "SceneLayerActor" }));
    await writeDocument(storage, "assets/garden.scene.hasset", {
      guid: "garden", type: "Scene", name: "garden",
      payload: { actors: [{ id: "lamp", name: "Lamp", classId: "LightActor", components: [] }, { id: "deck", name: "Deck", classId: "Card", components: [] }] },
    });
    const registry = new AssetRegistry(storage);
    await registry.mountRoot(projectContentRoot());
    const names: Record<string, string> = { SceneLayerActor: "Scene Layer Actor", LightActor: "Light Actor", SaveGameComponent: "Save Game Component" };
    const index = new ProjectSearchIndex(storage, { classLabel: (classId) => names[classId] ?? classId, catalogClassIds: ["SaveGameComponent", "LightActor"] });
    await index.rebuild(registry);
    const rows = (needle: string) => index.query(needle).map(({ kind, label, description }) => [kind, label, description]);
    const saveGame = ["class", "Save Game Component", "Engine class"];
    expect(rows("save game component")).toEqual([saveGame]);
    expect(rows("SaveGameComponent")).toEqual([saveGame]);
    expect(rows("Lamp")).toEqual([["actor", "Lamp", "Light Actor, assets/garden.scene.hasset"]]);
    expect(rows("Deck")).toEqual([["actor", "Deck", "Card, assets/garden.scene.hasset"]]);
    expect(rows("Card").filter(([kind]) => kind === "class")).toEqual([["class", "Card", "extends Scene Layer Actor"]]);
    // Its id is as good as its name: an actor of the class only mentions it.
    expect(rows("LightActor").map(([kind, label]) => [kind, label])).toEqual([["class", "Light Actor"], ["actor", "Lamp"]]);
  });

  it("names a project Class in the rows of its actors and children, with its id in the tooltip, and finds it by its id", async () => {
    const storage = await createStorage();
    await storage.mkdir("assets", true);
    const write = async (stem: string, name: string, parentClass: string) => storage.writeBinary(`assets/${stem}.class.hasset`, await encodeAssetDocument(
      { guid: stem, type: "Class", name, version: 1, payload: { nodes: [], edges: [] } }, { parentClass }));
    await write("Level_c477a4", "日本 Level", "Actor");
    await write("Cave", "Cave", "Level_c477a4");
    await writeDocument(storage, "assets/garden.scene.hasset", {
      guid: "garden", type: "Scene", name: "garden",
      payload: { actors: [{ id: "first", name: "First", classId: "Level_c477a4", components: [] }, { id: "second", name: "Second", classId: "Cave", components: [] }] },
    });
    const registry = new AssetRegistry(storage);
    await registry.mountRoot(projectContentRoot());
    const index = new ProjectSearchIndex(storage);
    await index.rebuild(registry);
    const rows = (needle: string) => index.query(needle).filter(({ kind }) => kind !== "asset").map(({ kind, label, description, tooltip }) => [kind, label, description, tooltip]);
    expect(rows("First")).toEqual([["actor", "First", "日本 Level, assets/garden.scene.hasset", "日本 Level (Level_c477a4)"]]);
    expect(rows("Second")).toEqual([["actor", "Second", "Cave, assets/garden.scene.hasset", undefined]]);
    expect(rows("Cave")[0]).toEqual(["class", "Cave", "extends 日本 Level", undefined]);
    expect(rows("Level_c477a4")[0]).toEqual(["class", "日本 Level", "extends Actor", "日本 Level (Level_c477a4)"]);
  });

  it("keeps an engine class typed by its exact id among the results, however many rows mention it", async () => {
    const storage = await createStorage();
    await storage.mkdir("assets", true);
    await writeDocument(storage, "assets/garden.scene.hasset", {
      guid: "garden", type: "Scene", name: "garden",
      payload: { actors: Array.from({ length: 100 }, (_, index) => ({ id: `lamp-${index}`, name: `Lamp ${index}`, classId: "LightActor", components: [] })) },
    });
    const registry = new AssetRegistry(storage);
    await registry.mountRoot(projectContentRoot());
    const index = new ProjectSearchIndex(storage, { classLabel: (classId) => classId === "LightActor" ? "Light Actor" : classId, catalogClassIds: ["LightActor", "LightActorGroup"] });
    await index.rebuild(registry);
    const labels = (needle: string) => index.query(needle).map(({ label }) => label);
    expect(labels("LightActor")).toHaveLength(80);
    expect(labels("LightActor").slice(0, 2)).toEqual(["Light Actor", "LightActorGroup"]);
    expect(labels("lightac")).toEqual(expect.arrayContaining(["Light Actor"]));
  });

  it("finds a Class's own components, and the methods of a Code class by its source's name and a graph's", async () => {
    const storage = await createStorage();
    const hero = "assets/Hero.class.hasset", healer = "assets/Healer.code.hasset";
    await writeDocument(storage, hero, {
      guid: "hero", type: "Class", name: "Hero",
      payload: { nodes: [], edges: [], components: [
        { id: "blade", classId: "MeshComponent", name: "Blade", properties: {} },
        { id: "label", classId: "2DTextComponent", properties: { text: "Champion" } },
      ] },
    });
    await storage.writeBinary(healer, await encodeHasset({
      header: {
        dependencyMetadataVersion: 1, requiredDependencies: [], guid: "healer", type: "Code", name: "Healer", engineVersion: "0.0.0", version: 1,
        mode: "thin", dependencies: [], parentClass: "Actor", payload: { codeMethods: [{ name: "healPlayer", params: [] }] },
      },
      chunks: [],
    }));
    const registry = new AssetRegistry(storage);
    await registry.mountRoot(projectContentRoot());
    const names: Record<string, string> = { MeshComponent: "Mesh", "2DTextComponent": "2D Text" };
    const index = new ProjectSearchIndex(storage, { componentLabel: (classId) => names[classId] ?? classId });
    readStoredAssetDocument.mockClear();
    await index.rebuild(registry);
    const rows = (needle: string) => index.query(needle).map(({ kind, label, description }) => [kind, label, description]);
    expect(rows("blade")).toEqual([["component", "Blade", `Mesh, ${hero}`]]);
    expect(rows("champion")).toEqual([["component", "2D Text", hero]]);
    expect(index.query("blade")[0]!.target).toEqual({ kind: "class-component", graphPath: hero, componentId: "blade", componentClass: "MeshComponent" });
    expect(rows("healplayer")).toEqual([["function", "healPlayer", `Method, ${healer}`]]);
    expect(rows("Heal Player")).toEqual(rows("healplayer"));
    expect(index.query("healplayer")[0]!.target).toEqual({ kind: "code-method", path: healer, method: "healPlayer" });
    // A Code asset's header lists its methods: its document is not read.
    expect(readStoredAssetDocument.mock.calls.map((call) => call[1])).toEqual([hero]);

    // An open Code tab brings its unsaved methods.
    await index.rebuild(registry, { openDocuments: [{ path: healer, payload: { source: "", codeMethods: [{ name: "revivePlayer" }] } }] });
    expect(rows("Player")).toEqual([["function", "revivePlayer", `Method, ${healer}`]]);
  });

  it("indexes the actors and components of a Scene Layer", async () => {
    const storage = await createStorage();
    await writeDocument(storage, "assets/hud.layer.hasset", {
      guid: "layer-1",
      type: "SceneLayer",
      name: "HUD",
      payload: {
        actors: [{ id: "health-bar", name: "Health Bar", classId: "Actor", components: [{ id: "bar", classId: "2DProgressBarComponent", properties: {} }] }],
      },
    });
    const registry = new AssetRegistry(storage);
    await registry.mountRoot(projectContentRoot());
    const index = new ProjectSearchIndex(storage);
    await index.rebuild(registry);
    expect(index.query("health bar").find((hit) => hit.kind === "actor")?.target).toEqual({
      kind: "scene-actor",
      scenePath: "assets/hud.layer.hasset",
      sceneType: "SceneLayer",
      actorId: "health-bar",
    });
    expect(index.query("2dprogressbarcomponent").find((hit) => hit.kind === "component")?.target).toEqual({
      kind: "scene-component",
      scenePath: "assets/hud.layer.hasset",
      sceneType: "SceneLayer",
      actorId: "health-bar",
      componentId: "bar",
      componentClass: "2DProgressBarComponent",
    });
  });

  it("indexes catalog class ids and Class asset headers", async () => {
    const storage = await createStorage();
    await writeDocument(storage, "assets/my-hero.hasset", {
      guid: "class-1",
      type: "Class",
      name: "MyHero",
      payload: {},
    });
    const registry = new AssetRegistry(storage);
    await registry.mountRoot(projectContentRoot());
    const index = new ProjectSearchIndex(storage, {
      catalogClassIds: ["Actor", "MeshComponent"],
    });
    await index.rebuild(registry);

    expect(index.query("actor").some((hit) => hit.kind === "class")).toBe(true);
    expect(
      index.query("myhero").some(
        (hit) =>
          hit.kind === "class" &&
          hit.target.kind === "class" &&
          hit.target.path === "assets/my-hero.hasset",
      ),
    ).toBe(true);
  });

  it("caps result count and prefers label prefix matches", async () => {
    const storage = await createStorage();
    await storage.mkdir("assets", true);
    for (let i = 0; i < 12; i++) {
      await writeDocument(storage, `assets/n${i}.hasset`, {
        guid: `g-${i}`,
        type: "Enum",
        name: i === 0 ? "Needle" : `OtherNeedle${i}`,
        payload: {},
      });
    }
    const registry = new AssetRegistry(storage);
    await registry.mountRoot(projectContentRoot());
    const index = new ProjectSearchIndex(storage, { limit: 5 });
    await index.rebuild(registry);

    const hits = index.query("needle");
    expect(hits).toHaveLength(5);
    expect(hits[0]?.label).toBe("Needle");
  });

  it("indexes class documents from a plugin content root storage", async () => {
    const project = await createStorage();
    const engine = new MemoryStorageAdapter("opfs");
    await engine.openDocumentsProject("engine-plugins");
    await writeDocument(engine, "starter/assets/StarterActor.class.hasset", {
      guid: "hero-1",
      type: "Class",
      name: "StarterActor",
      parentClass: "Actor",
      payload: {
        nodes: [
          {
            id: "n1",
            type: "flow.event.beginPlay",
            position: { x: 0, y: 0 },
            data: {},
          },
        ],
        edges: [],
      },
    });
    const registry = new AssetRegistry(project);
    await registry.mountRoot(projectContentRoot());
    await registry.mountRoot({
      id: "plugin:engine-1",
      kind: "plugin",
      pathPrefix: "starter/assets",
      readOnly: true,
      storage: engine,
    });
    const index = new ProjectSearchIndex(project);
    await index.rebuild(registry);
    const hits = index.query("StarterActor");
    expect(hits.some((hit) => hit.label === "StarterActor")).toBe(true);
  });

  it("lists a Class an extension declares by name, without the graph and members it has no tab for", async () => {
    const storage = await createStorage(), extension = await createStorage();
    await writeDocument(extension, "assets/DialoguePlayer.class.hasset", {
      guid: "generated-1",
      type: "Class",
      name: "DialoguePlayer",
      payload: {
        nodes: [{ id: "start", type: "extension.start", data: { title: "Start Dialogue Node" } }],
        edges: [],
        members: [{ id: "fn", kind: "function", name: "StartDialogue" }],
      },
    });
    const registry = new AssetRegistry(storage);
    await registry.mountRoot(projectContentRoot());
    await registry.mountRoot({ id: extensionGeneratedContentRootId("guid-1"), kind: "plugin", pathPrefix: "assets", readOnly: true, storage: extension });
    const index = new ProjectSearchIndex(storage);
    await index.rebuild(registry);
    expect(index.query("dialogue").map((hit) => [hit.kind, hit.label])).toEqual([["asset", "DialoguePlayer"], ["class", "DialoguePlayer"]]);
  });

  it("reads a Scene's header and document chunk, never its bakes", async () => {
    const storage = await createStorage();
    await storage.mkdir("assets", true);
    const bake = new Uint8Array(256 * 1024);
    await storage.writeBinary("assets/baked.scene.hasset", await encodeAssetDocument(
      {
        type: "Scene", name: "Baked", guid: "baked", version: 1,
        payload: { actors: [{ id: "actor-1", name: "BakedHero", classId: "Actor", components: [] }] },
      },
      { extraChunks: [{ id: "audioReverb", kind: "audioReverb", mime: "application/octet-stream", data: bake }] },
    ));
    const registry = new AssetRegistry(storage);
    await registry.mountRoot(projectContentRoot());
    const whole = vi.spyOn(storage, "readBinary");
    const ranges = vi.spyOn(storage, "readBinaryRange");
    const index = new ProjectSearchIndex(storage);
    await index.rebuild(registry);
    expect(index.query("BakedHero").some((hit) => hit.kind === "actor")).toBe(true);
    expect(whole).not.toHaveBeenCalled();
    const requested = ranges.mock.calls.reduce((sum, call) => sum + (call[2] as number), 0);
    expect(requested).toBeLessThan(bake.byteLength);
    expect(registry.accountedPayloadBytes).toBe(0);
  });

  it("does not decode Scene or Class chunks until rebuild", async () => {
    const storage = await createStorage();
    await storage.mkdir("assets", true);
    for (let i = 0; i < 2; i++) {
      const kind = i % 2 === 0 ? "Scene" : "Class";
      await writeDocument(storage, `assets/doc-${i}.hasset`, {
        guid: `doc-${i}`,
        type: kind,
        name: `Doc${i}`,
        payload:
          kind === "Scene"
            ? {
                actors: [
                  {
                    id: `actor-${i}`,
                    name: `Hero${i}`,
                    classId: "Actor",
                    components: [],
                  },
                ],
              }
            : {
                nodes: [
                  {
                    id: `node-${i}`,
                    type: "debug.log",
                    data: { "default:message": `Node${i}` },
                  },
                ],
                edges: [],
              },
      });
    }
    const registry = new AssetRegistry(storage);
    await registry.mountRoot(projectContentRoot());
    expect(readStoredAssetDocument).not.toHaveBeenCalled();

    const index = new ProjectSearchIndex(storage);
    expect(index.size).toBe(0);
    expect(index.query("hero0")).toEqual([]);
    expect(index.query("node1")).toEqual([]);
    expect(readStoredAssetDocument).not.toHaveBeenCalled();

    await index.rebuild(registry);
    expect(readStoredAssetDocument.mock.calls.length).toBe(2);
    expect(
      index.query("hero0").some((hit) => hit.kind === "actor"),
    ).toBe(true);
    expect(
      index.query("node1").some((hit) => hit.kind === "graph-node"),
    ).toBe(true);
  });

  describe("reading documents ahead", () => {
    async function sixScenes() {
      const storage = await createStorage();
      await storage.mkdir("assets", true);
      for (let i = 0; i < 6; i++) {
        await writeDocument(storage, `assets/s${i}.scene.hasset`, {
          guid: `scene-${i}`,
          type: "Scene",
          name: `Level${i}`,
          payload: { actors: [{ id: `actor-${i}`, name: "Hero", classId: "Actor", components: [] }] },
        });
      }
      const registry = new AssetRegistry(storage);
      await registry.mountRoot(projectContentRoot());
      return { storage, registry };
    }
    const heroActors = (index: ProjectSearchIndex) =>
      index.query("hero").flatMap((hit) => (hit.target.kind === "scene-actor" ? [hit.target.actorId] : []));

    it("indexes in registry order when reads overlap and finish in reverse, never more than four at once", async () => {
      const { storage, registry } = await sixScenes();
      const real = readStoredAssetDocument.getMockImplementation()!;
      const held: Array<() => Promise<unknown>> = [];
      let inFlight = 0;
      let maxInFlight = 0;
      readStoredAssetDocument.mockImplementation((...args: unknown[]) => {
        maxInFlight = Math.max(maxInFlight, ++inFlight);
        return new Promise((resolve, reject) => {
          held.push(() => real(...args).then(resolve, reject).finally(() => { inFlight -= 1; }));
        });
      });
      try {
        const index = new ProjectSearchIndex(storage);
        let settled = false;
        const pending = index.rebuild(registry).finally(() => { settled = true; });
        await vi.waitFor(() => expect(held.length).toBeGreaterThan(1));
        while (!settled) {
          for (const release of held.splice(0).reverse()) await release();
          await new Promise((resolve) => setTimeout(resolve, 0));
        }
        await pending;
        expect(maxInFlight).toBeGreaterThan(1);
        expect(maxInFlight).toBeLessThanOrEqual(4);
        const sceneOrder = registry.list().map((asset) => asset.header.guid.replace("scene-", "actor-"));
        expect(heroActors(index)).toEqual(sceneOrder);
      } finally {
        readStoredAssetDocument.mockImplementation(real);
      }
    });

    it("keeps a document whose read fails header-only and indexes the rest", async () => {
      const { storage, registry } = await sixScenes();
      const real = readStoredAssetDocument.getMockImplementation()!;
      readStoredAssetDocument.mockImplementation(async (...args: unknown[]) => {
        if ((args[1] as string).endsWith("s2.scene.hasset")) throw new Error("corrupt chunk");
        return real(...args);
      });
      try {
        const index = new ProjectSearchIndex(storage);
        await index.rebuild(registry);
        expect(heroActors(index).sort()).toEqual(["actor-0", "actor-1", "actor-3", "actor-4", "actor-5"]);
        expect(index.query("Level2").some((hit) => hit.kind === "asset")).toBe(true);
      } finally {
        readStoredAssetDocument.mockImplementation(real);
      }
    });
  });

  it("overlays open-document JSON so unsaved names win, then a second rebuild sees the new snapshot", async () => {
    const storage = await createStorage();
    await writeDocument(storage, "assets/main.scene.hasset", {
      guid: "scene-1",
      type: "Scene",
      name: "Main",
      payload: {
        actors: [{ id: "actor-1", name: "Cube", classId: "Actor", components: [] }],
      },
    });
    const registry = new AssetRegistry(storage);
    await registry.mountRoot(projectContentRoot());
    const index = new ProjectSearchIndex(storage);

    await index.rebuild(registry, {
      openDocuments: [
        {
          path: "assets/main.scene.hasset",
          payload: {
            actors: [
              {
                id: "actor-1",
                name: "UnsavedHero",
                classId: "Actor",
                components: [],
              },
            ],
          },
        },
      ],
    });
    expect(index.query("cube")).toEqual([]);
    expect(
      index.query("unsavedhero").some((hit) => hit.kind === "actor"),
    ).toBe(true);

    await index.rebuild(registry, {
      openDocuments: [
        {
          path: "assets/main.scene.hasset",
          payload: {
            actors: [
              {
                id: "actor-1",
                name: "SecondName",
                classId: "Actor",
                components: [],
              },
            ],
          },
        },
      ],
    });
    expect(index.query("unsavedhero")).toEqual([]);
    expect(
      index.query("secondname").some((hit) => hit.kind === "actor"),
    ).toBe(true);
  });

  it("keeps the previous snapshot when an in-flight rebuild is aborted", async () => {
    const storage = await createStorage();
    await writeDocument(storage, "assets/main.scene.hasset", {
      guid: "scene-1",
      type: "Scene",
      name: "Main",
      payload: {
        actors: [{ id: "actor-1", name: "Cube", classId: "Actor", components: [] }],
      },
    });
    const registry = new AssetRegistry(storage);
    await registry.mountRoot(projectContentRoot());
    const index = new ProjectSearchIndex(storage);
    await index.rebuild(registry);
    expect(index.query("cube").some((hit) => hit.kind === "actor")).toBe(true);

    await writeDocument(storage, "assets/main.scene.hasset", {
      guid: "scene-1",
      type: "Scene",
      name: "Main",
      payload: {
        actors: [
          { id: "actor-1", name: "SphereHero", classId: "Actor", components: [] },
        ],
      },
    });
    await registry.reindexPath("assets/main.scene.hasset");

    const controller = new AbortController();
    const pending = index.rebuild(registry, { signal: controller.signal });
    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    expect(index.query("cube").some((hit) => hit.kind === "actor")).toBe(true);
    expect(index.query("spherehero")).toEqual([]);

    await index.rebuild(registry);
    expect(index.query("cube")).toEqual([]);
    expect(
      index.query("spherehero").some((hit) => hit.kind === "actor"),
    ).toBe(true);
  });

  it.each([false, true])("keeps the newer search snapshot when an older read finishes (aborted: %s)", async (abortOlder) => {
    const storage = await createStorage();
    const path = "assets/main.scene.hasset";
    await writeDocument(storage, path, {
      guid: "scene-1", type: "Scene", name: "Main",
      payload: { actors: [{ id: "actor-1", name: "OldHero", components: [] }] },
    });
    const registry = new AssetRegistry(storage);
    await registry.mountRoot(projectContentRoot());
    const index = new ProjectSearchIndex(storage);
    await index.rebuild(registry);
    let startRead!: () => void;
    let finishRead!: () => void;
    const started = new Promise<void>((resolve) => { startRead = resolve; });
    const held = new Promise<void>((resolve) => { finishRead = resolve; });
    const read = storage.readBinaryRange.bind(storage);
    vi.spyOn(storage, "readBinaryRange").mockImplementationOnce(async (...args) => {
      startRead();
      await held;
      return read(...args);
    });
    const controller = new AbortController();
    const older = index.rebuild(registry, { signal: controller.signal });
    const rejected = expect(older).rejects.toMatchObject({ name: "AbortError" });
    await started;
    // The last published snapshot remains usable during the read.
    expect(index.query("OldHero").some((hit) => hit.kind === "actor")).toBe(true);
    if (abortOlder) controller.abort();
    await index.rebuild(registry, {
      openDocuments: [{ path, payload: { actors: [{ id: "actor-1", name: "NewHero", components: [] }] } }],
    });
    finishRead();
    await rejected;
    expect(index.query("OldHero")).toEqual([]);
    expect(index.query("NewHero").filter((hit) => hit.kind === "actor")).toHaveLength(1);
  });

  it("does not republish a pending rebuild after the project index is cleared", async () => {
    const storage = await createStorage();
    const registry = new AssetRegistry(storage);
    registry.indexPlaceholder("old-project-asset");
    const index = new ProjectSearchIndex(storage);
    const pending = index.rebuild(registry);
    const rejected = expect(pending).rejects.toMatchObject({ name: "AbortError" });
    index.clear();
    await rejected;
    expect(index.query("old-project-asset")).toEqual([]);
    expect(index.size).toBe(0);
  });

  it("makes a large header-only index searchable without waiting one display frame per asset", async () => {
    const storage = await createStorage();
    const registry = new AssetRegistry(storage);
    for (let i = 0; i < 1000; i++) registry.indexPlaceholder(`asset-${i}`);
    const index = new ProjectSearchIndex(storage);
    vi.useFakeTimers();
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) =>
      setTimeout(() => callback(performance.now()), 16));
    try {
      let ready = false;
      const pending = index.rebuild(registry).then(() => { ready = true; });
      // A virtual 100 ms permits several cooperative tasks, but only six display frames.
      await vi.advanceTimersByTimeAsync(100);
      expect(ready).toBe(true);
      await pending;
      expect(index.size).toBe(1000);
      expect(index.query("asset-999").map((hit) => hit.sourceGuid)).toEqual(["asset-999"]);
    } finally {
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
  });
});

afterEach(() => {
  readStoredAssetDocument.mockClear();
});

describe("ProjectSearchIndex ranking", () => {
  const scene: IndexedAsset = {
    rootId: "project",
    path: "assets/level.scene.hasset",
    header: {
      dependencyMetadataVersion: 1, requiredDependencies: [],
      guid: "scene-1",
      type: "Scene",
      name: "Level",
      engineVersion: "0.0.0",
      version: 1,
      mode: "thin",
      dependencies: [],
      parentClass: null,
      payload: {},
      chunks: [],
    },
  };

  async function indexActors(
    actors: Array<{ id: string; name: string; classId?: string }>,
    limit?: number,
  ): Promise<ProjectSearchIndex> {
    const index = new ProjectSearchIndex(new MemoryStorageAdapter("documents"), {
      limit,
    });
    const registry = { list: () => [scene] } as unknown as AssetRegistry;
    await index.rebuild(registry, {
      openDocuments: [{
        path: scene.path,
        payload: {
          actors: actors.map((actor) => ({
            classId: "Actor",
            components: [],
            ...actor,
          })),
        },
      }],
    });
    return index;
  }

  const actorIds = (hits: ReturnType<ProjectSearchIndex["query"]>) =>
    hits.map((hit) => (hit.target.kind === "scene-actor" ? hit.target.actorId : hit.id));

  it("ranks exact, prefix, label, description, then keyword hits, by label with ties in index order", async () => {
    const index = await indexActors([
      { id: "a1", name: "Stone" },
      { id: "a2", name: "stone" },
      { id: "a3", name: "Gravestone" },
      { id: "a4", name: "Stonework" },
      { id: "a5", name: "Cobblestone" },
      { id: "a6", name: "Pebble", classId: "StoneGolem" },
      { id: "stone-rock", name: "Rock" },
      { id: "a8", name: "Stonework" },
    ]);

    expect(actorIds(index.query("STONE"))).toEqual([
      "a2",
      "a1",
      "a4",
      "a8",
      "a5",
      "a3",
      "a6",
      "stone-rock",
    ]);
    // A limit that ends inside a tier keeps its earliest equal label.
    expect(actorIds(index.query("stone", 3))).toEqual(["a2", "a1", "a4"]);
    expect(actorIds(index.query("stone", 5))).toEqual(["a2", "a1", "a4", "a8", "a5"]);
  });

  it("selects the same first hits as ranking every match when many entries match", async () => {
    const words = ["Core", "core", "Ore", "ore", "Ore Cart", "ore cart", "Store", "Score", "Chore", "Explorer", "Ore", "Adore"];
    let seed = 7;
    const next = () => {
      seed = (seed * 48271) % 2147483647;
      return seed;
    };
    const actors = Array.from({ length: 400 }, (_, index) => {
      const roll = next() % 10;
      if (roll === 0) return { id: `ore-${index}`, name: `Rock ${index % 7}` };
      if (roll === 1) return { id: `a${index}`, name: `Cart ${index % 5}`, classId: "OreCart" };
      return { id: `a${index}`, name: words[next() % words.length]! };
    });
    const index = await indexActors(actors);
    const every = index.query("ore", Number.POSITIVE_INFINITY);
    expect(every.length).toBeGreaterThan(300);

    expect(index.query("ore")).toEqual(every.slice(0, 80));
    for (const limit of [1, 2, 7, 33, 150, every.length - 1]) {
      expect(index.query("ore", limit)).toEqual(every.slice(0, limit));
    }
  });
});
