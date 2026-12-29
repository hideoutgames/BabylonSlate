import { expect, it } from "vitest";
import { AssetLoadError } from "@haptic/assets";
import type { GameAssetIndexEntry } from "@haptic/exporter";
import { loadFailureReason } from "./asset-names";

it("says why a load failed with the asset it failed on by name, and never the id or who asked for it", () => {
  const find = (guid: string) => ({ guid, type: "Texture", ...(guid === "3f2a" ? { name: "Bricks" } : {}) }) as GameAssetIndexEntry;
  const failed = (id: string, message: string) => loadFailureReason(new AssetLoadError("load", id, "the game's scripts", message), find);
  expect(failed("3f2a", 'Texture "Bricks" could not be downloaded.')).toBe('Texture "Bricks" could not be downloaded.');
  expect(failed("3f2a", "The picture is damaged.")).toBe('Texture "Bricks": The picture is damaged.');
  expect(failed("77b1", "The picture is damaged.")).toBe("The picture is damaged.");
  expect(loadFailureReason(new Error("Device lost."), find)).toBe("Device lost.");
});
