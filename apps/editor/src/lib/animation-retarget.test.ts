import { describe, expect, it } from "vitest";
import { normalizeAnimationPayload } from "@haptic/assets";
import { readFileSync } from "node:fs";
import {
  retargetSkeletons,
  retargetedAnimationImport,
  retargetedAnimationName,
  retargetedAnimationPayload,
  writeRetargetedAnimations,
} from "./animation-retarget";

describe("retargetedAnimationPayload", () => {
  it("points the new Animation at the target Skeleton, keeps its Duration and records the source guid", () => {
    expect(
      retargetedAnimationPayload({
        source: normalizeAnimationPayload({
          clipName: "Idle",
          modelGuid: "src-model",
          skeletonGuid: "src-skel",
          durationMs: 2400,
          clipDurationMs: 1800,
        }),
        sourceGuid: "src-anim",
        targetSkeletonGuid: "dst-skel",
        targetModelGuid: "dst-model",
      }),
    ).toEqual({
      clipName: "Idle",
      modelGuid: "dst-model",
      skeletonGuid: "dst-skel",
      durationMs: 2400,
      clipDurationMs: 1800,
      sourceAnimationGuid: "src-anim",
    });
  });
});

describe("what a retargeted Animation carries over", () => {
  const events = [{ id: "step", name: "Step", timeMs: 100 }];
  const payload = (extra: Record<string, unknown>) => retargetedAnimationPayload({
    source: normalizeAnimationPayload({ clipName: "Idle", modelGuid: "src-model", skeletonGuid: "src-skel", ...extra }),
    sourceGuid: "src-anim", targetSkeletonGuid: "dst-skel", targetModelGuid: "dst-model",
  });

  it("keeps Events and an additive base of its own, but no base Animation of the other Skeleton", () => {
    expect(payload({ events }).events).toMatchObject(events);
    expect(payload({ additive: { base: "firstFrame" } }).additive).toEqual({ base: "firstFrame" });
    expect(payload({ additive: { base: "restPose" } }).additive).toEqual({ base: "restPose" });
    expect(payload({ additive: { base: "animation", animationGuid: "base", timeMs: 0 } })).not.toHaveProperty("additive");
  });

  it("samples its Root Motion for the target's size", async () => {
    const files: Record<string, string> = { medium: "Adventurers/Rig_Medium_General.glb", large: "Character Animations/Mannequin_Large.glb" };
    const written: Array<{ rootMotion?: { bone: string; track: { z: number[] } } }> = [];
    await writeRetargetedAnimations({
      sources: [{ guid: "fall", name: "Fall", rootMotionBone: "hips", payload: normalizeAnimationPayload({ clipName: "Death_A", modelGuid: "medium", skeletonGuid: "small" }) }],
      targetSkeletonGuid: "big", targetSkeletonName: "Big", targetModelGuid: "large", existingNames: [], folderRelative: "", rootId: "project",
      readModelBytes: async (guid) => new Uint8Array(readFileSync(`engine-content/kaykit-assets/${files[guid]}`)),
      probeMatches: async (_source, _target, clips) => new Set(clips),
      createAsset: async (_root, _path, result) => { written.push(result.payload as (typeof written)[number]); },
    });
    // Death_A takes the medium hips 0.45 m back; the large ones rest 2.57 times as high.
    expect(written[0]!.rootMotion!.bone).toBe("hips");
    expect(written[0]!.rootMotion!.track.z.at(-1)).toBeCloseTo(-0.4496 * 2.567, 2);
  });
});

describe("retargetSkeletons", () => {
  const asset = (guid: string, type: string, payload: unknown = {}) => ({ header: { guid, type, payload } });
  const assets = [asset("knight", "Skeleton"), asset("giant", "Skeleton"), asset("model", "Model"),
    asset("walk", "Animation", { skeletonGuid: "knight" }), asset("stomp", "Animation", { skeletonGuid: "giant" })];
  const choices = (...guids: string[]) => retargetSkeletons(assets, guids).map(({ header }) => header.guid);

  it("leaves out the Skeleton the Animations are on, unless others are on another", () => {
    expect(choices("walk")).toEqual(["giant"]);
    expect(choices("walk", "stomp")).toEqual(["knight", "giant"]);
  });
});

describe("retargetedAnimationName", () => {
  it("allocates a unique copy name from the source and target Skeleton names", () => {
    expect(retargetedAnimationName("Hero_Idle", "Mannequin_Skeleton", [])).toBe(
      "Hero_Idle_Mannequin_Skeleton",
    );
    expect(
      retargetedAnimationName("Hero_Idle", "Mannequin_Skeleton", [
        "Hero_Idle_Mannequin_Skeleton",
      ]),
    ).toBe("Hero_Idle_Mannequin_Skeleton_1");
  });
});

describe("retargetedAnimationImport", () => {
  it("creates a header-only Animation ImportResult for createAsset", () => {
    const result = retargetedAnimationImport({
      name: "Hero_Idle_Mannequin_Skeleton",
      guid: "new-anim",
      payload: normalizeAnimationPayload({
        clipName: "Idle",
        modelGuid: "dst-model",
        skeletonGuid: "dst-skel",
        sourceAnimationGuid: "src-anim",
      }),
    });
    expect(result).toMatchObject({
      type: "Animation",
      name: "Hero_Idle_Mannequin_Skeleton",
      guid: "new-anim",
      dependencies: ["dst-model", "dst-skel", "src-anim"],
      chunks: [],
    });
    expect(result.payload.sourceAnimationGuid).toBe("src-anim");
  });
});

describe("writeRetargetedAnimations", () => {
  it("skips createAsset when the probe finds no matching channels", async () => {
    const created: string[] = [];
    const result = await writeRetargetedAnimations({
      sources: [
        {
          guid: "src-anim",
          name: "Hero_Idle",
          payload: normalizeAnimationPayload({
            clipName: "Idle",
            modelGuid: "src-model",
            skeletonGuid: "src-skel",
          }),
        },
      ],
      targetSkeletonGuid: "dst-skel",
      targetSkeletonName: "Mannequin_Skeleton",
      targetModelGuid: "dst-model",
      existingNames: [],
      folderRelative: "assets",
      rootId: "project",
      readModelBytes: async () => new Uint8Array([1]),
      probeMatches: async () => new Set(),
      createAsset: async (_rootId, relativePath) => {
        created.push(relativePath);
      },
    });
    expect(created).toEqual([]);
    expect(result.skipped).toEqual(["Hero_Idle"]);
    expect(result.created).toBe(0);
  });

  it("writes a new Animation when the probe finds matching channels", async () => {
    const created: string[] = [];
    const result = await writeRetargetedAnimations({
      sources: [
        {
          guid: "src-anim",
          name: "Hero_Idle",
          payload: normalizeAnimationPayload({
            clipName: "Idle",
            modelGuid: "src-model",
            skeletonGuid: "src-skel",
            durationMs: 900,
          }),
        },
      ],
      targetSkeletonGuid: "dst-skel",
      targetSkeletonName: "Mannequin_Skeleton",
      targetModelGuid: "dst-model",
      existingNames: [],
      folderRelative: "assets",
      rootId: "project",
      readModelBytes: async () => new Uint8Array([1]),
      probeMatches: async (_source, _target, clipNames) => new Set(clipNames),
      createAsset: async (_rootId, relativePath, importResult) => {
        created.push(relativePath);
        expect(importResult.payload).toMatchObject({
          clipName: "Idle",
          modelGuid: "dst-model",
          skeletonGuid: "dst-skel",
          sourceAnimationGuid: "src-anim",
        });
      },
    });
    expect(created).toEqual(["assets/Hero_Idle_Mannequin_Skeleton.hasset"]);
    expect(result.skipped).toEqual([]);
    expect(result.created).toBe(1);
  });

  it("gives names that sanitize to the same file distinct paths", async () => {
    const created: Array<{ path: string; name: string }> = [];
    const source = (guid: string, name: string) => ({
      guid,
      name,
      payload: normalizeAnimationPayload({ clipName: "Walk", modelGuid: "src-model", skeletonGuid: "src-skel" }),
    });
    await writeRetargetedAnimations({
      sources: [source("walk-a", "Walk!"), source("walk-b", "Walk?")],
      targetSkeletonGuid: "dst-skel",
      targetSkeletonName: "Hero",
      targetModelGuid: "dst-model",
      existingNames: ["walk__hero"],
      folderRelative: "assets",
      rootId: "project",
      readModelBytes: async () => new Uint8Array([1]),
      probeMatches: async (_source, _target, clipNames) => new Set(clipNames),
      createAsset: async (_rootId, relativePath, importResult) => {
        created.push({ path: relativePath, name: importResult.name });
      },
    });
    expect(created).toEqual([
      { path: "assets/Walk__Hero_1.hasset", name: "Walk!_Hero_1" },
      { path: "assets/Walk__Hero_2.hasset", name: "Walk?_Hero_2" },
    ]);
  });
});
