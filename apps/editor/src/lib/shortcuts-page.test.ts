import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { EDITOR_COMMANDS } from "./editor-keybinds";

const page = readFileSync(new URL("../../../../docs/start/shortcuts.md", import.meta.url), "utf8");

/** The page's tables of changeable shortcuts: "Category: Command" with its shortcuts, `+` between keys. */
function tables(): Map<string, string[]> {
  const rows = new Map<string, string[]>();
  let category = "";
  const section = page.slice(page.indexOf("## Default shortcuts"), page.indexOf("## When shortcuts work"));
  // The second table under Play lists keys that cannot be rebound.
  for (const line of section.replace(/They cannot be rebound:[\s\S]*?\n\n\|[\s\S]*?\n\n/, "").split("\n")) {
    if (line.startsWith("### ")) category = line.slice(4);
    const [, command, shortcut] = /^\| (.+?) \| (.+?) \|$/.exec(line) ?? [];
    if (!command || command === "Command" || command.startsWith("---")) continue;
    rows.set(`${category}: ${command.replace(/ \(.*\)$/, "")}`, shortcut!.startsWith("None") ? []
      : shortcut!.split(" or ").map((keys) => keys.replace(/<\/?kbd>/g, "")));
  }
  return rows;
}

const KEY_NAMES: Record<string, string> = { Escape: "Esc", PageDown: "Page Down", PageUp: "Page Up", Click: "click", Control: "Ctrl" };

it("lists every command with the shortcut the editor gives it, under the category Keybinds shows it in", () => {
  const editor = EDITOR_COMMANDS.map(({ category, label, defaultChords }) => [`${category}: ${label}`, defaultChords.map((chord) =>
    chord.split("+").map((key) => KEY_NAMES[key] ?? key).join("+"))]);
  expect(Object.fromEntries(tables())).toEqual(Object.fromEntries(editor));
});
