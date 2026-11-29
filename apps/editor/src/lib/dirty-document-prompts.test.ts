import { describe, expect, it } from "vitest";
import {
  listUnsavedAssets,
  shouldPromptBeforeUnload,
  tabCloseDecision,
  unsavedWorkLabels,
} from "./dirty-document-prompts";

const doc = (path: string, label: string) => ({ ref: { path, label } });
const NOTHING = { dirtyDocuments: [], unsavedAssets: [], projectDirty: false };

describe("tabCloseDecision", () => {
  it("prompts Save / Discard / Cancel when the tab is dirty", () => {
    expect(tabCloseDecision(true)).toBe("prompt");
  });

  it("closes immediately when the tab is clean", () => {
    expect(tabCloseDecision(false)).toBe("close");
  });
});

describe("shouldPromptBeforeUnload", () => {
  it("prompts the browser while a document, a never-saved asset or Project Settings is unsaved", () => {
    expect(shouldPromptBeforeUnload(NOTHING)).toBe(false);
    expect(shouldPromptBeforeUnload({ ...NOTHING, dirtyDocuments: [doc("assets/A.hasset", "A")] })).toBe(true);
    expect(shouldPromptBeforeUnload({ ...NOTHING, unsavedAssets: [{ path: "assets/New.hasset", label: "New" }] })).toBe(true);
    expect(shouldPromptBeforeUnload({ ...NOTHING, projectDirty: true })).toBe(true);
  });
});

describe("unsavedWorkLabels", () => {
  it("lists documents, then never-saved assets without a dirty document, then Project Settings", () => {
    expect(unsavedWorkLabels({
      dirtyDocuments: [doc("assets/Level.scene.hasset", "Level Scene"), doc("assets/New.hasset", "New Material")],
      unsavedAssets: [{ path: "assets/New.hasset", label: "New" }, { path: "assets/Rock.hasset", label: "Rock" }],
      projectDirty: true,
    })).toEqual(["Level Scene", "New Material", "Rock", "Project Settings"]);
  });
});

describe("listUnsavedAssets", () => {
  it("names each path from the catalog, else from its file name", () => {
    expect(listUnsavedAssets(["assets/Rock.hasset", "assets/Gone.hasset"], (path) => path === "assets/Rock.hasset" ? "Granite" : undefined))
      .toEqual([{ path: "assets/Rock.hasset", label: "Granite" }, { path: "assets/Gone.hasset", label: "Gone" }]);
  });
});
