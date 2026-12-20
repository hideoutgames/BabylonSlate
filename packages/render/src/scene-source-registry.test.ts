import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { installAssetBytes, normalizeModelPayload } from "@haptic/assets";
import type { MaterialDocument } from "@haptic/shader-graph";
import { mergeSceneSourceAssets, sameSourceValue, type SceneSourceAssets } from "./scene-source-assets";
import { SceneSourceRegistry } from "./scene-source-registry";

/** The full rebuild every acquire and release ran before: each owner normalized, then their union in acquire order. */
const fullRebuild = (owners: readonly SceneSourceAssets[]) =>
  mergeSceneSourceAssets(owners.map((owner) => mergeSceneSourceAssets([owner])));

/** Installs alike: every part holds the same keys with values that install alike (fonts by guid). */
function expectSameInstall(actual: SceneSourceAssets, expected: SceneSourceAssets) {
  const fonts = (union: SceneSourceAssets) => new Map((union.fonts ?? []).map((font) => [font.guid, font]));
  expect(Object.keys(actual.assets!).sort()).toEqual(Object.keys(expected.assets!).sort());
  for (const key of Object.keys(expected.assets!)) {
    const a = (actual.assets as Record<string, unknown>)[key];
    const b = (expected.assets as Record<string, unknown>)[key];
    const shown = (value: unknown) => JSON.stringify(value instanceof Map ? [...value] : value);
    expect(sameSourceValue(a, b), `assets.${key}: ${shown(a)} vs ${shown(b)}`).toBe(true);
  }
  for (const key of ["materialDocuments", "materialFunctions", "audioLibrary", "particleLibrary", "spawnableLights"] as const) {
    expect(sameSourceValue(actual[key], expected[key]), key).toBe(true);
  }
  expect(sameSourceValue(fonts(actual), fonts(expected)), "fonts").toBe(true);
}

const material = (tag: string) => ({ tag }) as unknown as MaterialDocument;
const sprite = (tag: string) => ({ tag }) as never;

describe("SceneSourceRegistry", () => {
  it("installs what a full rebuild of the owners in acquire order installs, after every acquire and release", async () => {
    const guid = fc.constantFrom("a", "b", "c");
    // Few values per key, so owners conflict and often bring equal content in fresh objects.
    const tag = fc.constantFrom("1", "2", "3");
    const keyed = <T>(value: fc.Arbitrary<T>) => fc.option(fc.uniqueArray(fc.tuple(guid, value), { selector: ([key]) => key, maxLength: 3 })
      .map((entries) => new Map(entries)), { nil: undefined });
    const skeleton = fc.constantFrom<string | null>(null, "rig-1", "rig-2");
    const owner: fc.Arbitrary<SceneSourceAssets> = fc.record({
      sprites: keyed(tag.map(sprite)),
      payloads: keyed(skeleton.map((rig) => normalizeModelPayload({ skeletonGuid: rig }))),
      clips: keyed(fc.uniqueArray(fc.tuple(fc.constantFrom("Idle", "Run"), fc.constantFrom("anim-1", "anim-2")), { selector: ([name]) => name, maxLength: 2 })
        .map((entries) => new Map(entries))),
      loads: keyed(fc.array(fc.record({ animationGuid: fc.constantFrom("anim-1", "anim-3"), clipName: fc.constantFrom("Idle", "Jump"),
        sourceModelGuid: fc.constantFrom("a", "x") }), { maxLength: 2 })),
      scalars: fc.record({ pixelsPerUnit: fc.constantFrom(16, 32), sortingLayers: fc.constantFrom(["Default"], ["Default", "Front"]),
        fontDefaultGuid: fc.constantFrom(undefined, "font-a") }, { requiredKeys: [] }),
      materials: keyed(tag.map(material)),
      mixer: fc.constantFrom<string | null | undefined>(undefined, null, "mixer-1", "mixer-2"),
      audio: keyed(tag.map((value) => ({ tag: value }) as never)),
      revisions: keyed(tag),
      systems: keyed(tag.map((value) => ({ tag: value }) as never)),
      fonts: fc.option(fc.uniqueArray(fc.tuple(guid, tag), { selector: ([key]) => key, maxLength: 2 }), { nil: undefined }),
      lights: keyed(tag.map((value) => ({ kind: value, properties: {} }) as never)),
    }).map((spec) => ({
      assets: {
        ...spec.scalars,
        spritePayloads: spec.sprites, modelPayloads: spec.payloads,
        modelClipAnimationGuids: spec.clips, retargetAnimationLoads: spec.loads,
      },
      materialDocuments: spec.materials,
      audioLibrary: spec.mixer === undefined && !spec.audio && !spec.revisions ? undefined : {
        mixerGuid: spec.mixer ?? null, mixers: new Map(), channels: new Map(), attenuations: new Map(),
        audio: spec.audio ?? new Map(), sourceRevisions: spec.revisions,
      },
      particleLibrary: spec.systems ? { systems: spec.systems, emitters: new Map() } : undefined,
      fonts: spec.fonts?.map(([key, value]) => ({ guid: key, family: `Family ${value}`, bytes: new Uint8Array([Number(value)]) })),
      spawnableLights: spec.lights,
    }));
    const step = fc.oneof(owner.map((sources) => ({ acquire: sources })), fc.nat(7).map((index) => ({ release: index })));
    await fc.assert(fc.property(fc.array(step, { minLength: 1, maxLength: 14 }), (steps) => {
      const registry = new SceneSourceRegistry();
      const live: Array<{ id: number; sources: SceneSourceAssets }> = [];
      let next = 0;
      for (const action of steps) {
        if ("acquire" in action) {
          const id = next++;
          registry.acquire(id, action.acquire);
          live.push({ id, sources: action.acquire });
        } else if (live.length > 0) {
          const [released] = live.splice(action.release % live.length, 1);
          registry.release(released!.id);
        }
        expectSameInstall(registry.installed, fullRebuild(live.map((entry) => entry.sources)));
      }
    }), { seed: 20261216, numRuns: 300 });
  });

  it("changes nothing for an owner whose content is installed already, in fresh objects and Blob wrappers", () => {
    const texture = new Uint8Array([1, 2, 3, 4]);
    const sources = () => ({
      assets: {
        textureBytes: new Map([["tex-a", installAssetBytes(texture.slice(), "image/png")]]),
        modelPayloads: new Map([["mod-a", normalizeModelPayload({ skeletonGuid: "rig-1" })]]),
        texturePixelSizes: new Map([["tex-a", { width: 64, height: 64 }]]),
        sortingLayers: ["Default"], pixelsPerUnit: 100,
      },
      fonts: [{ guid: "font-a", family: "Sans", bytes: new Uint8Array([9, 10]).buffer }],
    });
    const registry = new SceneSourceRegistry();
    expect(registry.acquire(1, sources()).change.keys.size).toBeGreaterThan(0);
    expect([...registry.acquire(2, sources()).change.keys]).toEqual([]);
    // New content, changed bytes, or a new clip for a held Model changes the union.
    expect(registry.acquire(3, { assets: { textureBytes: new Map([["tex-b", installAssetBytes(texture, "image/png")]]) } })
      .change.keys.get("assets.textureBytes")).toEqual(new Set(["tex-b"]));
    expect(registry.acquire(4, { assets: { textureBytes: new Map([["tex-a", installAssetBytes(new Uint8Array([4, 3, 2, 1]), "image/png")]]) } })
      .change.keys.get("assets.textureBytes")).toEqual(new Set(["tex-a"]));
    expect(registry.acquire(5, { assets: { modelClipAnimationGuids: new Map([["mod-a", new Map([["Walk", "walk-guid"]])]]) } })
      .change.touches("assets.animations")).toBe(true);
  });

  it("releases an owner whose every key another owner still provides without changing anything installed", () => {
    const registry = new SceneSourceRegistry();
    const closure = () => ({ assets: { spritePayloads: new Map([["pickup", sprite("pickup")]]) },
      materialDocuments: new Map([["glow", material("glow")]]) });
    registry.acquire(1, closure());
    const installed = registry.installed;
    for (let item = 2; item < 6; item += 1) {
      registry.acquire(item, closure());
      expect([...registry.release(item)!.change.keys]).toEqual([]);
    }
    expect(registry.installed).toBe(installed);
  });

  it("hands a key the released winner held to the previous owner's value, changing only that key", () => {
    const registry = new SceneSourceRegistry();
    registry.acquire(1, { materialDocuments: new Map([["glow", material("old")], ["base", material("base")]]),
      audioLibrary: { mixerGuid: null, mixers: new Map(), channels: new Map(), attenuations: new Map(), audio: new Map([["ping", { tag: "1" } as never]]) } });
    registry.acquire(2, { materialDocuments: new Map([["glow", material("new")], ["base", material("base")]]) });
    expect(registry.installed.materialDocuments!.get("glow")).toEqual(material("new"));
    const audio = registry.installed.audioLibrary;
    const { change } = registry.release(2)!;
    expect([...change.keys]).toEqual([["materialDocuments", new Set(["glow"])]]);
    expect(registry.installed.materialDocuments!.get("glow")).toEqual(material("old"));
    expect(registry.installed.audioLibrary).toBe(audio);
  });

  it("stays correct when the covering owner goes first and the covered one after it", () => {
    const registry = new SceneSourceRegistry();
    registry.acquire(1, { assets: { spritePayloads: new Map([["pickup", sprite("pickup")], ["coin", sprite("coin")]]) } });
    registry.acquire(2, { assets: { spritePayloads: new Map([["pickup", sprite("pickup")]]) } });
    expect(registry.release(1)!.change.keys.get("assets.spritePayloads")).toEqual(new Set(["coin"]));
    expect([...registry.installed.assets!.spritePayloads!.keys()]).toEqual(["pickup"]);
    expect(registry.release(2)!.change.keys.get("assets.spritePayloads")).toEqual(new Set(["pickup"]));
    expect(registry.installed.assets!.spritePayloads!.size).toBe(0);
  });
});
