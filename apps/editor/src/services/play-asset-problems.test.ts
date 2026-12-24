import { describe, expect, it } from "vitest";
import type { Diagnostic } from "@haptic/scripting";
import { AssetLoadError, UnreadableAssetError } from "@haptic/assets";
import { PlayAssetPreparationError, playBlockedWording, playFailureDiagnostics, PlaySourceError } from "./play-asset-problems";

const row = (code: string): Diagnostic => ({ severity: "error", code, message: code, assetGuid: "assets/Arena.hasset", graphId: "scene:assets/Arena.hasset" });

describe("playBlockedWording", () => {
  const compile = row("type.mismatch");
  const content = row("timeline.event_name_collision");
  const warning: Diagnostic = { ...row("enum.missing_member"), severity: "warning" };

  it("names compile errors, content errors or both, by which rows stop Play", () => {
    expect(playBlockedWording([compile, warning], [warning]).title).toBe("Compile Errors");
    expect(playBlockedWording([content, warning], [content, warning])).toMatchObject({
      title: "Content Errors",
      description: "Fix these problems in the game's Scenes, Timeline Clips, Behaviour Trees or values before Play, or play anyway. Choose a row to go to it.",
      simulationLog: "Simulation could not start because the project has content errors.",
    });
    expect(playBlockedWording([compile, content], [content]).title).toBe("Compile and Content Errors");
  });

  it("counts only the errors that stop Play, so a wire to a missing pin beside content errors names content errors", () => {
    const missingPin = row("ref.missing_pin");
    expect(playBlockedWording([missingPin, content], [content]).title).toBe("Content Errors");
    expect(playBlockedWording([missingPin, compile], []).title).toBe("Compile Errors");
  });
});

describe("playFailureDiagnostics", () => {
  const hero = { header: { guid: "hero" }, path: "assets/Hero.hasset" };
  const registry = {
    getByGuid: (guid: string) => guid === "hero" ? hero : guid === "unread" ? { header: { guid }, path: "assets/Unread.hasset", placeholder: true } : undefined,
    getByPath: (path: string) => path === hero.path ? hero : undefined,
  } as never;
  const places = (error: unknown) => playFailureDiagnostics(error, registry).map(({ assetGuid, nodeId }) => [assetGuid, nodeId]);
  const wrapped = (cause: unknown) => new PlayAssetPreparationError("Asset preparation for Play failed.", { assets: "Main", reason: "It failed.", cause });

  it("leads to the nodes or the asset the first cause names, each once", () => {
    expect(places(wrapped(new PlaySourceError("Not trusted.", [{ assetGuid: "hero", nodeId: "a" }, { assetGuid: "hero", nodeId: "b" }, { assetGuid: "hero", nodeId: "a" }]))))
      .toEqual([["hero", "a"], ["hero", "b"]]);
    expect(places(wrapped(new AssetLoadError("load", "hero", "Play", "The file is damaged.")))).toEqual([["hero", undefined]]);
    expect(places(wrapped(new Error("Reading failed.", { cause: new UnreadableAssetError(hero.path, "it is empty") })))).toEqual([[hero.path, undefined]]);
  });

  it("leaves an on-demand load's report one row, however many nodes the refusal is about", () => {
    expect(wrapped(new PlaySourceError("Not trusted.", [{ assetGuid: "hero", nodeId: "a" }, { assetGuid: "hero", nodeId: "b" }])).diagnostics).toEqual([]);
  });

  it("offers nothing for a failure in no asset of the project", () => {
    expect(places(wrapped(new Error("Storage is gone.")))).toEqual([]);
    expect(places(new AssetLoadError("load", "deleted", "Play", "The file is gone."))).toEqual([]);
    // An asset whose file the editor cannot read has no document to open.
    expect(places(new AssetLoadError("load", "unread", "Play", "The file is damaged."))).toEqual([]);
    expect(places("stopped")).toEqual([]);
  });
});
