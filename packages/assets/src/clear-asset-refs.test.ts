import { describe, expect, it } from "vitest";
import { createEmptyProject, createSceneStreamingActor, normalizeDataTreeEntryRef } from "@haptic/core";
import {
  clearDeletedAssetRefs,
  clearDeletedRefsFromProjectSettings,
  fallbackParentClass,
} from "./clear-asset-refs";

const deleted = new Set(["tex-1", "hud-1"]);

describe("clearDeletedAssetRefs", () => {
  it("replaces an exact deleted guid string with null", () => {
    expect(clearDeletedAssetRefs("tex-1", deleted)).toEqual({
      value: null,
      changed: true,
    });
  });

  it("leaves unrelated strings unchanged", () => {
    expect(clearDeletedAssetRefs("tex-2", deleted)).toEqual({
      value: "tex-2",
      changed: false,
    });
    expect(clearDeletedAssetRefs("Hero", deleted)).toEqual({
      value: "Hero",
      changed: false,
    });
  });

  it("clears a Sprite made from a deleted Texture", () => {
    expect(clearDeletedAssetRefs({ assetGuid: "texture-sprite:tex-1", other: "texture-sprite:tex-2" }, deleted)).toEqual({
      value: { assetGuid: null, other: "texture-sprite:tex-2" },
      changed: true,
    });
  });

  it("clears a deleted Scene's name and label from the Scene Streaming actors that loaded it", () => {
    const scene = { actors: [createSceneStreamingActor("a", "sub-1", "Sub"), createSceneStreamingActor("b", "sub-2", "Kept")] };
    const { value } = clearDeletedAssetRefs(scene, new Set(["sub-1"]));
    expect(value.actors[0]!.components.map((component) => component.properties)).toEqual([
      expect.objectContaining({ sceneGuid: "", sceneName: "" }),
      expect.objectContaining({ text: "Unassigned Scene" }),
    ]);
    expect(value.actors[1]).toBe(scene.actors[1]);
  });

  it("does not substring-replace a guid inside other text", () => {
    expect(clearDeletedAssetRefs("prefix-tex-1-suffix", deleted)).toEqual({
      value: "prefix-tex-1-suffix",
      changed: false,
    });
  });

  it("drops deleted guids from string arrays instead of inserting null", () => {
    expect(clearDeletedAssetRefs(["keep", "tex-1", "also"], deleted)).toEqual({
      value: ["keep", "also"],
      changed: true,
    });
  });

  it("empties a deleted asset's entry of an Array variable in its place, so later entries keep their index", () => {
    const entries = ["keep", "tex-1", "also"];
    const emptied = ["keep", null, "also"];
    const document = (values: unknown[]) => ({
      members: [
        { id: "icons", kind: "variable", typeId: "asset", container: "array", defaultValue: values },
        { id: "sets", kind: "variable", typeId: "struct", container: "array", defaultValue: [{ Icons: values }] },
      ],
      classDefaults: { inherited: values },
      actors: [{ id: "hero", variables: { icons: values }, components: [{ id: "badge", variables: { icons: values } }] }],
    });
    expect(clearDeletedAssetRefs({ ...document(entries), dependencies: entries }, deleted)).toEqual({
      value: { ...document(emptied), dependencies: ["keep", "also"] },
      changed: true,
    });
  });

  it("clears nested scene-like guid fields and reports changed", () => {
    const payload = {
      actors: [
        {
          classId: "Hero",
          components: [
            {
              properties: {
                assetGuid: "tex-1",
                materialGuid: "mat-keep",
                name: "Body",
              },
            },
          ],
        },
      ],
      settings: { environmentTextureGuid: "tex-1" },
    };
    expect(clearDeletedAssetRefs(payload, deleted)).toEqual({
      value: {
        actors: [
          {
            classId: "Hero",
            components: [
              {
                properties: {
                  assetGuid: null,
                  materialGuid: "mat-keep",
                  name: "Body",
                },
              },
            ],
          },
        ],
        settings: { environmentTextureGuid: null },
      },
      changed: true,
    });
  });

  it("returns the same object when nothing matches", () => {
    const payload = { textureGuid: "tex-2", frames: ["idle"] };
    const result = clearDeletedAssetRefs(payload, deleted);
    expect(result.changed).toBe(false);
    expect(result.value).toBe(payload);
  });

  it("removes a deleted Tileset from a Tilemap as Remove Tileset does, clearing its painted cells and keeping the others'", () => {
    const map = {
      chunkSize: 2,
      tilesets: [{ guid: "tex-1", firstGid: 1, tileCount: 4 }, { guid: "rocks", firstGid: 5, tileCount: 4 }],
      layers: [{ id: "ground", chunks: [{ cx: 0, cy: 0, tiles: [1, 4, 5, 0] }, { cx: 1, cy: 0, tiles: [2, 0, 0, 0] }] }],
    };
    expect(clearDeletedAssetRefs(map, deleted)).toEqual({
      value: {
        chunkSize: 2,
        tilesets: [{ guid: "rocks", firstGid: 5, tileCount: 4 }],
        // A chunk left with no painted cell is dropped, as Remove Tileset drops it.
        layers: [{ id: "ground", chunks: [{ cx: 0, cy: 0, tiles: [0, 0, 5, 0] }] }],
      },
      changed: true,
    });
  });

  it("leaves an actor classId when that class was deleted", () => {
    const payload = { actors: [{ classId: "HeroGame" }] };
    expect(
      clearDeletedAssetRefs(payload, new Set(), new Set(["HeroGame"])),
    ).toEqual({ value: payload, changed: false });
  });
});

describe("clearDeletedRefsFromProjectSettings", () => {
  it("nulls startup scene, mixer, and default font guids", () => {
    const settings = {
      ...createEmptyProject("Demo").settings,
      startupSceneGuid: "scene-1",
      gameInstanceClass: "KeepGame",
      editorUtilityObjects: ["KeepTools"],
      fonts: {
        ...createEmptyProject("Demo").settings.fonts,
        defaultFontGuid: "font-1",
      },
      audio: {
        ...createEmptyProject("Demo").settings.audio,
        audioMixerGuid: "mix-1",
      },
    };
    const result = clearDeletedRefsFromProjectSettings(
      settings,
      new Set(["scene-1", "font-1", "mix-1"]),
      new Set(),
    );
    expect(result.changed).toBe(true);
    expect(result.value.startupSceneGuid).toBeNull();
    expect(result.value.fonts.defaultFontGuid).toBeNull();
    expect(result.value.audio.audioMixerGuid).toBeNull();
    expect(result.value.gameInstanceClass).toBe("KeepGame");
  });

  it("clears gameInstanceClass and editor utility names for deleted classes", () => {
    const settings = {
      ...createEmptyProject("Demo").settings,
      startupSceneGuid: "scene-keep",
      gameInstanceClass: "HeroGame",
      editorUtilityObjects: ["HeroTools", "KeepTools"],
    };
    const result = clearDeletedRefsFromProjectSettings(
      settings,
      new Set(),
      new Set(["HeroGame", "HeroTools"]),
    );
    expect(result.changed).toBe(true);
    expect(result.value.gameInstanceClass).toBeNull();
    expect(result.value.editorUtilityObjects).toEqual(["KeepTools"]);
    expect(result.value.startupSceneGuid).toBe("scene-keep");
  });
});

it("empties a Data Tree Entry variable with its deleted tree, and touches nothing but the asset in records a project named Tree and Entry", () => {
  const value = { Tree: "hud-1", Entry: "Weapons/Sword", EntryId: "e-sword" };
  const kept = { ...value, Tree: "other" };
  const graph = { members: [{ id: "a", kind: "variable", container: "array", typeId: "struct", typeClassId: "engine:DataTreeEntry", defaultValue: [value, kept] }] };
  const cleared = clearDeletedAssetRefs(graph, deleted).value.members[0]!.defaultValue;
  expect(cleared.map(normalizeDataTreeEntryRef)).toEqual([{ Tree: "", Entry: "" }, kept]);
  // A Timeline event's values by input name, a Behaviour Tree node's properties and an Actor Switcher's defaults.
  const own = { Tree: "hud-1", Entry: "Intro", Count: 3 };
  const scene = {
    timelineClips: [{ eventTracks: [{ inputs: [{ name: "Tree", typeId: "asset" }, { name: "Entry", typeId: "string" }, { name: "Count", typeId: "int" }], keys: [{ id: "k", values: own }] }] }],
    nodes: [{ id: "n", properties: own }], sceneLayerActors: [{ classId: "Card", defaults: own }],
  };
  const left = { Tree: null, Entry: "Intro", Count: 3 };
  const next = clearDeletedAssetRefs(scene, deleted).value;
  expect([next.timelineClips[0]!.eventTracks[0]!.keys[0]!.values, next.nodes[0]!.properties, next.sceneLayerActors[0]!.defaults]).toEqual([left, left, left]);
});

describe("fallbackParentClass", () => {
  const parents = new Map<string, string | null>([["Base", "Actor"], ["Mid", "Base"]]);
  it.each([
    ["a child of a deleted Actor Class goes to that Class's parent", "Base", ["Base"], "Actor"],
    ["past every deleted ancestor", "Mid", ["Base", "Mid"], "Actor"],
    ["a parent that is not deleted stays", "Hero", ["Base"], "Hero"],
    ["Object when the deleted Class's parent is not known", "Ghost", ["Ghost"], "Object"],
  ])("%s", (_name, parent, deleted, expected) => {
    expect(fallbackParentClass(parent, new Set(deleted), (id) => parents.get(id))).toBe(expected);
  });
});
