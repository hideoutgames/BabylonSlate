import { describe, expect, it } from "vitest";
import { ASSET_TYPES } from "./asset-catalog";
import { isEditorOnlyAssetType } from "./editor-only";
import {
  ASSET_DOCUMENT_KINDS,
  CONTENT_BROWSER_ID,
  assetTypeForDocumentKind,
  assetTypeLabel,
  extensionAssetType,
  isExtensionAssetType,
  isExtensionDocumentKind,
  isExtensionGraphAssetType,
  createDocumentRef,
  createEmptyLayouts,
  documentId,
  documentKindForAssetType,
  documentKindLabel,
  isAssetDocumentKind,
  isSceneWorkspaceKind,
  labelFromPath,
  parseDocumentId,
} from "./document";

describe("P9 document kinds", () => {
  it("opens Material assets as Material documents", () => {
    expect(documentKindForAssetType("Material")).toBe("material");
    expect(documentKindForAssetType("MaterialFunction")).toBe(
      "material-function",
    );
  });

  it("saves a Material document under the canonical header type", () => {
    expect(assetTypeForDocumentKind("material")).toBe("Material");
    expect(assetTypeForDocumentKind("material-function")).toBe(
      "MaterialFunction",
    );
  });

  it("strips material file suffixes from tab labels", () => {
    expect(labelFromPath("assets/Rock.material.hasset")).toBe("Rock");
    expect(labelFromPath("assets/Tint.matfunc.hasset")).toBe("Tint");
    expect(labelFromPath("assets/rock_wall.matinst.hasset")).toBe("rock_wall");
    expect(labelFromPath("assets/Depth.rendertarget.hasset")).toBe("Depth");
    expect(labelFromPath("assets/Depth Image.rendertargettexture.hasset")).toBe("Depth Image");
  });

  it("restores Data Definition and Data Tree document identities, labelled with the asset name", () => {
    for (const [type, kind, path, label] of [
      ["DataDefinition", "data-definition", "assets/Iron Sword.datadefinition.hasset", "Iron Sword"],
      ["DataTree", "data-tree", "assets/Weapons.datatree.hasset", "Weapons"],
    ] as const) {
      const mapped = documentKindForAssetType(type)!;
      const ref = createDocumentRef(mapped, path);
      expect(parseDocumentId(documentId(ref))).toEqual({ kind, path });
      expect(ref.label).toBe(label);
      expect(assetTypeForDocumentKind(mapped)).toBe(type);
    }
  });

  it("opens SceneLayer as its own 2D overlay document kind", () => {
    expect(documentKindForAssetType("SceneLayer")).toBe("scene-layer");
    expect(assetTypeForDocumentKind("scene-layer")).toBe("SceneLayer");
    expect(documentKindLabel("scene-layer")).toBe("Scene Layer");
    expect(isAssetDocumentKind("scene-layer")).toBe(true);
    expect(isSceneWorkspaceKind("scene")).toBe(true);
    expect(isSceneWorkspaceKind("scene-layer")).toBe(true);
    expect(isSceneWorkspaceKind("graph")).toBe(false);
    expect(labelFromPath("assets/hud.scenelayer.hasset")).toBe("hud");
    expect(
      createDocumentRef("scene-layer", "assets/hud.scenelayer.hasset", {
        name: "HUD",
      }).label,
    ).toBe("hud");
  });

  it("maps Sprite / AnimationGraph kinds", () => {
    expect(documentKindForAssetType("AnimationGraph3D")).toBe("anim-graph-3d");
    expect(documentKindForAssetType("AnimationGraph2D")).toBe("anim-graph-2d");
    expect(documentKindForAssetType("AnimationGraph")).toBeNull();
    expect(assetTypeForDocumentKind("anim-graph-2d")).toBe("AnimationGraph2D");
    expect(documentKindLabel("anim-graph-3d")).toBe("3D Animation Graph");
    expect(documentKindForAssetType("BehaviourTree")).toBe("behaviour-tree");
    expect(documentKindForAssetType("Blackboard")).toBe("blackboard");
    expect(documentKindForAssetType("SaveGame")).toBe("save-game");
    expect(assetTypeForDocumentKind("save-game")).toBe("SaveGame");
    expect(documentKindLabel("save-game")).toBe("Save Game");
    expect(labelFromPath("assets/PlayerProgress.savegame.hasset")).toBe("PlayerProgress");
    expect(assetTypeForDocumentKind("behaviour-tree")).toBe("BehaviourTree");
    expect(assetTypeForDocumentKind("blackboard")).toBe("Blackboard");
    expect(isAssetDocumentKind("font")).toBe(true);
    expect(isAssetDocumentKind("content-browser")).toBe(false);
  });

  it("labels a recorded trace with when it was recorded", () => {
    const at = new Date(2026, 5, 4, 9, 7, 5);
    const label = labelFromPath(`derived/project/traces/trace-${at.getTime()}-2070-31.htrace`);
    expect(label).toMatch(/^Trace .*0?9.07.05/);
    expect(labelFromPath("derived/project/traces/boss-fight.htrace")).toBe("boss-fight");
  });

  it("strips Behaviour Tree and Blackboard file suffixes from tab labels", () => {
    expect(labelFromPath("assets/enemy.bt.hasset")).toBe("enemy");
    expect(labelFromPath("assets/enemy.blackboard.hasset")).toBe("enemy");
  });

  it("opens Tileset and Tilemap as their own document kinds", () => {
    expect(documentKindForAssetType("Tileset")).toBe("tileset");
    expect(documentKindForAssetType("Tilemap")).toBe("tilemap");
    expect(assetTypeForDocumentKind("tileset")).toBe("Tileset");
    expect(assetTypeForDocumentKind("tilemap")).toBe("Tilemap");
    expect(documentKindLabel("tileset")).toBe("Tileset");
    expect(documentKindLabel("tilemap")).toBe("Tilemap");
    expect(isAssetDocumentKind("tileset")).toBe(true);
    expect(isAssetDocumentKind("tilemap")).toBe(true);
    expect(labelFromPath("assets/ground.tileset.hasset")).toBe("ground");
    expect(labelFromPath("assets/overworld.tilemap.hasset")).toBe("overworld");
    expect(
      createDocumentRef("tileset", "assets/ground.tileset.hasset", {
        name: "Ground",
      }).label,
    ).toBe("ground");
  });

  it("opens Sprite Animation as its own document kind", () => {
    expect(documentKindForAssetType("SpriteAnimation")).toBe("sprite-animation");
    expect(assetTypeForDocumentKind("sprite-animation")).toBe("SpriteAnimation");
    expect(documentKindLabel("sprite-animation")).toBe("Sprite Animation");
    expect(isAssetDocumentKind("sprite-animation")).toBe(true);
    expect(labelFromPath("assets/walk.spriteanim.hasset")).toBe("walk");
    expect(
      createDocumentRef("sprite-animation", "assets/walk.spriteanim.hasset", {
        name: "Walk",
      }).label,
    ).toBe("walk");
  });

  it("opens a Blend Space as its own document kind, and labels animation suffixes without them", () => {
    expect(documentKindForAssetType("BlendSpace")).toBe("blend-space");
    expect(assetTypeForDocumentKind("blend-space")).toBe("BlendSpace");
    expect(documentKindLabel("blend-space")).toBe("Blend Space");
    expect(labelFromPath("assets/hero_locomotion.blendspace.hasset")).toBe("hero_locomotion");
    expect(labelFromPath("assets/loco.anim3d.hasset")).toBe("loco");
    expect(labelFromPath("assets/robot.anim2d.hasset")).toBe("robot");
    expect(createDocumentRef("blend-space", "assets/walk_run.blendspace.hasset", { name: "Walk Run" }).label).toBe("walk_run");
    expect(documentKindForAssetType("SpriteBlendSpace")).toBe("sprite-blend-space");
    expect(assetTypeForDocumentKind("sprite-blend-space")).toBe("SpriteBlendSpace");
    expect(labelFromPath("assets/soldier_walk.spriteblend.hasset")).toBe("soldier_walk");
    expect(documentKindLabel("sprite-blend-space")).toBe("Sprite Blend Space");
  });

  // The label is the contract here: it is the text people read on Content Browser tiles, Search Project rows, pickers and
  // messages, and a multi-word header type shown as its raw id ("SceneLayer") is the bug this guards against.
  it("names every built-in asset type in Title Case words, never by its multi-word header id", () => {
    for (const type of ASSET_TYPES) {
      const label = assetTypeLabel(type);
      expect(label, type).toMatch(/^(?:[0-9]+D|[A-Z][a-z]*)(?: (?:[0-9]+D|[A-Z][a-z]*))*$/);
      if (/[a-z0-9][A-Z]|[a-z][0-9]/.test(type)) expect(label, type).not.toBe(type);
    }
  });

  it("names an extension asset type by its declared title, and only without one by its kind", () => {
    const type = extensionAssetType("weather", "preset");
    expect(assetTypeLabel(type, "Weather Preset")).toBe("Weather Preset");
    expect(assetTypeLabel(type)).toBe("Extension Asset");
    expect(assetTypeLabel(extensionAssetType("weather", "zone", true))).toBe("Extension Graph");
    expect(assetTypeLabel("SomethingNewer")).toBe("SomethingNewer");
  });

  it("parses document ids and labels compound suffixes", () => {
    expect(labelFromPath("assets/player_hud.scenelayer.hasset")).toBe("player_hud");
    expect(labelFromPath("assets/move_input.inputaction.hasset")).toBe("move_input");
  });
});

describe("Class and settings documents", () => {
  it("opens Class as the graph workspace, labelled with the asset name alone", () => {
    expect(documentKindForAssetType("Class")).toBe("graph");
    expect(assetTypeForDocumentKind("graph")).toBe("Class");
    expect(documentKindLabel("graph")).toBe("Class");
    expect(labelFromPath("assets/hero.class.hasset")).toBe("hero");
    expect(
      createDocumentRef("graph", "assets/hero.class.hasset", { name: "Hero" })
        .label,
    ).toBe("hero");
  });

  it("opens Model as a DockView document", () => {
    expect(documentKindForAssetType("Model")).toBe("model");
    expect(assetTypeForDocumentKind("model")).toBe("Model");
    expect(documentKindLabel("model")).toBe("Model");
    expect(isAssetDocumentKind("model")).toBe(true);
    expect(parseDocumentId("model:assets/hero.hasset")).toEqual({
      kind: "model",
      path: "assets/hero.hasset",
    });
    expect(
      createDocumentRef("model", "assets/hero.hasset", { name: "Hero" }).label,
    ).toBe("hero");
  });

  it("opens Skeleton and Animation as DockView documents", () => {
    expect(documentKindForAssetType("Skeleton")).toBe("skeleton");
    expect(assetTypeForDocumentKind("skeleton")).toBe("Skeleton");
    expect(documentKindLabel("skeleton")).toBe("Skeleton");
    expect(isAssetDocumentKind("skeleton")).toBe(true);
    expect(
      createDocumentRef("skeleton", "assets/hero_Skeleton.hasset", {
        name: "Hero",
      }).label,
    ).toBe("hero_Skeleton");
    expect(documentKindForAssetType("Animation")).toBe("animation");
    expect(assetTypeForDocumentKind("animation")).toBe("Animation");
    expect(documentKindLabel("animation")).toBe("Animation");
    expect(isAssetDocumentKind("animation")).toBe(true);
    expect(
      createDocumentRef("animation", "assets/hero_idle.hasset", {
        name: "Hero_Idle",
      }).label,
    ).toBe("hero_idle");
  });

  it("opens imported Audio as a DockView document", () => {
    expect(documentKindForAssetType("Audio")).toBe("audio");
    expect(assetTypeForDocumentKind("audio")).toBe("Audio");
    expect(documentKindLabel("audio")).toBe("Audio");
    expect(isAssetDocumentKind("audio")).toBe(true);
    expect(labelFromPath("assets/jump.hasset")).toBe("jump");
    expect(
      createDocumentRef("audio", "assets/jump.hasset", { name: "Jump" }).label,
    ).toBe("jump");
  });

  it("opens imported Textures as a DockView document", () => {
    expect(documentKindForAssetType("Texture")).toBe("texture");
    expect(assetTypeForDocumentKind("texture")).toBe("Texture");
    expect(documentKindLabel("texture")).toBe("Texture");
    expect(
      createDocumentRef("texture", "assets/grass.hasset", { name: "Grass" }).label,
    ).toBe("grass");
  });

  it("opens Enum, Structure, and ScriptInterface as their own document kinds", () => {
    expect(documentKindForAssetType("Enum")).toBe("enum");
    expect(documentKindForAssetType("Structure")).toBe("structure");
    expect(documentKindForAssetType("ScriptInterface")).toBe("script-interface");
    expect(assetTypeForDocumentKind("enum")).toBe("Enum");
    expect(assetTypeForDocumentKind("structure")).toBe("Structure");
    expect(assetTypeForDocumentKind("script-interface")).toBe("ScriptInterface");
    expect(documentKindLabel("enum")).toBe("Enum");
    expect(documentKindLabel("structure")).toBe("Structure");
    expect(documentKindLabel("script-interface")).toBe("Script Interface");
    expect(
      createDocumentRef("enum", "assets/colors.hasset", { name: "Colors" })
        .label,
    ).toBe("colors");
    expect(
      createDocumentRef("script-interface", "assets/hit.hasset", {
        name: "Hit",
      }).label,
    ).toBe("hit");
  });

  it("opens a Global Event as its own document kind, named from its .globalevent.hasset file", () => {
    expect(documentKindForAssetType("GlobalEvent")).toBe("global-event");
    expect(assetTypeForDocumentKind("global-event")).toBe("GlobalEvent");
    expect(documentKindLabel("global-event")).toBe("Global Event");
    // The kind is appended after Code, so the engine Asset Type enum keeps every earlier index.
    expect(ASSET_DOCUMENT_KINDS.indexOf("global-event")).toBe(ASSET_DOCUMENT_KINDS.length - 1);
    expect(ASSET_DOCUMENT_KINDS.indexOf("code")).toBe(ASSET_DOCUMENT_KINDS.length - 2);
    expect(createDocumentRef("global-event", "assets/score_changed.globalevent.hasset").label).toBe("score_changed");
  });

  it("opens AudioMixer, AudioChannel, and SoundAttenuation as DockView documents", () => {
    expect(documentKindForAssetType("AudioMixer")).toBe("audio-mixer");
    expect(documentKindForAssetType("AudioChannel")).toBe("audio-channel");
    expect(documentKindForAssetType("SoundAttenuation")).toBe(
      "sound-attenuation",
    );
    expect(assetTypeForDocumentKind("audio-mixer")).toBe("AudioMixer");
    expect(assetTypeForDocumentKind("audio-channel")).toBe("AudioChannel");
    expect(assetTypeForDocumentKind("sound-attenuation")).toBe(
      "SoundAttenuation",
    );
    expect(documentKindLabel("audio-mixer")).toBe("Audio Mixer");
    expect(documentKindLabel("audio-channel")).toBe("Audio Channel");
    expect(documentKindLabel("sound-attenuation")).toBe("Sound Attenuation");
    expect(isAssetDocumentKind("audio-mixer")).toBe(true);
    expect(labelFromPath("assets/master.mixer.hasset")).toBe("master");
    expect(labelFromPath("assets/sfx.channel.hasset")).toBe("sfx");
    expect(labelFromPath("assets/near.atten.hasset")).toBe("near");
    expect(
      createDocumentRef("audio-mixer", "assets/master.mixer.hasset", {
        name: "Master",
      }).label,
    ).toBe("master");
  });

  it("opens ParticleEmitter and ParticleSystem as DockView documents", () => {
    expect(documentKindForAssetType("ParticleEmitter")).toBe("particle-emitter");
    expect(documentKindForAssetType("ParticleSystem")).toBe("particle-system");
    expect(assetTypeForDocumentKind("particle-emitter")).toBe("ParticleEmitter");
    expect(assetTypeForDocumentKind("particle-system")).toBe("ParticleSystem");
    expect(documentKindLabel("particle-emitter")).toBe("Basic Particle Emitter");
    expect(documentKindLabel("particle-system")).toBe("Particle System");
    expect(isAssetDocumentKind("particle-emitter")).toBe(true);
    expect(labelFromPath("assets/sparks.emitter.hasset")).toBe("sparks");
    expect(labelFromPath("assets/fire.particles.hasset")).toBe("fire");
    expect(
      createDocumentRef("particle-system", "assets/fire.particles.hasset", {
        name: "Fire",
      }).label,
    ).toBe("fire");
  });

  it("opens ParticleGraph as its own DockView document kind", () => {
    expect(documentKindForAssetType("ParticleGraph")).toBe("particle-graph");
    expect(assetTypeForDocumentKind("particle-graph")).toBe("ParticleGraph");
    expect(documentKindLabel("particle-graph")).toBe("Particle Graph");
    expect(isAssetDocumentKind("particle-graph")).toBe(true);
    expect(labelFromPath("assets/embers.particlegraph.hasset")).toBe("embers");
    expect(
      createDocumentRef("particle-graph", "assets/embers.particlegraph.hasset", {
        name: "Embers",
      }).label,
    ).toBe("embers");
  });

  it("opens SkyboxCreator as its own DockView document kind", () => {
    expect(documentKindForAssetType("SkyboxCreator")).toBe("skybox-creator");
    expect(assetTypeForDocumentKind("skybox-creator")).toBe("SkyboxCreator");
    expect(documentKindLabel("skybox-creator")).toBe("Skybox Creator");
    expect(isAssetDocumentKind("skybox-creator")).toBe(true);
    expect(labelFromPath("assets/day.skyboxcreator.hasset")).toBe("day");
    expect(
      createDocumentRef("skybox-creator", "assets/day.skyboxcreator.hasset", {
        name: "Day",
      }).label,
    ).toBe("day");
  });

  it("opens every extension-declared asset type as the one extension asset kind, never offered to Find Assets", () => {
    const type = extensionAssetType("weather", "preset");
    expect(type).toBe("extension.weather.preset");
    expect(isExtensionAssetType(type)).toBe(true);
    expect(isExtensionAssetType("Material")).toBe(false);
    expect(documentKindForAssetType(type)).toBe("extension-asset");
    expect(documentKindLabel("extension-asset")).toBe("Extension Asset");
    expect(ASSET_TYPES).not.toContain(assetTypeForDocumentKind("extension-asset"));
    // Gameplay ones ship inside their extension's library data, so no file is ever packed.
    expect(isEditorOnlyAssetType(type)).toBe(true);
  });

  it("opens an extension asset type that declares a graph as the extension graph kind", () => {
    const type = extensionAssetType("dialogue-guid", "dialogue", true);
    expect(type).toBe("extension.dialogue-guid.dialogue.graph");
    expect(isExtensionGraphAssetType(type)).toBe(true);
    expect(isExtensionGraphAssetType(extensionAssetType("dialogue-guid", "dialogue"))).toBe(false);
    expect(isExtensionGraphAssetType("Graph.graph")).toBe(false);
    expect(documentKindForAssetType(type)).toBe("extension-graph");
    expect(documentKindForAssetType(extensionAssetType("dialogue-guid", "speaker"))).toBe("extension-asset");
    expect(documentKindLabel("extension-graph")).toBe("Extension Graph");
    expect(isExtensionDocumentKind("extension-graph")).toBe(true);
    expect(isExtensionDocumentKind("extension-asset")).toBe(true);
    expect(isExtensionDocumentKind("graph")).toBe(false);
    expect(ASSET_TYPES).not.toContain(assetTypeForDocumentKind("extension-graph"));
    expect(isEditorOnlyAssetType(type)).toBe(true);
  });

  it("labels a Water document, which carries no name, from its file stem", () => {
    expect(createDocumentRef("water", "assets/ocean.water.hasset", {}).label).toBe("ocean");
  });

  it("opens Trace as a derived-data document kind", () => {
    expect(documentKindForAssetType("Trace")).toBe("trace");
    expect(assetTypeForDocumentKind("trace")).toBe("Trace");
    expect(documentKindLabel("trace")).toBe("Trace");
    expect(isAssetDocumentKind("trace")).toBe(true);
    expect(labelFromPath("derived/proj/traces/session-1.htrace")).toBe(
      "session-1",
    );
    expect(
      createDocumentRef("trace", "derived/proj/traces/session-1.htrace", {
        name: "session-1",
      }).label,
    ).toBe("session-1");
  });

  it("opens PluginSettings as its own document kind", () => {
    expect(documentKindForAssetType("PluginSettings")).toBe("plugin-settings");
    expect(assetTypeForDocumentKind("plugin-settings")).toBe("PluginSettings");
    expect(documentKindLabel("plugin-settings")).toBe("Plugin Settings");
    expect(isAssetDocumentKind("plugin-settings")).toBe(true);
    expect(
      parseDocumentId("plugin-settings:plugins/pack/pack.plugin.hasset"),
    ).toEqual({
      kind: "plugin-settings",
      path: "plugins/pack/pack.plugin.hasset",
    });
    expect(labelFromPath("plugins/pack/pack.plugin.hasset")).toBe("pack");
    expect(
      createDocumentRef(
        "plugin-settings",
        "plugins/pack/pack.plugin.hasset",
        { name: "Ignored", displayName: " Pack Plus " },
      ).label,
    ).toBe("Pack Plus");
    // Without a Display Name it is titled by its file, as the header falls back to it.
    expect(createDocumentRef("plugin-settings", "plugins/pack/pack.plugin.hasset", { name: "Pack" }).label).toBe("pack");
  });
});

describe("document ids and layouts", () => {
  it("namespaces asset document ids by kind and path", () => {
    expect(
      documentId({ kind: "scene", path: "assets/main.scene.hasset" }),
    ).toBe("scene:assets/main.scene.hasset");
    expect(parseDocumentId("not-an-id")).toBeNull();
    expect(parseDocumentId(CONTENT_BROWSER_ID)).toEqual({
      kind: "content-browser",
      path: "",
    });
  });

  it("gives a Text Editor tab a session id that never parses back for restore", () => {
    const id = documentId({ kind: "text-editor", path: "graph:assets/a.hasset#node:n1:formula" });
    expect(id).toBe("text-editor:graph:assets/a.hasset#node:n1:formula");
    expect(parseDocumentId(id)).toBeNull();
  });

  it("starts with empty layouts", () => {
    expect(createEmptyLayouts()).toEqual({
      documents: {},
      tabOrder: [],
      activeDocumentId: null,
      showPluginContent: false,
    });
  });

  it("labels a scene tab from the file stem when payload name is still Main", () => {
    expect(
      createDocumentRef("scene", "assets/Level2.scene.hasset", {
        name: "Main",
      }).label,
    ).toBe("Level2");
  });
});


it("labels tabs with the asset name exactly as named: no type suffix, no capitalisation", () => {
  expect(labelFromPath("assets/Jump.inputaction.hasset")).toBe("Jump");
  expect(labelFromPath("assets/CameraMove.inputaxis.hasset")).toBe("CameraMove");
  expect(labelFromPath("assets/main.scene.hasset")).toBe("main");
  expect(labelFromPath("assets/rock wall_2.material.hasset")).toBe("rock wall_2");
  expect(createDocumentRef("scene", "assets/main.scene.hasset", { name: "Main" }).label).toBe("main");
  expect(createDocumentRef("graph", "assets/hero.class.hasset", { name: "hero" }).label).toBe("hero");
});
