import { describe, expect, it } from "vitest";
import type { SearchEntry, SearchOpenTarget } from "@haptic/assets";
import {
  documentOpenForTarget,
  graphFocusNodeId,
  groupSearchEntries,
  opensScriptMode,
  revealAssetFromTarget,
} from "./search-navigation";

function entry(
  overrides: Pick<SearchEntry, "id" | "kind" | "label" | "target">,
): SearchEntry {
  return {
    keywords: [],
    ...overrides,
  };
}

describe("documentOpenForTarget", () => {
  it("opens Scene and Class assets as documents", () => {
    expect(
      documentOpenForTarget({
        kind: "asset",
        path: "assets/main.scene.hasset",
        guid: "s1",
        assetType: "Scene",
      }),
    ).toEqual({ kind: "scene", path: "assets/main.scene.hasset" });
    expect(
      documentOpenForTarget({
        kind: "asset",
        path: "assets/hero.class.hasset",
        guid: "c1",
        assetType: "Class",
      }),
    ).toEqual({ kind: "graph", path: "assets/hero.class.hasset" });
  });

  it("routes actors to their scene and nodes to their graph", () => {
    expect(
      documentOpenForTarget({
        kind: "scene-actor",
        scenePath: "assets/main.scene.hasset",
        sceneType: "Scene",
        actorId: "actor-1",
      }),
    ).toEqual({ kind: "scene", path: "assets/main.scene.hasset" });
    expect(
      documentOpenForTarget({
        kind: "scene-component",
        scenePath: "assets/hud.layer.hasset",
        sceneType: "SceneLayer",
        actorId: "bar",
        componentId: "fill",
        componentClass: "2DPanelComponent",
      }),
    ).toEqual({ kind: "scene-layer", path: "assets/hud.layer.hasset" });
    expect(
      documentOpenForTarget({
        kind: "graph-node",
        graphPath: "assets/main.class.hasset",
        host: "Class",
        nodeId: "log-1",
      }),
    ).toEqual({ kind: "graph", path: "assets/main.class.hasset" });
  });

  it("opens a Class for its component and a Code asset for its method", () => {
    const graphPath = "assets/Hero.class.hasset", path = "assets/Healer.code.hasset";
    expect(documentOpenForTarget({ kind: "class-component", graphPath, componentId: "blade", componentClass: "MeshComponent" })).toEqual({ kind: "graph", path: graphPath });
    expect(documentOpenForTarget({ kind: "code-method", path, method: "healPlayer" })).toEqual({ kind: "code", path });
  });

  it("opens a Scene's and a Scene Layer's own script in that document's Script mode", () => {
    const member: SearchOpenTarget = { kind: "script-member", graphPath: "assets/main.scene.hasset", host: "Scene", memberId: "speed" };
    const node: SearchOpenTarget = { kind: "graph-node", graphPath: "assets/hud.layer.hasset", host: "SceneLayer", nodeId: "log-1" };
    expect(documentOpenForTarget(member)).toEqual({ kind: "scene", path: "assets/main.scene.hasset" });
    expect(documentOpenForTarget(node)).toEqual({ kind: "scene-layer", path: "assets/hud.layer.hasset" });
    expect([member, node].map(opensScriptMode)).toEqual([true, true]);
    expect(opensScriptMode({ ...node, host: "Class" })).toBe(false);
    // A variable has no node to go to; a function goes to its Input node.
    expect(graphFocusNodeId(member)).toBeNull();
    expect(graphFocusNodeId({ ...member, nodeId: "in" })).toBe("in");
  });

  it("opens settings documents for import and type assets", () => {
    expect(
      documentOpenForTarget({
        kind: "asset",
        path: "assets/hero.hasset",
        guid: "tex-1",
        assetType: "Texture",
      }),
    ).toEqual({ kind: "texture", path: "assets/hero.hasset" });
    expect(
      documentOpenForTarget({
        kind: "asset",
        path: "assets/hero.hasset",
        guid: "mesh-1",
        assetType: "Model",
      }),
    ).toEqual({ kind: "model", path: "assets/hero.hasset" });
    expect(
      documentOpenForTarget({
        kind: "asset",
        path: "assets/hero.skeleton.hasset",
        guid: "skel-1",
        assetType: "Skeleton",
      }),
    ).toEqual({ kind: "skeleton", path: "assets/hero.skeleton.hasset" });
    expect(
      documentOpenForTarget({
        kind: "asset",
        path: "assets/hero_idle.hasset",
        guid: "anim-1",
        assetType: "Animation",
      }),
    ).toEqual({ kind: "animation", path: "assets/hero_idle.hasset" });
    expect(
      documentOpenForTarget({
        kind: "asset",
        path: "assets/jump.hasset",
        guid: "audio-1",
        assetType: "Audio",
      }),
    ).toEqual({ kind: "audio", path: "assets/jump.hasset" });
    expect(
      documentOpenForTarget({
        kind: "asset",
        path: "assets/colors.hasset",
        guid: "enum-1",
        assetType: "Enum",
      }),
    ).toEqual({ kind: "enum", path: "assets/colors.hasset" });
    expect(
      documentOpenForTarget({ kind: "class", classId: "Actor" }),
    ).toEqual({ kind: "content-browser", path: "" });
    expect(
      documentOpenForTarget({
        kind: "class",
        classId: "MyHero",
        path: "assets/hero.class.hasset",
        guid: "c1",
      }),
    ).toEqual({ kind: "graph", path: "assets/hero.class.hasset" });
  });
});

describe("revealAssetFromTarget", () => {
  it("returns the guid and path for Content Browser reveal", () => {
    expect(
      revealAssetFromTarget({
        kind: "asset",
        path: "assets/hero.hasset",
        guid: "tex-1",
        assetType: "Texture",
      }),
    ).toBeNull();
    expect(
      revealAssetFromTarget({
        kind: "asset",
        path: "assets/tools.hasset",
        guid: "tools-1",
        assetType: "EditorUtilityInterface",
      }),
    ).toEqual({ guid: "tools-1", path: "assets/tools.hasset" });
    expect(
      revealAssetFromTarget({
        kind: "class",
        classId: "MyHero",
        path: "assets/my-hero.hasset",
        guid: "class-1",
      }),
    ).toEqual({ guid: "class-1", path: "assets/my-hero.hasset" });
    expect(
      revealAssetFromTarget({
        kind: "scene-actor",
        scenePath: "assets/main.scene.hasset",
        sceneType: "Scene",
        actorId: "actor-1",
      }),
    ).toBeNull();
  });
});

describe("groupSearchEntries", () => {
  it("groups in kind order and drops empty groups", () => {
    const grouped = groupSearchEntries([
      entry({
        id: "class:Actor",
        kind: "class",
        label: "Actor",
        target: { kind: "class", classId: "Actor" },
      }),
      entry({
        id: "asset:s1",
        kind: "asset",
        label: "Main",
        target: {
          kind: "asset",
          path: "assets/main.scene.hasset",
          guid: "s1",
          assetType: "Scene",
        },
      }),
      entry({
        id: "actor:s1:a1",
        kind: "actor",
        label: "Cube",
        target: {
          kind: "scene-actor",
          scenePath: "assets/main.scene.hasset",
          sceneType: "Scene",
          actorId: "a1",
        },
      }),
    ]);
    expect(grouped.map((group) => group.kind)).toEqual([
      "asset",
      "actor",
      "class",
    ]);
    expect(grouped[0]?.entries).toHaveLength(1);
  });
});

