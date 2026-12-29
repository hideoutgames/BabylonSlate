// Prints the report's tables: every pair's ratio from the theme's resolved colours, before and after.
//
//   node table.mjs <editor-themes.ts before> <editor-themes.ts after>
import { pathToFileURL } from "node:url";
import path from "node:path";
import { contrast } from "./png.mjs";

const load = async (file) => (await import(pathToFileURL(path.resolve(file)).href)).BUILT_IN_EDITOR_THEMES.find((theme) => theme.id === "haptic-white").colors;
const before = await load(process.argv[2]);
const after = await load(process.argv[3]);
const rgb = (hex) => [1, 3, 5].map((index) => parseInt(hex.slice(index, index + 2), 16));
const over = (top, alpha, under) => `#${rgb(top).map((value, index) => Math.round(value * alpha + rgb(under)[index] * (1 - alpha)).toString(16).padStart(2, "0")).join("")}`;

const surfaces = [
  ["popover", "menus, dialogs, floating tools"],
  ["sidebar", "panels: tree and list rows, Output Log, Compiler Results"],
  ["panel-header", "dock tab strips"],
  ["graph-node", "graph nodes, the fill under a node's badge"],
  ["muted", "muted fills"],
  ["card", "cards, alerts, toasts"],
  ["control", "inputs and outline buttons"],
  ["graph-canvas", "the graph canvas"],
  ["accent", "a hovered or selected row, a hovered button"],
  ["background", "the frame: toolbar, document tabs, status bar"],
  ["secondary", "secondary buttons, a pressed tool's chip"],
];
const panels = ["popover", "sidebar", "card"];
const tab = (c) => over(c.foreground, 0.13, c.background);
const rows = [];
const row = (group, label, pair, minimum) => {
  const [bm, bs] = pair(before);
  const [am, as] = pair(after);
  rows.push({ group, label, minimum, before: contrast(bm, bs), after: contrast(am, as), bm, bs, am, as });
};
for (const [surface, where] of surfaces) row("ring", `on \`${surface}\` (${where})`, (c) => [c.ring, c[surface]], 3);
row("ring", "on the active document tab's fill (`--chrome-tab-active`)", (c) => [c.ring, tab(c)], 3);
for (const [surface, where] of surfaces) row("selection", `on \`${surface}\` (${where})`, (c) => [c.selection, c[surface]], 3);
for (const panel of panels) row("selection", `a selected tile's line on the tile's own fill (9% tint) on \`${panel}\``, (c) => [c.selection, over(c.selection, 0.09, c[panel])], 3);
row("selection", "a pressed toolbar button's icon on its 20% tint on `sidebar`", (c) => [c.selection, over(c.selection, 0.2, c.sidebar)], 3);
for (const [surface, where] of surfaces) row("graph-state-selected", `on \`${surface}\` (${where})`, (c) => [c["graph-state-selected"], c[surface]], 3);
row("graph-state-selected", "a picked autotile's line on its 20% tint on `sidebar`", (c) => [c["graph-state-selected"], over(c["graph-state-selected"], 0.2, c.sidebar)], 3);
for (const key of ["destructive", "warning"]) {
  for (const [surface, where] of surfaces) row(key, `on \`${surface}\` (${where})`, (c) => [c[key], c[surface]], 4.5);
  const tints = key === "destructive"
    ? [[6, "Output Log row"], [10, "Output Log row hovered, console and trace log rows, diff cell"], [12, "context menu item hovered"], [14, "sign-in notice"], [20, "badge, menu item focused"]]
    : [[8, "Output Log row"], [10, "console and trace log rows"], [12, "Output Log row hovered"], [15, "badge, Material preview banner"]];
  for (const [percent, where] of tints) for (const panel of panels) row(key, `on its ${percent}% tint on \`${panel}\` (${where})`, (c) => [c[key], over(c[key], percent / 100, c[panel])], 4.5);
}
row("destructive", "an alert's description (the colour at 90%) on `card`", (c) => [over(c.destructive, 0.9, c.card), c.card], 4.5);
row("foreground", "text on a selected row (`foreground` on `accent`)", (c) => [c.foreground, c.accent], 4.5);

const print = (group, title) => {
  const mine = rows.filter((entry) => entry.group === group);
  console.log(`\n### ${title}\n`);
  console.log("| Pair | Minimum | Before | After |");
  console.log("| --- | ---: | ---: | ---: |");
  for (const entry of mine) console.log(`| ${entry.label} | ${entry.minimum} | ${entry.before.toFixed(2)} | ${entry.after.toFixed(2)} |`);
  const range = (side) => `${Math.min(...mine.map((entry) => entry[side])).toFixed(2)} to ${Math.max(...mine.map((entry) => entry[side])).toFixed(2)}`;
  console.log(`\nRange before ${range("before")}, after ${range("after")}; ${mine.filter((entry) => entry.before < entry.minimum).length} of ${mine.length} below the minimum before, ${mine.filter((entry) => entry.after < entry.minimum).length} after.`);
};
print("ring", `Focus line, \`ring\` ${before.ring} to ${after.ring}`);
print("selection", `Selection mark, \`selection\` ${before.selection} to ${after.selection}`);
print("graph-state-selected", `Selection mark in graphs and tile tools, \`graph-state-selected\` ${before["graph-state-selected"]} to ${after["graph-state-selected"]}`);
print("destructive", `Error text, \`destructive\` ${before.destructive} to ${after.destructive}`);
print("warning", `Warning text, \`warning\` ${before.warning} to ${after.warning}`);
print("foreground", "Text on a selected row");
console.log(`\nAll pairs: ${rows.length}; below the minimum before ${rows.filter((entry) => entry.before < entry.minimum).length}, after ${rows.filter((entry) => entry.after < entry.minimum).length}.`);

console.log("\n### Left out, for reference\n");
console.log("| Pair | Before | After |");
console.log("| --- | ---: | ---: |");
const extra = (label, pair) => { const [bm, bs] = pair(before); const [am, as] = pair(after); console.log(`| ${label} | ${contrast(bm, bs).toFixed(2)} | ${contrast(am, as).toFixed(2)} |`); };
extra("Selected row's fill (`accent`) on `sidebar`", (c) => [c.accent, c.sidebar]);
extra("Highlighted menu item's fill (`accent`) on `popover`", (c) => [c.accent, c.popover]);
extra("Selected dock tab's fill (`accent`) on `panel-header`", (c) => [c.accent, c["panel-header"]]);
extra("Active document tab's fill (`--chrome-tab-active`) on `background`", (c) => [tab(c), c.background]);
extra("Focus halo, `ring` at 25%, on `background`", (c) => [over(c.ring, 0.25, c.background), c.background]);
extra("Focus halo, `ring` at 25%, on `sidebar`", (c) => [over(c.ring, 0.25, c.sidebar), c.sidebar]);
extra("Focus ring drawn only at 40% (slider thumb) on `sidebar`", (c) => [over(c.ring, 0.4, c.sidebar), c.sidebar]);
extra("Focus ring drawn only at 50% (curve keys, gradient stops, scroll areas) on `sidebar`", (c) => [over(c.ring, 0.5, c.sidebar), c.sidebar]);
extra("Focus ring drawn only at 60% (inline rename) on `sidebar`", (c) => [over(c.ring, 0.6, c.sidebar), c.sidebar]);
extra("Node error badge hovered: error text on its 30% tint on `graph-node`", (c) => [c.destructive, over(c.destructive, 0.3, c["graph-node"])]);
extra("Material preview banner's button hovered: warning text on 20% over 15% tint on `sidebar`", (c) => [c.warning, over(c.warning, 0.2, over(c.warning, 0.15, c.sidebar))]);
extra("`trace-selected` on `sidebar`", (c) => [c["trace-selected"], c.sidebar]);
extra("White text on a solid destructive button", (c) => [c["destructive-foreground"], c.destructive]);
extra("Autotile marquee label (`background` text on `graph-state-selected`)", (c) => [c.background, c["graph-state-selected"]]);
