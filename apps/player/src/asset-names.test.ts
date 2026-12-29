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
