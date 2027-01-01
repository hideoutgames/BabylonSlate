import { cleanup, render, screen } from "@testing-library/react";
import { createDefaultExtensionSettings, type ExtensionDescriptor } from "@haptic/assets";
import { afterEach, describe, expect, it } from "vitest";
import type { EditorExtensionService } from "../services/editor-extension-service";
import { ExtensionExportDialog } from "./project-extension-dialogs";

afterEach(cleanup);

describe("Export Extension", () => {
  it.each([["project", true], ["engine", false]] as const)("adds one of the %s's to Engine Extensions: %s", (source, offered) => {
    const entry: ExtensionDescriptor = {
      extensionGuid: "ext-a", folderName: "ext-a", folderPath: "extensions/ext-a", settingsPath: "extensions/ext-a/extension.json", contentPath: "extensions/ext-a/assets",
      source, readOnly: source === "engine", settings: createDefaultExtensionSettings({ extensionGuid: "ext-a", displayName: "My Tool" }),
    };
    render(<ExtensionExportDialog entry={entry} service={{} as EditorExtensionService} onClose={() => {}} />);
    expect(screen.getByRole("button", { name: "Export to File" })).toBeTruthy();
    // Engine Extensions holds those that come with Haptic, and replaces none of them.
    expect(screen.queryByRole("button", { name: "Export to Engine Extensions" }) !== null).toBe(offered);
  });
});
