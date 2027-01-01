import type { IndexedAsset } from "@haptic/assets";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { AssetReferenceDialog } from "./asset-reference-dialog";

vi.mock("@haptic/graph-ui", () => ({ GraphEditor: () => null, assetReferenceNodeTypes: {}, assetReferenceEdgeTypes: {} }));
afterEach(cleanup);

const asset = (guid: string, type: string, dependencies: string[]) => ({
  rootId: "project", path: `assets/${guid}.hasset`, placeholder: false,
  header: { guid, name: guid, type, dependencies, payload: {} },
}) as unknown as IndexedAsset;

const counts = (assets: IndexedAsset[]) => {
  render(<AssetReferenceDialog rootGuid="wall" assets={assets} openDocuments={[]} onClose={() => {}} onOpenAsset={() => {}} />);
  const text = screen.getByText(/Link/).textContent;
  cleanup();
  return text;
};

it("counts one asset and one link in the singular", () => {
  const wall = asset("wall", "Material", []), bricks = asset("bricks", "Texture", []), moss = asset("moss", "Texture", []);
  expect(counts([wall])).toBe("1 Asset, 0 Links");
  expect(counts([asset("wall", "Material", ["bricks"]), bricks])).toBe("2 Assets, 1 Link");
  expect(counts([asset("wall", "Material", ["bricks", "moss"]), bricks, moss])).toBe("3 Assets, 2 Links");
});
