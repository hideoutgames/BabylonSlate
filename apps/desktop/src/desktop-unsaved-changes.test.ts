import { readFileSync } from "node:fs";
import type { MessageBoxSyncOptions } from "electron";
import { describe, expect, it } from "vitest";
import { confirmsDiscardingChanges } from "./desktop-unsaved-changes";

/** Answers the question by a button's name, or as Escape does. */
function answer(button: string | "Escape") {
  return (options: MessageBoxSyncOptions) => button === "Escape" ? options.cancelId! : options.buttons!.indexOf(button);
}

describe("closing a desktop window with unsaved changes", () => {
  it.each([["Discard Changes", true], ["Cancel", false], ["Escape", false]])("%s: the page unloads %s", (button, unloads) => {
    expect(confirmsDiscardingChanges(answer(button))).toBe(unloads);
  });

  it("answers Return with Cancel, so a stray key never discards work", () => {
    expect(confirmsDiscardingChanges((options) => options.defaultId!)).toBe(false);
  });

  it("asks from every editor window: Electron shows nothing when a page refuses to unload", () => {
    // A source check: the main process runs only inside Electron.
    const main = readFileSync(new URL("./main.ts", import.meta.url), "utf8");
    const createWindow = main.slice(main.indexOf("async function createWindow()"), main.indexOf("async function registerIpc()"));
    expect(createWindow).toMatch(/webContents\.on\("will-prevent-unload", event => \{\s*if \(confirmsDiscardingChanges\(.*\)\) event\.preventDefault\(\);\s*\}\);/);
  });
});
