// No text in the apps and packages is split by a middle dot or a bullet (.agents/rules/text-separators.md).
import test from "node:test";
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { join, relative, sep } from "node:path";
import ts from "typescript";

const ROOTS = ["apps", "packages", "engine-extensions", "engine-plugins", "docs"];
const SKIPPED = new Set(["node_modules", "dist", "public", "coverage", ".cache", "cache"]);
const DOT = /[·•]|&middot;|&bull;|&#0*(?:183|8226);|&#x0*(?:b7|2022);|\\0*b7\b|\\0*2022\b/iu;
/** Their dots are characters to search for or to draw, or maths. */
const CHARACTERS = new Set([
  "docs/scenes/scene-layers.md",
  "docs/start/units.md",
  "packages/core/src/text2d-layout.ts",
  "packages/scripting-nodes/src/arithmetic-search-aliases.ts",
  "packages/scripting-nodes/src/vector.ts",
  "packages/shader-graph/src/catalog.ts",
]);

/** The 1-based lines of a script whose strings, templates or JSX text hold a dot; its comments may. */
function scriptLines(path, source) {
  const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true);
  const lines = [];
  const visit = (node) => {
    const text = ts.isStringLiteralLike(node) || ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node) || ts.isJsxText(node);
    if (text && DOT.test(node.text)) {
      const at = node.getStart(file) + Math.max(0, node.getText(file).search(DOT));
      lines.push(file.getLineAndCharacterOfPosition(at).line + 1);
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return lines;
}

function markupLines(source) {
  const shown = source.replace(/\/\*[\s\S]*?\*\/|<!--[\s\S]*?-->/gu, (comment) => comment.replace(/[^\n]/gu, " "));
  return shown.split("\n").flatMap((line, index) => DOT.test(line) ? [index + 1] : []);
}

function dotLines(path, source) {
  if (!DOT.test(source)) return [];
  return /\.(?:css|html|vue|md)$/u.test(path) ? markupLines(source) : scriptLines(path, source);
}

async function* sources(directory) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      if (!SKIPPED.has(entry.name)) yield* sources(path);
    } else if (/\.(?:tsx?|css|html|vue|md)$/u.test(entry.name) && !/\.test\.tsx?$/u.test(entry.name)) yield path;
  }
}

test("no text in the apps and packages is split by a dot", async () => {
  const found = [];
  for (const root of ROOTS) {
    for await (const path of sources(root)) {
      const name = relative(process.cwd(), path).split(sep).join("/");
      if (CHARACTERS.has(name)) continue;
      for (const line of dotLines(name, await readFile(path, "utf8"))) found.push(`${name}:${line}`);
    }
  }
  assert.deepEqual(found, [], "Use a gap, a comma, a colon or parentheses: .agents/rules/text-separators.md");
});

test("a dot counts in shown text and not in comments", () => {
  assert.deepEqual(dotLines("a.tsx", [
    "// N · V",
    "const label = `${a} · ${b}`;",
    "const quoted = \"One \\u00b7 Two\";",
    "const row = <p>{a} · {b}</p>;",
    "const plain = <p>Don't stop</p>; // a · b",
  ].join("\n")), [2, 3, 4]);
  assert.deepEqual(dotLines("a.tsx", "const row = <p>One &#183; Two &#xB7; Three</p>;"), [1]);
  assert.deepEqual(dotLines("a.md", "One, two\n\nThree · four\n<!-- five · six -->\nSeven &#8226; eight"), [3, 5]);
  assert.deepEqual(dotLines("a.css", "/* a · b */\n.meta::before { content: \"·\"; }\n.other::before { content: \"\\00b7\"; }"), [2, 3]);
});
