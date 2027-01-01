import { describe, expect, it } from "vitest";
import { createActor, createRichText2DComponent } from "@haptic/core";
import { engineScriptApiFor } from "@haptic/object-model";
import { collectAssetDependencyMetadata, sceneComponentAssetGuids } from "./asset-dependencies";
import { encodeAssetDocument } from "./asset-document";
import { readHassetHeader } from "./hasset";

describe("typed asset dependencies", () => {
  it("requires every asset a Code source loads by a literal Asset Reference, and none it names otherwise", () => {
    const source = [
      "export default class Door extends Actor {",
      "  beginPlay() {",
      "    const rock = Engine.Assets.loadAsset<Texture>(\"assets/Rock.texture.hasset#rock\");",
      "    const hero = Engine.Assets.loadAsset('hero');",
      "    // Engine.Assets.loadAsset('commented')",
      "    const text = \"Engine.Assets.loadAsset('quoted')\";",
      "    Engine.Assets.loadAsset(this.chosen);",
      "    Engine.GlobalEvents.call(\"assets/Scored.globalevent.hasset#scored\", { points: 1 });",
      "  }",
      "}",
    ].join("\n");
    const metadata = collectAssetDependencyMetadata("Code", { source }, { parentClass: "Actor" });
    expect(metadata.requiredDependencies).toEqual(["hero", "rock"]);
    // A Global Event it calls is a Soft reference, as a graph's Global Event nodes make.
    expect(metadata.dependencies).toEqual(["hero", "rock", "scored"]);
  });

  it("keeps streamed scenes and disabled layers reachable without preparing them, while active components load normally", () => {
    const metadata = collectAssetDependencyMetadata("Scene", {
      settings: { environmentTextureGuid: "environment", sceneLayers: [
        { assetGuid: "hud", enabled: true }, { assetGuid: "pause", enabled: false },
      ] },
      actors: [{ classId: "Hero", components: [
        { classId: "MeshComponent", properties: { assetGuid: "model", materialGuid: "material" } },
        { classId: "SceneStreamingComponent", properties: { sceneGuid: "scene-b" } },
        { classId: "AudioComponent", properties: { audioAssetGuid: "sound" } },
        { classId: "ParticleComponent", properties: { particleSystemGuid: "spark" } },
        { classId: "2DTextComponent", properties: { fontAssetGuid: "font", text: "scene-c" } },
      ] }],
    }, { classes: [{ guid: "hero", classId: "Hero" }] });
    expect(metadata.dependencies).toEqual(["environment", "font", "hero", "hud", "material", "model", "pause", "scene-b", "sound", "spark"]);
    expect(metadata.requiredDependencies).toEqual(["environment", "font", "hero", "hud", "material", "model", "sound", "spark"]);
  });

  it("requires the Texture of a Sprite made from one, on a component or in a variable", () => {
    const metadata = collectAssetDependencyMetadata("Scene", { actors: [{ classId: "Robot", variables: { "m-badge": "texture-sprite:badge" }, components: [
      { classId: "SpriteComponent", properties: { assetGuid: "texture-sprite:photo" } },
    ] }] }, { classes: [{ guid: "robot", classId: "Robot", members: [{ id: "m-badge", name: "Badge", kind: "variable", typeId: "asset", typeClassId: "Sprite" }] }] });
    expect(metadata.requiredDependencies).toEqual(["badge", "photo", "robot"]);
  });

  it("requires the Texture a 2D Rich Text image names, and nothing for a new 2D Rich Text", () => {
    const actor = (text?: string) => ({ classId: "Actor", components: [
      text === undefined ? createRichText2DComponent("rich") : { classId: "2DRichTextComponent", properties: { text } },
    ] });
    for (const type of ["Scene", "SceneLayer"]) {
      expect(collectAssetDependencyMetadata(type, { actors: [actor("Hi [img=icon size=8]")] }).requiredDependencies).toEqual(["icon"]);
      // A placeholder image id in the default text made Play fail for every holder of a new 2D Rich Text.
      expect(collectAssetDependencyMetadata(type, { actors: [actor()] })).toMatchObject({ dependencies: [], requiredDependencies: [] });
    }
  });

  it("requires the Blackboard a Behaviour Tree component overrides its tree's with", () => {
    const npc = { classId: "BehaviourTreeComponent", properties: { treeGuid: "tree", blackboardGuid: "board" } };
    expect(collectAssetDependencyMetadata("Scene", { actors: [{ classId: "Actor", components: [npc] }] }).requiredDependencies).toEqual(["board", "tree"]);
  });

  it("requires every state Material a 2D Button names, set or not in its current state", () => {
    const button = { classId: "2DButtonComponent", properties: { normalMaterialGuid: "normal", hoveredMaterialGuid: "hovered", pressedMaterialGuid: "pressed",
      disabledMaterialGuid: "disabled", focusedMaterialGuid: "focused", enabled: true } };
    const metadata = collectAssetDependencyMetadata("SceneLayer", { actors: [{ classId: "SceneLayerActor", components: [button] }] });
    expect(metadata.requiredDependencies).toEqual(["disabled", "focused", "hovered", "normal", "pressed"]);
  });

  it("requires an Animation Graph's Skeleton and the clips its state graphs play", () => {
    const player = (id: string, type: string, assetGuid: string) => ({ id, type, position: { x: 0, y: 0 }, data: { assetGuid } });
    const metadata = collectAssetDependencyMetadata("AnimationGraph3D", {
      skeletonGuid: "rig",
      variables: [],
      stateMachine: {
        entryStateId: "idle",
        states: [
          { id: "idle", stateGraph: { nodes: [player("player", "anim.pose.sequencePlayer", "idle-clip"), player("unset", "anim.pose.sequencePlayer", "")], edges: [] } },
          { id: "door", stateGraph: { nodes: [player("held", "anim.pose.sequenceEvaluator", "door-open")], edges: [] } },
          { id: "wave", stateGraph: { nodes: [player("player", "anim.frame.spritePlayer", "wave-frames")], edges: [] } },
        ],
        transitions: [],
      },
      animationObject: { nodes: [], edges: [] },
    });
    expect(metadata.dependencies).toEqual(["door-open", "idle-clip", "rig", "wave-frames"]);
    expect(metadata.requiredDependencies).toEqual(["door-open", "idle-clip", "rig", "wave-frames"]);
  });

  it("collects the assets a Scene's or Scene Layer's script references, as a Class graph would", () => {
    const script = { nodes: [], edges: [], members: [
      { kind: "variable", name: "Music", typeId: "asset", typeClassId: "Audio", defaultValue: "music" },
      { kind: "variable", name: "Splash", typeId: "asset", typeClassId: "Texture", loading: "soft", defaultValue: "splash" },
    ] };
    for (const type of ["Scene", "SceneLayer"]) {
      const metadata = collectAssetDependencyMetadata(type, { settings: {}, actors: [], script });
      expect(metadata.dependencies).toEqual(["music", "splash"]);
      expect(metadata.requiredDependencies).toEqual(["music"]);
    }
  });

  it("keeps an environment cube unused by a Skybox-lit scene reachable without requiring it", () => {
    const metadata = collectAssetDependencyMetadata("Scene", {
      settings: { environmentSource: "skybox", environmentTextureGuid: "environment" },
      actors: [],
    });
    expect(metadata.dependencies).toEqual(["environment"]);
    expect(metadata.requiredDependencies).toEqual([]);
  });

  it("requires a Scene's Post-Processing LUT where the Scene turns Color Grading on, and leaves it to the document where the project's switch decides", () => {
    const lut = (colorGrading: Record<string, unknown>) =>
      collectAssetDependencyMetadata("Scene", { settings: { effectsOverrides: { colorGrading } }, actors: [] });
    expect(lut({ enabled: true, lutTextureGuid: "warm" }).requiredDependencies).toEqual(["warm"]);
    for (const unsure of [{ enabled: false, lutTextureGuid: "warm" }, { lutTextureGuid: "warm" }]) {
      expect(lut(unsure).dependencies).toEqual(["warm"]);
      expect(lut(unsure).requiredDependencies).toEqual([]);
    }
  });

  it("keeps saved scene-owned material textures in the required source closure without loading stale overrides", async () => {
    const bytes = await encodeAssetDocument({ type: "Scene", guid: "scene", name: "Scene", version: 1, payload: {
      actors: [{ classId: "engine:Actor", suppressedComponentSourceIds: ["removed-component"], components: [
        { classId: "MeshComponent", properties: { materialGuid: "surface" }, materialInstance: {
          materialGuid: "surface", parameters: {
            Albedo: { kind: "texture", textureAssetGuid: "private-texture" },
            Empty: { kind: "texture", textureAssetGuid: null },
            Invalid: { kind: "texture", value: "not-a-persisted-texture" },
            Label: { kind: "string", value: "not-an-asset" },
          },
        } },
        { classId: "MeshComponent", properties: { materialGuid: "replacement" }, materialInstance: {
          materialGuid: "old-material", parameters: { Albedo: { kind: "texture", textureAssetGuid: "old-texture" } },
        } },
      ] }],
    } });
    const header = readHassetHeader(bytes);
    expect(header.dependencies).toEqual(["private-texture", "replacement", "surface"]);
    expect(header.requiredDependencies).toEqual(["private-texture", "replacement", "surface"]);
  });

  it("ships a Post-Processing Panel's Material and its instance textures with the Scene Layer, switched off or not", () => {
    const metadata = collectAssetDependencyMetadata("SceneLayer", {
      actors: [{ classId: "engine:Actor", components: [
        { classId: "2DPostProcessingPanelComponent", properties: { enabled: true, materialGuid: "blur-pass" }, materialInstance: {
          materialGuid: "blur-pass", parameters: { Mask: { kind: "texture", textureAssetGuid: "mask-texture" } },
        } },
      ] }, { classId: "engine:Actor", components: [
        { classId: "2DPostProcessingPanelComponent", properties: { enabled: false, materialGuid: "wobble-pass" } },
        { classId: "2DPostProcessingPanelComponent", properties: { enabled: true, materialGuid: null } },
      ] }],
    });
    expect([...metadata.requiredDependencies].sort()).toEqual(["blur-pass", "mask-texture", "wobble-pass"]);
  });

  it("requires typed pin literals and selected classes, and reaches nested structure collections, without treating free text as references", () => {
    const metadata = collectAssetDependencyMetadata("Class", {
      nodes: [{ id: "spawn", type: "spawn", data: { "default:class": "Enemy", asset: "bare-id-texture", Asset: "old-texture", text: "unrelated" } }], edges: [],
      members: [{ kind: "variable", name: "Catalog", typeId: "struct", typeClassId: "entry-schema", container: "array", defaultValue: [{ model: "enemy-model" }] }],
    }, {
      classes: [{ guid: "enemy-class", classId: "Enemy" }],
      definitionFields: guid => guid === "entry-schema" ? [{ name: "model", typeId: "asset", typeClassId: "Model", loading: "soft" }] : undefined,
      graphPins: () => [
        { id: "class", name: "Class", direction: "in", type: { kind: "classRef", classId: "Actor" } },
        { id: "asset", name: "Asset", direction: "in", type: { kind: "assetRef", assetType: "Texture" } },
      ],
    });
    expect(metadata.dependencies).toEqual(["enemy-class", "enemy-model", "entry-schema"]);
    // The Class picked on the pin loads with its owner; the Soft field's value only ships.
    expect(metadata.requiredDependencies).toEqual(["enemy-class", "entry-schema"]);
    expect(metadata.requiredClassReferences).toEqual(["Enemy"]);
  });

  it("requires the literal assets of load nodes through their pin snapshots, a catalog pin default included", () => {
    const pins = (id: string, type: unknown, defaultValue?: unknown) => [
      { id: "execIn", name: "Exec", direction: "in", type: { kind: "exec" } },
      { id, name: id, direction: "in", type, ...(defaultValue === undefined ? {} : { defaultValue }) },
    ];
    const any = { kind: "assetRef", assetType: "" };
    const metadata = collectAssetDependencyMetadata("Class", {
      nodes: [
        { id: "one", type: "assets.asyncLoad", data: { "default:asset": "boss-model", __pins: pins("asset", any) } },
        { id: "many", type: "assets.requestLoad", data: { "default:assets": ["tree", "rock"], __pins: pins("assets", { kind: "array", element: any }) } },
        { id: "state", type: "assets.getLoadState", data: { __pins: pins("asset", any, "ui-font") } },
      ], edges: [],
    });
    expect(metadata.dependencies).toEqual(["boss-model", "rock", "tree", "ui-font"]);
    expect(metadata.requiredDependencies).toEqual(["boss-model", "rock", "tree", "ui-font"]);
  });

  it("requires assets and Classes nested in a pin literal whatever the field declares, and a wired pin's literal too", () => {
    const metadata = collectAssetDependencyMetadata("Class", {
      nodes: [
        { id: "use", type: "game.useLoadout", data: {
          "default:loadout": { Mesh: "loadout-mesh", Companion: "Pet", Skins: ["skin-a"] },
          "default:fallback": "stale-model",
        } },
        { id: "source", type: "literal.makeAsset", data: {} },
      ],
      edges: [{ source: "source", sourceHandle: "out", target: "use", targetHandle: "fallback" }],
    }, {
      classes: [{ guid: "pet-class", classId: "Pet" }],
      definitionFields: guid => guid === "loadout" ? [
        { name: "Mesh", typeId: "asset", typeClassId: "Model", loading: "soft" },
        { name: "Companion", typeId: "class", typeClassId: "Actor", loading: "soft" },
        { name: "Skins", typeId: "asset", typeClassId: "Texture", container: "array", loading: "soft" },
      ] : undefined,
      graphPins: (nodeType) => nodeType === "game.useLoadout" ? [
        { id: "loadout", name: "Loadout", direction: "in", type: { kind: "structRef", guid: "loadout" } },
        { id: "fallback", name: "Fallback", direction: "in", type: { kind: "assetRef", assetType: "Model" } },
      ] : [],
    });
    expect(metadata.dependencies).toEqual(["loadout", "loadout-mesh", "pet-class", "skin-a", "stale-model"]);
    expect(metadata.requiredDependencies).toEqual(["loadout", "loadout-mesh", "pet-class", "skin-a", "stale-model"]);
    expect(metadata.requiredClassReferences).toEqual(["Pet"]);
  });

  it("requires a model referenced by a prefab component even when a gameplay variable also references that model", () => {
    const metadata = collectAssetDependencyMetadata("Class", {
      nodes: [], edges: [],
      members: [{ kind: "variable", typeId: "asset", defaultValue: "shared-model" }],
      components: [{ classId: "MeshComponent", properties: { assetGuid: "shared-model" } }],
    });
    expect(metadata.dependencies).toEqual(["shared-model"]);
    expect(metadata.requiredDependencies).toEqual(["shared-model"]);
  });

  it("prepares input bindings, synchronous data literals and called modules while cold data remains deferred", () => {
    const metadata = collectAssetDependencyMetadata("Class", {
      nodes: [
        { id: "binding", type: "struct.make", data: { "default:Input": { Name: "Move", Asset: "move" } } },
        { id: "input", type: "input.axisEvent", data: {} },
        { id: "tree", type: "literal.makeAsset", data: { "default:in": "items" } },
        { id: "read", type: "data.readEntry", data: { definitionGuid: "item-schema" } },
        { id: "later", type: "data.readEntryAsync", data: { "default:tree": "later-items", definitionGuid: "later-schema" } },
        { id: "laterPin", type: "data.readEntryAsync", data: { "default:tree": "later-items", "default:definition": "later-pin-schema" } },
        { id: "unknownTree", type: "literal.makeAsset", data: { "default:in": "unknown-items" } },
        { id: "unknown", type: "data.readUnknownEntry", data: { "default:definition": "unknown-schema" } },
        { id: "call", type: "functions.call", data: { classId: "InventoryFunctions", static: true } },
      ],
      edges: [
        { source: "binding", target: "input", targetHandle: "binding" },
        { source: "tree", target: "read", targetHandle: "tree" },
        { source: "unknownTree", target: "unknown", targetHandle: "tree" },
      ],
    }, { classes: [{ guid: "inventory-module", classId: "InventoryFunctions" }] });
    expect(metadata.dependencies).toEqual([
      "inventory-module", "item-schema", "items", "later-items", "later-pin-schema", "later-schema", "move", "unknown-items", "unknown-schema",
    ]);
    // The Data Tree picked on the async read's pin loads with its owner; its schemas stay deferred.
    expect(metadata.requiredDependencies).toEqual(["inventory-module", "item-schema", "items", "later-items", "move", "unknown-items", "unknown-schema"]);
  });

  it("ships a Particle System named only by a Spawn Particles node", () => {
    for (const type of ["particles.spawnAtLocation", "particles.spawnAttached"]) {
      const metadata = collectAssetDependencyMetadata("Class", {
        nodes: [{ id: "spawn", type, data: { "default:system": "sparks-system" } }],
        edges: [],
      });
      expect(metadata.dependencies, type).toEqual(["sparks-system"]);
    }
  });

  it("ships the Material a Spawn Decal node names, and nothing for a property the node has no pin for", () => {
    const metadata = collectAssetDependencyMetadata("Class", {
      nodes: [{ id: "decal", type: "decals.spawn", data: { "default:material": "scorch-material", "default:texture": "stale-texture" } }],
      edges: [],
    });
    expect(metadata.dependencies).toEqual(["scorch-material"]);
  });

  it("ships a Decal component's Material", () => {
    const metadata = collectAssetDependencyMetadata("Scene", { actors: [{ id: "mark", components: [
      { id: "decal", classId: "DecalComponent", properties: { materialGuid: "decal-material", textureGuid: "stale-texture" } },
    ] }] });
    expect(metadata.dependencies).toEqual(["decal-material"]);
  });

  it("requires a Code Component's Code asset, and a Code asset its Code parent", () => {
    const scene = collectAssetDependencyMetadata("Scene", { actors: [{ id: "spinner", components: [
      { id: "code", classId: "CodeComponent", properties: { codeGuid: "spin-code", Speed: 5 } },
    ] }] });
    expect(scene.dependencies).toEqual(["spin-code"]);
    expect(scene.requiredDependencies).toEqual(["spin-code"]);
    const child = collectAssetDependencyMetadata("Code", { source: "export default class SlidingDoor extends Door {}\n" }, {
      parentClass: "Door",
      classes: [{ guid: "door-code", classId: "Door", parentClassId: "Actor" }],
    });
    expect(child.dependencies).toEqual(["door-code"]);
  });

  it("requires the project classes a Code source names as values, by a Code class's declared name or a graph Class's id", () => {
    const source = [
      "export default class Spawner extends Actor {",
      "  override async beginPlay() {",
      "    await Engine.Actor.spawnActor(Minion);",
      "    Engine.Casting.castToObject(this.self, Door);",
      "    this.log(\"Shared\", this.Plain, Spawner);",
      "  }",
      "}",
    ].join("\n");
    const metadata = collectAssetDependencyMetadata("Code", { source }, {
      parentClass: "Actor",
      classes: [
        { guid: "minion-code", classId: "Minion_Code", codeClassName: "Minion" },
        { guid: "door-class", classId: "Door" },
        // A name two classes have binds to neither; a member (`this.Plain`), a string and the class itself are no value.
        { guid: "shared-a", classId: "Shared" }, { guid: "shared-b", classId: "Other", codeClassName: "Shared" },
        { guid: "plain", classId: "Plain" }, { guid: "spawner", classId: "Spawner" },
      ],
    });
    expect(metadata.dependencies).toEqual(["door-class", "minion-code"]);
    expect(metadata.requiredDependencies).toEqual(["door-class", "minion-code"]);
  });

  it("finds a class a Code source spawns whatever its script, and though a comment or string calls it a class", () => {
    const source = [
      "// Sends out the class Minion.",
      "export default class Wave extends Actor {",
      "  label = \"class Враг\";",
      "  override beginPlay() { Engine.Actor.spawnActor(Minion); Engine.Actor.spawnActor(Враг); }",
      "}",
    ].join("\n");
    expect(collectAssetDependencyMetadata("Code", { source }, { parentClass: "Actor", classes: [
      { guid: "minion-code", classId: "Minion", codeClassName: "Minion" }, { guid: "enemy-code", classId: "Vrag", codeClassName: "Враг" },
    ] }).dependencies).toEqual(["enemy-code", "minion-code"]);
  });

  it("loads the Material picked on a Register or Unregister post-processing node with its owner", () => {
    for (const type of ["scene.registerPostProcess", "scene-layer.registerPostProcess"]) {
      const metadata = collectAssetDependencyMetadata("Class", {
        nodes: [
          { id: "register", type, data: { "default:material": "grade" } },
          { id: "unregister", type: type.replace("register", "unregister"), data: { "default:material": "removed-only" } },
        ],
        edges: [],
      });
      expect(metadata.dependencies, type).toEqual(["grade", "removed-only"]);
      // Every asset picked on a pin loads with its owner.
      expect(metadata.requiredDependencies, type).toEqual(["grade", "removed-only"]);
    }
  });

  it("loads a curve asset read by Get Curve Object with its owner, through a literal or a variable", () => {
    const literal = collectAssetDependencyMetadata("Class", {
      nodes: [
        { id: "get", type: "curveObject.getFloat", data: { "default:curveAsset": "falloff-curve" } },
        { id: "unused", type: "literal.makeAsset", data: { "default:in": "spare-curve" } },
      ],
      edges: [],
    });
    expect(literal.dependencies).toEqual(["falloff-curve", "spare-curve"]);
    expect(literal.requiredDependencies).toEqual(["falloff-curve", "spare-curve"]);
    const variable = collectAssetDependencyMetadata("Class", {
      nodes: [
        { id: "value", type: "variables.get", data: { variableName: "Tint", propertyKey: "tint" } },
        { id: "get", type: "curveObject.getColor", data: {} },
      ],
      edges: [{ source: "value", target: "get", targetHandle: "curveAsset" }],
    });
    expect(variable.requiredVariableNames).toEqual(["tint"]);
  });

  it("loads the Render Target a Get Render Target Mode or Get Texture Target reads with its owner, through a literal or a variable", () => {
    const literal = collectAssetDependencyMetadata("Class", {
      nodes: [
        { id: "mode", type: "render-target.getMode", data: { "default:target": "mirror-target" } },
        { id: "target", type: "render-target.getTextureTarget", data: { "default:texture": "mirror-texture" } },
      ],
      edges: [],
    });
    expect(literal.requiredDependencies).toEqual(["mirror-target", "mirror-texture"]);
    const variable = collectAssetDependencyMetadata("Class", {
      nodes: [
        { id: "value", type: "variables.get", data: { variableName: "Screen", propertyKey: "screen" } },
        { id: "mode", type: "render-target.getMode", data: {} },
      ],
      edges: [{ source: "value", target: "mode", targetHandle: "target" }],
    });
    expect(variable.requiredVariableNames).toEqual(["screen"]);
  });

  it("loads the Texture a Convert to Sprite literal names with its owner, and leaves a wired Texture to its variable", () => {
    const literal = collectAssetDependencyMetadata("Class", {
      nodes: [{ id: "convert", type: "render.convertToSprite", data: { "default:texture": "hero-art" } }],
      edges: [],
    });
    expect(literal.dependencies).toEqual(["hero-art"]);
    expect(literal.requiredDependencies).toEqual(["hero-art"]);
    const variable = collectAssetDependencyMetadata("Class", {
      nodes: [
        { id: "value", type: "variables.get", data: { variableName: "Art", propertyKey: "art" } },
        { id: "convert", type: "render.convertToSprite", data: {} },
      ],
      edges: [{ source: "value", target: "convert", targetHandle: "texture" }],
    });
    expect(variable.requiredVariableNames).toEqual([]);
  });

  it("loads the assets a Behaviour Tree's built-in tasks play with the tree", () => {
    const metadata = collectAssetDependencyMetadata("BehaviourTree", {
      blackboardGuid: "board",
      nodes: [
        { id: "wave", kind: "task", classId: "bt.task.playAnimation", properties: { clipKind: "animation", clipAssetGuid: "wave-anim" } },
        { id: "hop", kind: "task", classId: "bt.task.playAnimation", properties: { clipKind: "sprite", clipAssetGuid: "hop-sprite" } },
        { id: "shout", kind: "task", classId: "bt.task.playSound", properties: { audioAssetGuid: "shout-audio", volume: 1 } },
        { id: "rest", kind: "task", classId: "bt.task.wait", properties: { durationMs: 500 } },
      ],
    });
    expect(metadata.requiredDependencies).toEqual(["board", "hop-sprite", "shout-audio", "wave-anim"]);
  });

  it.each<[string, (properties: Record<string, unknown>) => Record<string, unknown>]>([
    ["Set Blackboard task", (properties) => ({ id: "n", classId: "bt.task.setBlackboard", properties })],
    ["Set Blackboard service", (properties) => ({ id: "n", classId: "bt.composite.sequence", services: [{ id: "s", classId: "bt.service.setBlackboard", properties }] })],
    ["Compare Blackboard Value decorator", (properties) => ({ id: "n", classId: "bt.task.succeed", decorators: [{ id: "d", classId: "bt.decorator.compareBlackboardValue", properties }] })],
  ])("loads the Class or asset a %s names with the tree, by its key's type", (_node, node) => {
    const keys = [
      { name: "Prey", type: { kind: "classRef", classId: "Actor" } }, { name: "Cry", type: { kind: "assetRef", assetType: "Audio" } },
      { name: "Wave", type: { kind: "structRef", guid: "wave" } }, { name: "Mode", type: { kind: "string" } },
    ];
    const context = {
      classes: [{ guid: "goblin-class", classId: "Goblin" }], isAsset: (guid: string) => guid === "growl-audio",
      definitionFields: () => [{ id: "f-boss", name: "Boss", typeId: "class", typeClassId: "Actor" }],
    };
    const loads = (key: string, value: unknown, blackboardKeys: () => typeof keys | undefined = () => keys) =>
      collectAssetDependencyMetadata("BehaviourTree", { blackboardGuid: "board", nodes: [node({ key, value })] }, { ...context, blackboardKeys }).requiredDependencies;
    expect(loads("Prey", "Goblin")).toEqual(["board", "goblin-class"]);
    expect(loads("Cry", "growl-audio")).toEqual(["board", "growl-audio"]);
    expect(loads("Wave", { "f-boss": "Goblin" })).toEqual(["board", "goblin-class", "wave"]);
    expect(loads("Mode", "Goblin")).toEqual(["board"]);
    // Save All wrote the tree before the Blackboard that gained the key.
    for (const [value, asset] of [["Goblin", "goblin-class"], ["growl-audio", "growl-audio"], [{ "f-boss": "Goblin" }, "goblin-class"]]) {
      expect(loads("Prey", value, () => undefined)).toEqual(["board", asset]);
    }
    expect(loads("Prey", "patrol", () => undefined)).toEqual(["board"]);
  });

  it("loads the Class and asset a Blackboard's keys start with, but not a key's base Class", () => {
    const metadata = collectAssetDependencyMetadata("Blackboard", { keys: [
      { name: "Prey", type: { kind: "classRef", classId: "Enemy" }, defaultValue: "Goblin" },
      { name: "Cry", type: { kind: "assetRef", assetType: "Audio" }, defaultValue: "growl-audio" },
    ] }, { classes: [{ guid: "enemy-class", classId: "Enemy" }, { guid: "goblin-class", classId: "Goblin" }] });
    expect(metadata.requiredDependencies).toEqual(["goblin-class", "growl-audio"]);
  });

  it.each(["Timeline:story", "TimelineClip:fall:clip", "SceneLayer:hud", "Scene:yard"])("needs nothing for a variable of %s, a Cast to it or a Call on it: its class comes with the object", (classId) => {
    const metadata = collectAssetDependencyMetadata("Class", {
      members: [{ id: "held", kind: "variable", name: "Held", typeId: "object", typeClassId: classId }],
      nodes: [
        { id: "cast", type: "casting.cast", data: { "default:class": classId, pins: [{ id: "class", name: "class", direction: "in", type: { kind: "classRef", classId: "Object" } }] } },
        { id: "call", type: "functions.call", data: { classId, functionName: "Show Score" } },
      ],
      edges: [],
    });
    expect(metadata.requiredClassReferences).toEqual([]);
    expect(metadata.requiredDependencies).toEqual([]);
  });

  it("loads a Timeline Asset picked on a node with its owner, and only ships one a clip is bound to", () => {
    const graph = collectAssetDependencyMetadata("Class", {
      nodes: [{ id: "timeline", type: "timeline.fromAsset", data: { "default:timelineAsset": "story" } }],
      edges: [],
    });
    expect(graph.dependencies).toEqual(["story"]);
    expect(graph.requiredDependencies).toEqual(["story"]);
    const scene = collectAssetDependencyMetadata("Scene", {
      actors: [],
      settings: {},
      timelineClips: [{ id: "intro", name: "Intro", timelineAsset: "story" }, { id: "free", name: "Free" }],
    });
    expect(scene.dependencies).toEqual(["story"]);
    expect(scene.requiredDependencies).toEqual([]);
  });

  it("ships a clip asset's Timeline Asset and proxy Classes, never its Editor Preview assets", () => {
    const metadata = collectAssetDependencyMetadata("TimelineClip3D", {
      timelineAsset: "story",
      proxies: [{ id: "door", name: "Door", represents: "actor", classId: "Door", tracks: [] }],
      editorPreview: { proxies: { door: { representation: "model", assetGuid: "door-model" } } },
    }, { classes: [{ guid: "door-class", classId: "Door" }] });
    expect(metadata.dependencies).toEqual(["door-class", "story"]);
    expect(metadata.requiredDependencies).toEqual([]);
  });

  describe("Timeline keys", () => {
    const key = (id: string, Value: unknown) => ({ id, Time: 1, Value, Interpolation: "constant", ArriveTangent: 0, LeaveTangent: 0 });
    const tracks = [
      { id: "skin", target: { kind: "component", componentId: "mesh", property: "materialGuid" }, valueType: "asset", keys: [key("k1", "red"), key("k2", null)] },
      { id: "spare", target: { kind: "variable", property: "Spare" }, valueType: "asset", muted: true, keys: [key("k1", "muted")] },
      // Authored text in another track type is never a reference.
      { id: "label", target: { kind: "variable", property: "Label" }, valueType: "string", keys: [key("k1", "plain")] },
    ];
    const eventTracks = [{
      id: "events", name: "On Swap",
      inputs: [
        { name: "Skin", typeId: "asset", typeClassId: "Material", direction: "in" },
        { name: "Extras", typeId: "asset", typeClassId: "Texture", container: "array", direction: "in" },
        { name: "Caption", typeId: "string", direction: "in" },
      ],
      keys: [{ id: "e1", time: 1, values: { Skin: "event-skin", Extras: ["event-extra"], Caption: "caption" } }],
    }];
    const clip = { id: "swap", name: "Swap", length: 2, frameRate: 30, playRate: 1, loopMode: "once", autoPlay: true, whenFinished: "keep" };

    it.each(["Scene", "SceneLayer"])("loads the assets a %s's clip keys and event keys set with it", (type) => {
      const metadata = collectAssetDependencyMetadata(type, {
        actors: [], settings: {},
        timelineClips: [{ ...clip, objects: [{ id: "door", actorId: "door", tracks }], eventTracks }],
      });
      expect(metadata.dependencies).toEqual(["event-extra", "event-skin", "muted", "red"]);
      // A muted track sets nothing in the game, so its asset ships without loading.
      expect(metadata.requiredDependencies).toEqual(["event-extra", "event-skin", "red"]);
    });

    it.each(["TimelineClip2D", "TimelineClip3D"])("loads the assets a %s asset's proxy keys and event keys set with it", (type) => {
      const metadata = collectAssetDependencyMetadata(type, {
        timelineAsset: "story", length: 2, frameRate: 30, playRate: 1, loopMode: "once", whenFinished: "keep",
        proxies: [{ id: "door", name: "Door", represents: "actor", classId: "engine:Actor", tracks }],
        eventTracks,
      });
      expect(metadata.dependencies).toEqual(["event-extra", "event-skin", "muted", "red", "story"]);
      expect(metadata.requiredDependencies).toEqual(["event-extra", "event-skin", "red"]);
    });
  });

  it("loads the clip asset a Create <Name> Timeline Clip makes with its owner", () => {
    const metadata = collectAssetDependencyMetadata("Class", {
      nodes: [{ id: "create", type: "timeline.createClip", data: { timelineAssetGuid: "story", timelineClipDocument: "swing", timelineClipId: "clip" } }],
      edges: [],
    });
    expect(metadata.dependencies).toEqual(["swing"]);
    expect(metadata.requiredDependencies).toEqual(["swing"]);
  });

  it("loads the Class picked on Create Object with its owner even with no pin snapshot", () => {
    const metadata = collectAssetDependencyMetadata("Class", {
      nodes: [{ id: "make", type: "object.create", data: { "default:class": "Counter" } }],
      edges: [],
    }, { classes: [{ guid: "counter-class", classId: "Counter" }] });
    expect(metadata.requiredDependencies).toEqual(["counter-class"]);
    expect(metadata.requiredClassReferences).toEqual(["Counter"]);
  });

  it("loads the Class picked on Spawn Actor (Deferred) with its owner, wired or not, unless Preload Class is off", () => {
    const classes = ["Guard", "Boss", "Drone", "Ghost"].map((classId) => ({ guid: `${classId.toLowerCase()}-class`, classId }));
    const metadata = (assetType: string, payload: Record<string, unknown>) => collectAssetDependencyMetadata(assetType, payload, { classes });
    const graph = {
      nodes: [
        // Preload Class stored nowhere is on.
        { id: "guard", type: "actor.spawn", data: { "default:classId": "Guard" } },
        { id: "boss", type: "actor.spawn", data: { "default:classId": "Boss", preloadClass: false } },
        // A wired Class pin spawns what the wire gives, but its picked Class still loads with the owner.
        { id: "pick", type: "literal.makeClass", data: {} },
        { id: "drone", type: "actor.spawn", data: { "default:classId": "Drone" } },
        { id: "ghost", type: "actor.deferredSpawn", data: { "default:classId": "Ghost" } },
      ],
      edges: [{ source: "pick", sourceHandle: "out", target: "drone", targetHandle: "classId" }],
    };
    for (const [assetType, payload] of [
      ["Class", graph],
      ["Scene", { actors: [], settings: {}, script: graph }],
      ["SceneLayer", { actors: [], settings: {}, script: graph }],
    ] as const) {
      const result = metadata(assetType, payload);
      expect(result.dependencies).toEqual(["boss-class", "drone-class", "ghost-class", "guard-class"]);
      expect(result.requiredDependencies).toEqual(["drone-class", "ghost-class", "guard-class"]);
      expect(result.requiredClassReferences).toEqual(["Drone", "Ghost", "Guard"]);
    }
  });

  it("loads the Scene picked on Change Scene with its owner, wired or not, unless Preload Scene is off", () => {
    const graph = {
      nodes: [
        // Preload Scene stored nowhere is on.
        { id: "next", type: "scene.change", data: { "default:scene": "cave" } },
        { id: "on", type: "scene.change", data: { "default:scene": "town", preloadScene: true } },
        { id: "off", type: "scene.change", data: { "default:scene": "main", preloadScene: false } },
        // A wired Scene pin changes to what the wire gives, but its picked Scene still loads with the owner.
        { id: "pick", type: "literal.makeAsset", data: {} },
        { id: "wired", type: "scene.change", data: { "default:scene": "tower" } },
        // Another node's setting of that name means nothing to its own pick.
        { id: "layer", type: "scene-layer.create", data: { "default:asset": "hud", preloadScene: false } },
      ],
      edges: [{ source: "pick", sourceHandle: "out", target: "wired", targetHandle: "scene" }],
    };
    for (const [assetType, payload] of [
      ["Class", graph],
      ["Scene", { actors: [], settings: {}, script: graph }],
      ["SceneLayer", { actors: [], settings: {}, script: graph }],
    ] as const) {
      const result = collectAssetDependencyMetadata(assetType, payload);
      expect(result.dependencies).toEqual(["cave", "hud", "main", "tower", "town"]);
      expect(result.requiredDependencies).toEqual(["cave", "hud", "tower", "town"]);
    }
  });

  it("reads a node whose pins are stored by name without an id, as a Call of an engine function has, on any node type", () => {
    // Set Movement Input, as Add Node stores it: its pins come from the engine script API.
    const setInput = engineScriptApiFor("MovementComponent")!.functions!.find((fn) => fn.name === "Set Movement Input")!;
    const pins = setInput.pins.map((pin) => ({ ...pin }));
    expect(pins.length).toBeGreaterThan(0);
    expect(pins.every((pin) => (pin as { id?: string }).id === undefined)).toBe(true);
    const graph = (type: string, data: Record<string, unknown>) => collectAssetDependencyMetadata("Class", { nodes: [{ id: "node", type, data }], edges: [] });
    expect(graph("functions.call", { functionName: setInput.name, classId: "MovementComponent", pins }).dependencies).toEqual([]);
    // What such a pin holds by default loads with the owner, as on any pin.
    const skin = { name: "Skin", type: { kind: "assetRef", assetType: "Material" }, direction: "in", defaultValue: "stone" };
    expect(graph("functions.call", { pins: [skin] }).requiredDependencies).toEqual(["stone"]);
  });

  it("loads the Classes a Scene Layer Actor Switcher or a Virtualized List or Grid creates with their owner, wherever they are set", () => {
    const classes = ["Card", "Badge", "Row", "Tile", "Frame"].map((classId) => ({ guid: `${classId.toLowerCase()}-class`, classId }));
    const list = (itemClassId: string, classId = "2DVirtualizedListComponent") => ({ id: "list", classId, properties: { itemClassId, itemCount: 3 } });
    // A placed Switcher's entries and a list's item Class, on a Scene Layer actor.
    const layer = collectAssetDependencyMetadata("SceneLayer", { actors: [
      { classId: "Frame", properties: { sceneLayerActors: ["Card", { classId: "Badge", defaults: {} }] }, components: [list("Row")] },
    ] }, { classes });
    expect(layer.requiredDependencies).toEqual(["badge-class", "card-class", "frame-class", "row-class"]);
    // A Switcher Class's own entries (its Actor Defaults) and a grid's item Class on its Prefab, so a chain of them is one closure.
    const switcher = collectAssetDependencyMetadata("Class", {
      nodes: [], edges: [],
      actorDefaults: { properties: { sceneLayerActors: [{ classId: "Card", defaults: {} }] } },
      components: [list("Tile", "2DVirtualizedGridComponent")],
    }, { classes, parentClass: "Frame" });
    expect(switcher.requiredDependencies).toEqual(["card-class", "frame-class", "tile-class"]);
    // A list without an item Class lays out its children and needs no Class.
    expect(collectAssetDependencyMetadata("Prefab", { components: [list("")] }, { classes }).requiredDependencies).toEqual([]);
  });

  it("loads a Layer Component's Scene Layer Actor Class or Scene Layer asset with its owner", () => {
    const classes = [{ guid: "badge-class", classId: "Badge" }];
    const scene = collectAssetDependencyMetadata("Scene", { actors: [{ classId: "Actor", components: [
      { id: "class", classId: "LayerComponent", properties: { layerActorClassId: "Badge" } },
      { id: "asset", classId: "LayerComponent", properties: { layerAssetGuid: "hud-layer" } },
    ] }] }, { classes });
    expect(scene.requiredDependencies).toEqual(["badge-class", "hud-layer"]);
  });

  it("lists each Class used as a custom easing curve, on a component, a node or a curve's key, without requiring it", () => {
    const classes = ["Snap", "Pop", "Bounce", "Unused"].map((classId) => ({ guid: `${classId}-guid`, classId }));
    const uses = (assetType: string, payload: Record<string, unknown>) => {
      const { classReferences, requiredClassReferences, dependencies } = collectAssetDependencyMetadata(assetType, payload, { classes });
      const curves = (ids: readonly string[]) => ids.filter((id) => classes.some((entry) => id === entry.classId || id === entry.guid));
      return [curves(classReferences ?? []), curves(requiredClassReferences ?? []), curves(dependencies)];
    };
    const listed = (classId: string) => [[classId], [], [`${classId}-guid`]];
    expect(uses("Scene", { actors: [{ classId: "Actor", components: [{ classId: "2DRichTextComponent", properties: { text: "Hi", appearTransition: "class:Snap" } }] }] })).toEqual(listed("Snap"));
    expect(uses("Class", { nodes: [{ id: "tween", type: "tween.float", data: { "default:curve": "class:Pop" } }], edges: [] })).toEqual(listed("Pop"));
    expect(uses("FloatCurve", { keys: [{ time: 0, value: 0, interpolation: "class:Bounce" }] })).toEqual(listed("Bounce"));
  });

  it("follows data inputs across several hops and edge spellings, in function graphs too, but not through exec wires", () => {
    // Soft variables, so only a synchronous read makes their values required.
    const read = (id: string) => ({ id, type: "variables.get", data: { variableName: id } });
    const soft = (name: string) => ({ kind: "variable", name, typeId: "asset", loading: "soft", defaultValue: `${name}-asset` });
    const metadata = collectAssetDependencyMetadata("Class", {
      members: ["far", "flow", "loose", "inner"].map(soft),
      nodes: [
        read("far"), { id: "mid", type: "math.add", data: {} }, { id: "input", type: "input.axisEvent", data: {} },
        read("flow"), read("loose"),
      ],
      edges: [
        { sourceNodeId: "far", targetNodeId: "mid", targetPinId: "a" },
        { source: "mid", target: "input", targetHandle: "binding" },
        { source: "flow", target: "input", targetHandle: "execIn" },
      ],
      functionGraphs: { run: {
        nodes: [read("inner"), { id: "innerInput", type: "input.axisEvent", data: {} }],
        edges: [{ source: "inner", target: "innerInput", targetHandle: "binding" }],
      } },
    });
    expect(metadata.dependencies).toEqual(["far-asset", "flow-asset", "inner-asset", "loose-asset"]);
    expect(metadata.requiredDependencies).toEqual(["far-asset", "inner-asset"]);
    expect(metadata.requiredVariableNames).toEqual(["far", "inner"]);
  });

  it("requires nested data schemas while keeping asset values reachable without loading their sources", () => {
    const metadata = collectAssetDependencyMetadata("DataTree", {
      kind: "dataTree", defaultDefinitionGuid: "items",
      entries: [{ id: "sword", definitionGuid: "weapon", schema: [
        { name: "Appearance", typeId: "struct", typeClassId: "appearance", fields: [
          { id: "Mesh", name: "Mesh", typeId: "asset", typeClassId: "Model", loading: "soft" },
          { id: "Quality", name: "Quality", typeId: "enum", typeClassId: "quality" },
        ] },
      ], values: { Appearance: { Mesh: "sword-model", Quality: "Rare" } } }],
    });
    expect(metadata.dependencies).toEqual(["appearance", "items", "quality", "sword-model", "weapon"]);
    expect(metadata.requiredDependencies).toEqual(["appearance", "items", "quality", "weapon"]);
  });

  it("requires a Save Game's Data Definition and reaches Asset values in Maps and in its default overrides", () => {
    const own = collectAssetDependencyMetadata("SaveGame", { id: "progress", schemaVersion: 1, fields: [
      { id: "skins", name: "Skins", type: "asset", container: "map", keyType: "string", defaultValue: [{ key: "hero", value: "hero-skin" }] },
    ] });
    expect(own.dependencies).toEqual(["hero-skin"]);
    const linked = collectAssetDependencyMetadata("SaveGame", {
      id: "progress", schemaVersion: 1, fields: [], dataDefinitionId: "progress-fields",
      defaults: { "banner-id": "banner-texture", "title-id": "not-an-asset" },
    }, { definitionFields: (guid) => guid === "progress-fields" ? [
      { id: "banner-id", name: "Banner", typeId: "asset" },
      { id: "title-id", name: "Title", typeId: "string" },
    ] : undefined });
    expect(linked.dependencies).toEqual(["banner-texture", "progress-fields"]);
    expect(linked.requiredDependencies).toEqual(["progress-fields"]);
  });

  it("preserves required variable roles through inherited actor overrides without loading unrelated data variables", () => {
    const members = [
      { kind: "variable" as const, id: "inventory", name: "Inventory", propertyKey: "inventory", typeId: "asset", typeClassId: "DataTree", loading: "soft" as const, defaultValue: "default-tree" },
      { kind: "variable" as const, id: "catalog", name: "Catalog", typeId: "asset", typeClassId: "DataTree", loading: "soft" as const, defaultValue: "unused-default" },
    ];
    const base = { guid: "base", classId: "Base", members };
    const consumer = collectAssetDependencyMetadata("Class", {
      nodes: [
        { id: "value", type: "variables.get", data: { variableName: "Inventory", propertyKey: "inventory" } },
        { id: "read", type: "data.readEntry", data: {} },
      ], edges: [{ source: "value", target: "read", targetHandle: "tree" }],
    }, { parentClass: "Base", classes: [base] });
    expect(consumer.requiredVariableNames).toEqual(["inventory"]);
    const scene = collectAssetDependencyMetadata("Scene", {
      // An engine property by its key; a Class variable's value by its member id.
      actors: [{ classId: "Hero", properties: { inventory: "override-tree" }, variables: { catalog: "unused-override" } }],
    }, { classes: [base, { guid: "hero", classId: "Hero", parentClassId: "Base", requiredVariableNames: consumer.requiredVariableNames }] });
    expect(scene.dependencies).toEqual(["hero", "override-tree", "unused-override"]);
    expect(scene.requiredDependencies).toEqual(["hero", "override-tree"]);
  });

  describe("Loading policy", () => {
    it("requires unmarked (Hard) asset variables and their keys while Soft variables stay referenced", () => {
      const metadata = collectAssetDependencyMetadata("Class", { nodes: [], edges: [], members: [
        { kind: "variable", name: "Weapon", propertyKey: "weapon", typeId: "asset", typeClassId: "Model", defaultValue: "hard-model" },
        { kind: "variable", name: "Cue", typeId: "asset", typeClassId: "Audio", loading: "soft", defaultValue: "soft-audio" },
        { kind: "variable", name: "Cues", typeId: "asset", typeClassId: "Audio", container: "array", defaultValue: ["cue-a", "cue-b"] },
        { kind: "variable", name: "Skins", typeId: "asset", container: "map", keyTypeId: "asset", defaultValue: [{ key: "skin-key", value: "skin-value" }] },
      ] });
      expect(metadata.dependencies).toEqual(["cue-a", "cue-b", "hard-model", "skin-key", "skin-value", "soft-audio"]);
      expect(metadata.requiredDependencies).toEqual(["cue-a", "cue-b", "hard-model", "skin-key", "skin-value"]);
      expect(metadata.requiredVariableNames).toEqual(["Cues", "Skins", "weapon"]);
      // A function-local variable has no owner whose instance overrides could inherit the role.
      const local = { kind: "variable", name: "Weapon", typeId: "asset", functionId: "fn" };
      expect(collectAssetDependencyMetadata("Class", { nodes: [], edges: [], members: [local] }).requiredVariableNames).toEqual([]);
    });

    it("requires a variable of an extension asset type like any other Hard declaration", () => {
      const metadata = collectAssetDependencyMetadata("Class", { nodes: [], edges: [], members: [
        { kind: "variable", name: "Dialogue", typeId: "asset", typeClassId: "extension.talk.dialogue.graph", defaultValue: "intro" },
        { kind: "variable", name: "Speakers", typeId: "asset", container: "map", keyTypeId: "asset", keyTypeClassId: "extension.talk.speaker" },
        { kind: "variable", name: "Voice", typeId: "asset", typeClassId: "Audio", defaultValue: "voice" },
      ] });
      expect(metadata.requiredVariableNames).toEqual(["Dialogue", "Speakers", "Voice"]);
      expect(metadata.dependencies).toEqual(["intro", "voice"]);
      expect(metadata.requiredDependencies).toEqual(["intro", "voice"]);
    });

    it("requires the default Class of a Hard Class variable but never its base Class constraint", () => {
      const metadata = collectAssetDependencyMetadata("Class", { nodes: [], edges: [], members: [
        { kind: "variable", name: "Boss", typeId: "class", typeClassId: "Enemy", defaultValue: "Brute" },
        { kind: "variable", name: "Minion", typeId: "class", typeClassId: "Enemy", loading: "soft", defaultValue: "Imp" },
      ] }, { classes: [
        { guid: "enemy-class", classId: "Enemy" }, { guid: "brute-class", classId: "Brute" }, { guid: "imp-class", classId: "Imp" },
      ] });
      expect(metadata.classReferences).toEqual(["Brute", "Enemy", "Imp"]);
      expect(metadata.requiredClassReferences).toEqual(["Brute"]);
      expect(metadata.requiredDependencies).toEqual(["brute-class"]);
    });

    it("lets the innermost declaring field decide for struct-typed variables", () => {
      const schemas: Record<string, readonly unknown[]> = {
        outer: [{ name: "Inner", typeId: "struct", typeClassId: "inner" }, { name: "Banner", typeId: "asset", typeClassId: "Texture", loading: "soft" }],
        inner: [{ name: "Mesh", typeId: "asset", typeClassId: "Model" }, { name: "Skin", typeId: "asset", typeClassId: "Texture", loading: "soft" }],
      };
      const metadata = collectAssetDependencyMetadata("Class", { nodes: [], edges: [], members: [
        { kind: "variable", name: "Loadout", typeId: "struct", typeClassId: "outer", defaultValue: { Inner: { Mesh: "mesh", Skin: "skin" }, Banner: "banner" } },
      ] }, { definitionFields: guid => schemas[guid] });
      expect(metadata.dependencies).toEqual(["banner", "inner", "mesh", "outer", "skin"]);
      expect(metadata.requiredDependencies).toEqual(["inner", "mesh", "outer"]);
    });

    it("keeps a synchronously read variable wholly required whatever its fields declare", () => {
      const metadata = collectAssetDependencyMetadata("Class", {
        nodes: [
          { id: "get", type: "variables.get", data: { variableName: "Loadout" } },
          { id: "input", type: "input.axisEvent", data: {} },
        ],
        edges: [{ source: "get", target: "input", targetHandle: "binding" }],
        members: [
          { kind: "variable", name: "Loadout", typeId: "struct", typeClassId: "loadout", defaultValue: { Mesh: "mesh", Skin: "skin" } },
          { kind: "variable", name: "Spare", typeId: "asset", typeClassId: "Model", loading: "soft", defaultValue: "spare" },
        ],
      }, { definitionFields: guid => guid === "loadout" ? [
        { name: "Mesh", typeId: "asset", typeClassId: "Model" }, { name: "Skin", typeId: "asset", typeClassId: "Texture", loading: "soft" },
      ] : undefined });
      expect(metadata.requiredVariableNames).toEqual(["Loadout"]);
      expect(metadata.requiredDependencies).toEqual(["loadout", "mesh", "skin"]);
      expect(metadata.dependencies).toEqual(["loadout", "mesh", "skin", "spare"]);
    });

    it("requires Hard references of Data Tree entries and lets the Definition's current Loading decide", () => {
      const definition = [
        { id: "mesh", name: "Mesh", typeId: "asset", typeClassId: "Model" },
        { id: "icon", name: "Icon", typeId: "asset", typeClassId: "Texture", loading: "soft" },
        { id: "sound", name: "Sound", typeId: "asset", typeClassId: "Audio" },
      ];
      // This snapshot predates the Definition's Loading: Mesh and Sound were Soft, Icon was Hard.
      const stale = [
        { id: "mesh", name: "Mesh", typeId: "asset", typeClassId: "Model", loading: "soft" },
        { id: "icon", name: "Icon", typeId: "asset", typeClassId: "Texture" },
        { id: "sound", name: "Sound", typeId: "asset", typeClassId: "Audio", loading: "soft" },
      ];
      const metadata = collectAssetDependencyMetadata("DataTree", {
        kind: "dataTree", defaultDefinitionGuid: "weapon",
        entries: [
          { id: "sword", parentId: null, name: "Sword", definitionGuid: "weapon", schema: stale,
            values: { mesh: "sword-mesh", icon: "sword-icon", sound: "sword-sound" } },
          // No snapshot: the inherited Definition types the values.
          { id: "axe", parentId: null, name: "Axe", values: { mesh: "axe-mesh", icon: "axe-icon", sound: "axe-sound" } },
          // Untyped data has no declaration, so it stays a plain value.
          { id: "note", parentId: null, name: "Note", definitionGuid: null, values: { mesh: "note-mesh" } },
        ],
      }, { definitionFields: guid => guid === "weapon" ? definition : undefined });
      expect(metadata.requiredDependencies).toEqual(["axe-mesh", "axe-sound", "sword-mesh", "sword-sound", "weapon"]);
      expect(metadata.dependencies).toEqual(expect.arrayContaining(["axe-icon", "sword-icon", "weapon"]));
      expect(metadata.dependencies).not.toContain("note-mesh");
    });

    it("falls back to the stored snapshot when a Data Tree entry's Definition cannot be resolved", () => {
      const metadata = collectAssetDependencyMetadata("DataTree", {
        kind: "dataTree", defaultDefinitionGuid: null,
        entries: [{ id: "sword", parentId: null, name: "Sword", definitionGuid: "missing", schema: [
          { id: "mesh", name: "Mesh", typeId: "asset", typeClassId: "Model" },
          { id: "icon", name: "Icon", typeId: "asset", typeClassId: "Texture", loading: "soft" },
        ], values: { mesh: "sword-mesh", icon: "sword-icon" } }],
      });
      expect(metadata.requiredDependencies).toEqual(["missing", "sword-mesh"]);
      expect(metadata.dependencies).toEqual(["missing", "sword-icon", "sword-mesh"]);
    });

    it("requires Hard references stored in a Data Definition or Structure default", () => {
      for (const assetType of ["DataDefinition", "Structure"]) {
        const metadata = collectAssetDependencyMetadata(assetType, { kind: "dataDefinition", fields: [
          { id: "mesh", name: "Mesh", typeId: "asset", typeClassId: "Model", defaultValue: "default-mesh" },
          { id: "icon", name: "Icon", typeId: "asset", typeClassId: "Texture", loading: "soft", defaultValue: "default-icon" },
        ] });
        expect(metadata.requiredDependencies).toEqual(["default-mesh"]);
        expect(metadata.dependencies).toEqual(["default-icon", "default-mesh"]);
      }
    });

    it("makes a Scene require instance overrides of a Hard property, not of a Soft one", () => {
      // A closed Class header lists its variables by name, type and a Soft Loading, without defaults.
      const header = [
        { id: "weapon", kind: "variable" as const, name: "Weapon", typeId: "asset", typeClassId: "Model" },
        { id: "trophy", kind: "variable" as const, name: "Trophy", typeId: "asset", typeClassId: "Model", loading: "soft" as const },
      ];
      const hero = collectAssetDependencyMetadata("Class", { nodes: [], edges: [], members: [
        { ...header[0], defaultValue: "default-weapon" }, { ...header[1], defaultValue: "default-trophy" },
      ] });
      expect(hero.requiredVariableNames).toEqual(["Weapon"]);
      const scene = collectAssetDependencyMetadata("Scene", {
        actors: [{ classId: "Hero", variables: { weapon: "placed-weapon", trophy: "placed-trophy" } }],
      }, { classes: [{ guid: "hero", classId: "Hero", members: header, requiredVariableNames: hero.requiredVariableNames }] });
      expect(scene.dependencies).toEqual(["hero", "placed-trophy", "placed-weapon"]);
      expect(scene.requiredDependencies).toEqual(["hero", "placed-weapon"]);
    });

    it("stamps the Hard role of a Class variable into saved documents", async () => {
      const bytes = await encodeAssetDocument({ type: "Class", guid: "hero", name: "Hero", version: 1, payload: {
        nodes: [], edges: [], members: [
          { id: "weapon", kind: "variable", name: "Weapon", typeId: "asset", typeClassId: "Model", defaultValue: "sword" },
          { id: "trophy", kind: "variable", name: "Trophy", typeId: "asset", typeClassId: "Model", loading: "soft", defaultValue: "cup" },
        ],
      } });
      const header = readHassetHeader(bytes);
      expect(header.dependencies).toEqual(["cup", "sword"]);
      expect(header.requiredDependencies).toEqual(["sword"]);
      expect(header.requiredVariableNames).toEqual(["Weapon"]);
    });
  });

  it("stamps saved documents with required dependency metadata", async () => {
    const bytes = await encodeAssetDocument({ type: "Font", guid: "font", name: "Font", version: 1, payload: { fallbackGuids: ["fallback"] } });
    expect(readHassetHeader(bytes).requiredDependencies).toEqual(["fallback"]);
  });

  it("keeps command registration and unresolved typed Class identities in catalog metadata", async () => {
    const command = await encodeAssetDocument({ type: "Class", guid: "command", name: "Heal", version: 1, payload: {
      nodes: [{ id: "run", type: "flow.event.commandRun", data: {
        commandName: "heal", description: "Restore health", parameters: [{ name: "amount", type: "int" }],
      } }], edges: [],
    } }, { parentClass: "DebugCommand" });
    const header = readHassetHeader(command);
    expect(header.consoleCommand).toEqual({ name: "heal", description: "Restore health", category: "game", parameters: [{ name: "amount", type: "int" }] });
    const scene = collectAssetDependencyMetadata("Scene", { actors: [{ classId: "CustomActor", components: [] }] });
    expect(scene.requiredClassReferences).toEqual(["CustomActor"]);
    expect(scene.requiredDependencies).toEqual([]); // Registry resolves the symbolic identity using header metadata.
  });

  it.each<[string, Record<string, unknown>]>([
    ["Material", { nodes: [], edges: [], preview: { mesh: "custom", customMeshGuid: "statue" } }],
    ["AnimationGraph3D", { previewModelGuid: "statue", stateMachine: { states: [], transitions: [] } }],
    ["BlendSpace", { previewModelGuid: "statue", samples: [] }],
    ["Skeleton", { modelGuid: "statue", kind: "skin", bones: [] }],
  ])("marks the Model a %s is only previewed on, which nothing has to load", async (type, payload) => {
    const marked = { dependencies: ["statue"], requiredDependencies: [], previewDependencies: ["statue"] };
    expect(readHassetHeader(await encodeAssetDocument({ type, guid: "look", name: "Look", version: 1, payload }))).toMatchObject(marked);
    // An import or a copy passes on what the file listed.
    expect(collectAssetDependencyMetadata(type, payload, { dependencies: ["statue"] })).toMatchObject(marked);
  });

  it("does not mark a previewed Model the game uses too, nor anything where there is no preview", () => {
    const graph = (variables: unknown[]) => collectAssetDependencyMetadata("AnimationGraph3D", {
      previewModelGuid: "statue", variables, stateMachine: { states: [], transitions: [] },
    });
    const held = graph([{ id: "v", name: "Double", typeId: "asset", typeClassId: "Model", defaultValue: "statue", loading: "soft" }]);
    expect(held).toMatchObject({ dependencies: ["statue"], requiredDependencies: [] });
    expect(held.previewDependencies).toBeUndefined();
    expect(collectAssetDependencyMetadata("BlendSpace", { skeletonGuid: "rig", samples: [] }).previewDependencies).toBeUndefined();
  });

  it("requires a Blend Space's Skeleton and every sample's Animation, and a Blend Space Player's Blend Space", () => {
    const blendSpace = collectAssetDependencyMetadata("BlendSpace", {
      skeletonGuid: "rig",
      previewModelGuid: "hero",
      axes: [{ name: "Speed", min: 0, max: 6 }],
      samples: [{ animationGuid: "walk", x: 2 }, { animationGuid: "run", x: 6 }],
    });
    expect(blendSpace.dependencies).toEqual(["hero", "rig", "run", "walk"]);
    // The Preview's Model is for the editor only.
    expect(blendSpace.requiredDependencies).toEqual(["rig", "run", "walk"]);
    const graph = collectAssetDependencyMetadata("AnimationGraph3D", {
      skeletonGuid: "rig",
      variables: [],
      stateMachine: {
        entryStateId: "move",
        states: [{ id: "move", stateGraph: { nodes: [{ id: "bs", type: "anim.pose.blendSpacePlayer", position: { x: 0, y: 0 }, data: { assetGuid: "loco" } }], edges: [] } }],
        transitions: [],
      },
      animationObject: { nodes: [], edges: [] },
    });
    expect(graph.requiredDependencies).toEqual(["loco", "rig"]);
  });

  it("requires every Sprite Animation a Sprite Blend Space places", () => {
    const metadata = collectAssetDependencyMetadata("SpriteBlendSpace", {
      axes: [{ name: "Direction", min: -180, max: 180 }],
      samples: [{ animationGuid: "walk-n", x: 0 }, { animationGuid: "walk-s", x: 180 }],
    });
    expect(metadata.requiredDependencies).toEqual(["walk-n", "walk-s"]);
  });
});

describe("a Data Tree Entry's Data Tree", () => {
  const type = { typeId: "struct", typeClassId: "engine:DataTreeEntry" };
  const ref = (Tree: string) => ({ Tree, Entry: "Weapons/Sword", EntryId: "e-sword" });

  it("is required by a Class variable, a placed value, a pin literal and an entry of another tree, also inside a Structure, Array or Map", () => {
    const definitionFields = (guid: string) => guid === "loadout" ? [{ id: "f-main", name: "Main", ...type }] : undefined;
    const variables = [
      { kind: "variable" as const, id: "single", name: "Single", ...type, defaultValue: ref("single-tree") },
      { kind: "variable" as const, id: "list", name: "List", ...type, container: "array" as const, defaultValue: [ref("list-tree")] },
      { kind: "variable" as const, id: "map", name: "Map", ...type, container: "map" as const, keyTypeId: "string", defaultValue: [{ key: "a", value: ref("map-tree") }] },
      { kind: "variable" as const, id: "nested", name: "Nested", typeId: "struct", typeClassId: "loadout", defaultValue: { "f-main": ref("nested-tree") } },
    ];
    const required = (assetType: string, payload: Record<string, unknown>) =>
      collectAssetDependencyMetadata(assetType, payload, { definitionFields, classes: [{ guid: "hero-class", classId: "Hero", members: variables }] }).requiredDependencies;
    expect(required("Class", { nodes: [], edges: [], members: variables })).toEqual(expect.arrayContaining(["single-tree", "list-tree", "map-tree", "nested-tree"]));
    expect(required("Class", { nodes: [{ id: "n", type: "struct.break", data: { structGuid: type.typeClassId, "default:in": ref("pin-tree"),
      __pins: [{ id: "in", name: "In", direction: "in", kind: "data", type: { kind: "structRef", guid: type.typeClassId } }] } }], edges: [] })).toEqual(["pin-tree"]);
    expect(required("Scene", { actors: [{ id: "a", classId: "Hero", properties: {}, components: [], variables: { single: ref("placed-tree") } }] })).toContain("placed-tree");
    expect(required("DataTree", { kind: "dataTree", defaultDefinitionGuid: null, entries: [
      { id: "bow", parentId: null, name: "Bow", schema: [{ id: "f-ammo", name: "Ammo", ...type }], values: { "f-ammo": ref("ammo-tree") } }] })).toEqual(["ammo-tree"]);
  });

  it("is listed but not required by a Save Game field, as an asset value there, and not looked for inside a Structure", () => {
    const saved = (field: Record<string, unknown>) => {
      const { dependencies, requiredDependencies } = collectAssetDependencyMetadata("SaveGame", { id: "progress", schemaVersion: 1, fields: [{ id: "f", name: "F", ...field }] });
      return [dependencies, requiredDependencies];
    };
    expect(saved({ type: "asset", defaultValue: "saved-tree" })).toEqual([["saved-tree"], []]);
    expect(saved({ type: "struct", structId: type.typeClassId, defaultValue: ref("saved-tree") })).toEqual([["saved-tree"], []]);
    expect(saved({ type: "struct", structId: type.typeClassId, container: "array", defaultValue: [ref("saved-tree")] })).toEqual([["saved-tree"], []]);
    expect(saved({ type: "struct", structId: "loadout", defaultValue: { "f-main": ref("saved-tree") } })).toEqual([["loadout"], []]);
  });
});

describe("sceneComponentAssetGuids", () => {
  const scene = (...components: Array<[classId: string, properties: Record<string, unknown>]>) => ({
    actors: components.map(([classId, properties], index) => createActor(`a${index}`, classId, { components: [{ id: "c", classId, properties }] })),
  });

  it("gives every component's Materials once, by class in the order the Scene viewport reads them, Sprites, Tilemaps and 3D Text included", () => {
    const shown = scene(
      ["Text3DComponent", { materialGuid: "text" }], ["SpriteComponent", { assetGuid: "hero", materialGuid: "ink" }], ["TilemapComponent", { assetGuid: "level", materialGuid: "tiles" }],
      ["2DButtonComponent", { hoveredMaterialGuid: "hover", normalMaterialGuid: "normal" }], ["2DSliderComponent", { trackMaterialGuid: "track", backgroundMaterialGuid: "back" }],
      ["FoliageComponent", { batches: [{ modelGuid: "oak", materialGuid: "leaves" }, { modelGuid: "pine", materialGuid: "leaves" }] }],
      ["LandscapeComponent", { materialGuid: "ground" }], ["MeshComponent", { assetGuid: "rock", materialGuid: "ground" }], ["MeshComponent", { materialGuid: "" }],
    );
    expect(sceneComponentAssetGuids(shown, "Material")).toEqual(["ground", "leaves", "back", "track", "normal", "hover", "ink", "tiles", "text"]);
    expect(sceneComponentAssetGuids(shown, "Model")).toEqual(["rock", "oak", "pine"]);
    expect(sceneComponentAssetGuids(shown, "Sprite")).toEqual(["hero"]);
    expect(sceneComponentAssetGuids(shown, "Tilemap")).toEqual(["level"]);
    expect(sceneComponentAssetGuids(null, "Material")).toEqual([]);
  });

  it("keeps the Textures read another way apart: a Skybox's faces and an area light's emission", () => {
    const shown = scene(
      ["AreaRectLightComponent", { textureGuid: "panel" }], ["SkyboxComponent", { faces: { px: "right", nz: "back" } }],
      ["SpriteComponent", { assetGuid: "texture-sprite:robot" }], ["2DRichTextComponent", { text: "[img=coin size=14]" }], ["2DTextureComponent", { textureGuid: "banner" }],
    );
    expect(sceneComponentAssetGuids(shown, "Texture")).toEqual(["banner", "coin", "robot"]);
    expect(sceneComponentAssetGuids(shown, "SkyboxFace")).toEqual(["right", "back"]);
    expect(sceneComponentAssetGuids(shown, "AreaEmission")).toEqual(["panel"]);
    // The Scene that holds them needs each.
    expect(collectAssetDependencyMetadata("Scene", shown as never).requiredDependencies).toEqual(["back", "banner", "coin", "panel", "right", "robot"]);
  });

  it("finds the Material and the Texture of every part of a 2D control and of a 2D Joystick", () => {
    const named = (classId: string, parts: string[]) => {
      const shown = scene([classId, Object.fromEntries(parts.flatMap((part) => [[`${part}MaterialGuid`, `${part}-material`], [`${part}TextureGuid`, `${part}-texture`]]))]);
      return [sceneComponentAssetGuids(shown, "Material"), sceneComponentAssetGuids(shown, "Texture"), collectAssetDependencyMetadata("Scene", shown as never).requiredDependencies.length];
    };
    expect(named("2DSliderComponent", ["background", "track", "fill", "thumb", "indicator"])).toEqual([
      ["background-material", "track-material", "fill-material", "thumb-material", "indicator-material"],
      ["background-texture", "track-texture", "fill-texture", "thumb-texture", "indicator-texture"], 10]);
    // A script may switch a control off, so its Disabled Material ships with one that is on.
    expect(sceneComponentAssetGuids(scene(["2DCheckboxComponent", { enabled: true, backgroundMaterialGuid: "back", disabledMaterialGuid: "gray" }]), "Material")).toEqual(["back", "gray"]);
    expect(named("2DJoystickComponent", ["background", "joystick"])).toEqual([
      ["background-material", "joystick-material"], ["background-texture", "joystick-texture"], 4]);
  });

  it("names the assets of the Foliage batches that draw: neither those past the 128th nor the Material of one without a Model", () => {
    const batches = Array.from({ length: 130 }, (_value, index) => ({ modelGuid: `model-${index}`, materialGuid: `leaves-${index}` }));
    const long = scene(["FoliageComponent", { batches }]);
    const drawn = batches.slice(0, 128);
    expect(sceneComponentAssetGuids(long, "Model")).toEqual(drawn.map((batch) => batch.modelGuid));
    expect(collectAssetDependencyMetadata("Scene", long as never).requiredDependencies).toEqual(drawn.flatMap((batch) => [batch.modelGuid, batch.materialGuid]).sort());
    const lost = scene(["FoliageComponent", { batches: [{ modelGuid: null, materialGuid: "lost-leaves" }, { modelGuid: "oak", materialGuid: "leaves" }] }]);
    expect(collectAssetDependencyMetadata("Scene", lost as never).requiredDependencies).toEqual(["leaves", "oak"]);
  });
});
