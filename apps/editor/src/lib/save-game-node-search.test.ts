import { searchPaletteNodes, type PaletteNode } from "@haptic/graph-ui";
import { createDefaultNodeRegistry } from "@haptic/scripting-nodes";
import { expect, it } from "vitest";

it.each([["loading", "Is Loading"], ["save", "Save Game"], ["load game", "Load Game"]])("Add Node finds Is Loading by %s, without hiding the nodes of that name", (query, first) => {
  const nodes: PaletteNode[] = createDefaultNodeRegistry().list().map(({ id, title, category, searchAliases }) => ({ id, title, category, ...(searchAliases ? { searchAliases } : {}) }));
  const found = searchPaletteNodes(nodes, query).map(({ title }) => title);
  expect(found[0]).toBe(first);
  expect(found.slice(0, 12)).toContain("Is Loading");
});
