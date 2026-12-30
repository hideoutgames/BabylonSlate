import { expect, it } from "vitest";
import { AssetLoadError } from "@haptic/assets";
import type { GameAssetIndexEntry } from "@haptic/exporter";
import { loadFailureReason, requestedAssetNames } from "./asset-names";

const ASSETS = [{ guid: "3f2a", type: "Texture", name: "Bricks" }, { guid: "77b1", type: "Texture" }, { guid: "e0c4", type: "Class", name: "Enemy" }] as GameAssetIndexEntry[];

it("says why a load failed with names for the ids the export knows, and without who asked for it", () => {
  const failed = (id: string, message: string) => loadFailureReason(new AssetLoadError("load", id, "the game's scripts", message), ASSETS);
  expect(failed("3f2a", 'Texture "Bricks" could not be downloaded.')).toBe('Texture "Bricks" could not be downloaded.');
  expect(failed("3f2a", "The picture is damaged.")).toBe('Texture "Bricks": The picture is damaged.');
  expect(failed("77b1", "The picture is damaged.")).toBe("Texture without a name: The picture is damaged.");
  expect(failed("9d9d", "Asset 9d9d is not in the exported catalog.")).toBe("an asset this game does not include is not in the exported catalog.");
  expect(failed("e0c4", "Texture 3f2a is damaged.")).toBe('Class "Enemy": Texture "Bricks" is damaged.');
  expect(loadFailureReason(new Error("Texture 3f2a lost its device."), ASSETS)).toBe('Texture "Bricks" lost its device.');
});

it("names the assets a game asked for by type when they have no name, and by no id", () => {
  expect(requestedAssetNames(["e0c4", "77b1", "9d9d"], (guid) => ASSETS.find((entry) => entry.guid === guid)))
    .toBe('Class "Enemy", Texture without a name, an asset this game does not include');
});

it("names a generated entry by the asset it was made for, and an unnamed one once", () => {
  const assets = [
    { guid: "e0c4", type: "Class", name: "Enemy", assetPath: "Enemy.hasset" }, { guid: "script:e0c4:Enemy", type: "CompiledScript", ownerGuid: "e0c4" },
    { guid: "collision:9d9d", type: "ComplexCollision", ownerGuid: "9d9d" }, { guid: "77b1", type: "Texture" }, { guid: "script:77b1", type: "CompiledScript", ownerGuid: "77b1" },
  ] as GameAssetIndexEntry[];
  const failed = (id: string, message: string) => loadFailureReason(new AssetLoadError("load", id, "the game's scripts", message), assets);
  // The loader names what it can itself, and otherwise writes the type and the id.
  expect(failed("script:e0c4:Enemy", 'Compiled Script of Class "Enemy" (Enemy.hasset) could not be downloaded (Failed to fetch).'))
    .toBe('Compiled Script of Class "Enemy" (Enemy.hasset) could not be downloaded (Failed to fetch).');
  expect(failed("script:e0c4:Enemy", "The file is damaged.")).toBe('Compiled Script of Class "Enemy": The file is damaged.');
  expect(failed("script:77b1", "CompiledScript script:77b1 could not be downloaded.")).toBe("Compiled Script of Texture without a name could not be downloaded.");
  expect(failed("collision:9d9d", "ComplexCollision collision:9d9d could not be downloaded.")).toBe("Complex Collision could not be downloaded.");
  expect(failed("77b1", "Texture 77b1 could not be downloaded.")).toBe("Texture without a name could not be downloaded.");
  expect(failed("77b1", "The picture x77b1 is damaged.")).toBe("Texture without a name: The picture x77b1 is damaged.");
});

it("replaces whole ids, with the type before them in either case, also of entries without a name", () => {
  const assets = [
    { guid: "cc01", type: "Class" }, { guid: "script:cc01:Foe", type: "CompiledScript", ownerGuid: "cc01" }, { guid: "77b1", type: "Texture" },
    { guid: "script:77b1", type: "CompiledScript", ownerGuid: "77b1" }, { guid: "script:77b1:Enemy", type: "CompiledScript", ownerGuid: "77b1" },
  ] as GameAssetIndexEntry[];
  const failed = (id: string, message: string) => loadFailureReason(new AssetLoadError("load", id, "the game's scripts", message), assets);
  expect(failed("script:cc01:Foe", "Compiled Script script:cc01:Foe is damaged.")).toBe("Compiled Script of Class without a name is damaged.");
  expect(failed("77b1", "texture 77b1 is damaged.")).toBe("Texture without a name is damaged.");
  // An id the export does not know keeps the ones inside it.
  expect(failed("cc01", "script:cc01:Boss is damaged.")).toBe("Class without a name: script:cc01:Boss is damaged.");
  expect(failed("script:77b1", "script:77b1:Enemy%20Boss is damaged.")).toBe("Compiled Script of Texture without a name: script:77b1:Enemy%20Boss is damaged.");
});
