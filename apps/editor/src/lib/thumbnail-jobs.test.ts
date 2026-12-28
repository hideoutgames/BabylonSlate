import { describe, expect, it } from "vitest";
import type { IndexedAsset } from "@haptic/assets";
import { followedThumbnailJobs, SAVED_DEPENDANT_THUMBNAIL_LIMIT, savedThumbnailJobs, thumbnailJobsFor } from "./thumbnail-jobs";

function asset(guid: string, type: string, extra: Partial<IndexedAsset["header"]> = {}, placeholder = false): IndexedAsset {
  return {
    path: `assets/${guid}.hasset`,
    rootId: "assets",
    placeholder,
    header: { guid, type, version: 1, payload: {}, chunks: [], dependencies: [], ...extra },
  } as unknown as IndexedAsset;
}

describe("thumbnailJobsFor", () => {
  it("queues every type that has a thumbnail, Textures and tile assets first", async () => {
    const assets = [
      asset("hero", "Model"),
      asset("walk", "Animation"),
      asset("rock", "Material"),
      asset("map", "Tilemap"),
      asset("grass", "Texture"),
      asset("song", "Audio"),
      asset("font", "Font"),
      asset("missing", "Texture", {}, true),
    ];
    const jobs = await thumbnailJobsFor(assets, assets.map((entry) => entry.header.guid), "project-a", undefined, { onlyIfMissing: true });
    expect(jobs.map((job) => [job.guid, job.type])).toEqual([
      ["grass", "Texture"],
      ["map", "Tilemap"],
      ["hero", "Model"],
      ["walk", "Animation"],
      ["rock", "Material"],
    ]);
    expect(jobs.every((job) => job.projectGuid === "project-a" && job.onlyIfMissing)).toBe(true);
    // Textures have no saved revision: the guid is the key, as at import.
    expect(jobs[0]!.cacheKey).toBe("grass");
    // A Material's key carries its saved revision, so a later edit supersedes the job.
    expect(jobs.find((job) => job.guid === "rock")!.cacheKey).toMatch(/^rock\.preview-v1\./);
  });

  it("leaves out Particle and Post-Process Materials, which draw on no surface, also when their Textures are saved", async () => {
    const domains = ["surface", "landscape", "decal", "ui", "text", "particle", "postProcess"];
    const assets = [
      asset("smoke", "Texture"),
      ...domains.map((domain) => asset(domain, "Material", { payload: { domain }, dependencies: ["smoke"] })),
    ];
    const drawn = ["surface", "landscape", "decal", "ui", "text"];
    expect((await thumbnailJobsFor(assets, domains, "project-a")).map((job) => job.guid)).toEqual(drawn);
    expect((await savedThumbnailJobs(assets, ["smoke"], "project-a")).map((job) => job.guid)).toEqual(drawn);
    expect((await savedThumbnailJobs(assets, ["particle"], "project-a"))).toEqual([]);
  });

  it("skips a Class that shows no Prefab and guids outside the list", async () => {
    const jobs = await thumbnailJobsFor([asset("helper", "Class", { parentClass: "Object" })], ["helper", "gone"], "project-a");
    expect(jobs).toEqual([]);
  });
});

describe("savedThumbnailJobs", () => {
  it("queues the saved Materials and actor Classes, then the nearest that show them, and leaves the other types to their own queues", async () => {
    const assets = [
      asset("paint", "Material"),
      asset("instance", "Material", { dependencies: ["paint"] }),
      asset("crate", "Class", { parentClass: "Actor", dependencies: ["instance"] }),
      asset("helper", "Class", { parentClass: "Object", dependencies: ["paint"] }),
      asset("map", "Tilemap", { dependencies: ["paint"] }),
      asset("hero", "Model"),
      asset("other", "Material"),
    ];
    const jobs = await savedThumbnailJobs(assets, ["hero", "paint"], "project-a");
    expect(jobs.map((job) => [job.guid, job.type])).toEqual([["paint", "Material"], ["instance", "Material"], ["crate", "Class"]]);
    expect(jobs.every((job) => job.projectGuid === "project-a" && /\.preview-v1\./.test(job.cacheKey!))).toBe(true);
  });

  it("draws a child Class again when its parent Class is saved, though its header lists no dependency", async () => {
    const assets = [
      { ...asset("base", "Class", { name: "Base", parentClass: "Actor" }), path: "assets/Base.class.hasset" },
      asset("child", "Class", { name: "Child", parentClass: "Base" }),
    ];
    expect((await savedThumbnailJobs(assets, ["base"], "project-a")).map((job) => job.guid)).toEqual(["base", "child"]);
  });

  it("stops at the limit of assets that only show a saved one, and always keeps the saved ones", async () => {
    const users = Array.from({ length: SAVED_DEPENDANT_THUMBNAIL_LIMIT + 5 }, (_, index) => asset(`user-${index}`, "Material", { dependencies: ["paint"] }));
    const jobs = await savedThumbnailJobs([asset("paint", "Material"), asset("glass", "Material"), ...users], ["paint", "glass"], "project-a");
    expect(jobs.map((job) => job.guid).slice(0, 2)).toEqual(["paint", "glass"]);
    expect(jobs).toHaveLength(2 + SAVED_DEPENDANT_THUMBNAIL_LIMIT);
  });
});

describe("followedThumbnailJobs", () => {
  const pelt = asset("pelt", "Texture");
  const coat = asset("coat", "Material", { dependencies: ["pelt"] });
  const dog = asset("dog", "Model", { dependencies: ["coat", "walk"] });
  const walk = asset("walk", "Animation", { payload: { modelGuid: "dog" } });
  const sit = asset("sit", "Animation", { payload: { modelGuid: "dog" } });
  const pet = asset("pet", "Class", { parentClass: "Actor", dependencies: ["dog"] });
  const others = [asset("cat", "Model"), asset("purr", "Animation", { payload: { modelGuid: "cat" } }), asset("wall", "Texture")];

  it("draws an updated Model again with its Texture, with an Animation that did not change itself and with what shows it", async () => {
    const jobs = await followedThumbnailJobs([walk, sit, dog, coat, pet, pelt, ...others], { created: [sit], updated: [pelt, dog] }, "project-a");
    expect(jobs.map((job) => [job.guid, job.type])).toEqual([
      ["pelt", "Texture"],
      ["walk", "Animation"],
      ["sit", "Animation"],
      ["dog", "Model"],
      ["coat", "Material"],
      ["pet", "Class"],
    ]);
    // Told apart by project: they may wait for its editor to open.
    expect(jobs.every((job) => job.projectGuid === "project-a")).toBe(true);
  });

  it("draws the Model and the Animations of a new file, as an import does", async () => {
    const jobs = await followedThumbnailJobs([pelt, coat, dog, walk, ...others], { created: [pelt, coat, walk, dog], updated: [] }, "project-a");
    expect(jobs.map((job) => job.guid)).toEqual(["dog", "walk"]);
  });
});
