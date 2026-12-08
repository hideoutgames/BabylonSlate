import { describe, expect, it } from "vitest";
import { extensionContentRootId, extensionGeneratedContentRootId, isExtensionGeneratedRootId } from "./content-root";

describe("extension generated content roots", () => {
  it("tell an extension's generated root apart from its assets root and every other root", () => {
    const guid = "a1e00000-0000-4000-8000-000000000003";
    expect(extensionGeneratedContentRootId(guid)).toBe(`extension-generated:${guid}`);
    expect(isExtensionGeneratedRootId(extensionGeneratedContentRootId(guid))).toBe(true);
    // The Content Browser lists `extension:` roots only, so the generated one must not start with it.
    expect(extensionGeneratedContentRootId(guid).startsWith("extension:")).toBe(false);
    for (const id of [extensionContentRootId(guid), "project", `plugin:${guid}`, "extension-generated:"]) {
      expect(isExtensionGeneratedRootId(id)).toBe(false);
    }
  });
});
