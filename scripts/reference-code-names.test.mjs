// Every code name in backticks on the agent reference and rule pages is in the code (.agents/reference, .agents/rules).
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

/**
 * A name that is nowhere in the code sends the reader looking for what is gone, or writing it again.
 *
 * What counts as a code name, in inline backticks outside a fenced block:
 * - an identifier with a capital after a small letter or digit (`slotValueForRuntime`, `RuntimeDataCatalog`),
 * - an identifier in capitals with an underscore (`RUNTIME_FIELD_KEYS`),
 * - an identifier written as a call (`publish()`, `hash(value)`),
 * - each part of a dotted name by the same rules (`Engine.loadAsset`),
 * - a file name or path that ends as a source file does (`command-bus.ts`, `apps/editor/vite.config.ts`).
 * Everything else in backticks (an expression, a string, a key, a pattern, a bare extension) is not checked.
 *
 * A name exists when it stands as a whole word in a tracked source file, or in Babylon's typings, which the pages name
 * too. A file exists when a tracked path ends with it, when it is `<package>/<file>` for a file of that package, when it
 * is a file of `@babylonjs/core`, or, without a folder, when the code names it (a file a build writes).
 *
 * To fix a failure, describe what replaced the name. Only a name the page is right to use although the code has none goes
 * in `ALLOWED`, with its reason.
 */
const ALLOWED = new Map([
  // Names of other products and libraries, which the pages compare with or explain.
  ...["useReverification", "DeleteUserForm", "__experimental_startPath", "useSSO"].map((name) => [name, "Clerk"]),
  ...["FInterpTo", "VInterpTo", "RInterpTo"].map((name) => [name, "Unreal"]),
  ...["PreferPageRenderingUpdatesNear60FPSEnabled", "WKWebpagePreferences", "CADisplayLink"].map((name) => [name, "Apple"]),
  ...["DownloadListener", "setCrossOriginIsolatedAllowlist"].map((name) => [name, "Android"]),
  ["zoomEnabled", "Capacitor setting left at its default"],
  ["DefaultLodScale", "Babylon, a constant its typings leave out"],
  ["findRandomPointAroundCircle", "Detour, which the page says is not used"],
  ["KinematicCharacterController", "Rapier, which the page says is not used"],
  ["DockviewDefaultTab", "Dockview, which the page says is replaced"],
  ["logComponentRender", "React's profiling build"],
  ["dist/esm/index.js", "XYFlow, a file of its package"],
  ["AskUserQuestion", "a coding agent's tool"],
  // Names a page says the engine does not have or must not use.
  ...["AdvancedDynamicTexture", "TextBlock"].map((name) => [name, "Babylon GUI"]),
  ["TextRenderer", "Babylon's addons"],
  ...["planck.js", "opentype.js"].map((name) => [name, "a rejected library"]),
  ...["CharacterControllerComponent", "ModelComponent"].map((name) => [name, "a component the engine does not have"]),
  ["allowNavigation", "a Capacitor setting the config leaves out"],
  ["measureUserAgentSpecificMemory", "a browser API left unused"],
  ["ignoreDeprecations", "a TypeScript option left out"],
  // Examples and patterns: X, N and a trailing number stand for anything.
  ...["RegisterX", "XEngineMembers", "vecN", "X_1", "onInput_2", "NewEventDispatcher_1"].map((name) => [name, "an example"]),
]);
/** Designs that are not built: their names are proposals. */
const DEFERRED = new Set(["agents-plan.md", "cli-plan.md", "multiplayer-plan.md", "export-stripping-plan.md"].map((name) => `.agents/reference/${name}`));
const PAGES = [".agents/reference/", ".agents/rules/"];
const CODE = ["packages/", "apps/", "scripts/", "e2e/", "patches/", "engine-extensions/", "engine-plugins/", ".github/", "fastlane/"];
const CODE_FILE = /\.(?:[mc]?[jt]sx?|css|json|ya?ml|html|patch|swift|java|kt|gradle|xml|plist|entitlements|rb|sh|glsl|wgsl|vue|properties)$|\/Podfile$/;
const SOURCE_FILE = /[\w-]\.(?:[mc]?[jt]sx?|css|swift|java|kt|gradle|rb|glsl|wgsl|patch)$/;
const SELF = "scripts/reference-code-names.test.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (file) => readFileSync(path.join(root, file), "utf8");
const isName = (word) => /[a-z0-9][A-Z]/.test(word) || /^[A-Z][A-Z0-9]*_[A-Z0-9_]+$/.test(word);

/** The code names one backticked text holds. */
function codeNames(text) {
  if (/^\.[\w.-]+$/.test(text)) return [];
  if (/^(?:[\w@.-]+\/)*[\w@.-]+$/.test(text) && SOURCE_FILE.test(text)) return [{ file: text }];
  const call = /^([A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*)\(.*\)$/.exec(text);
  const dotted = call?.[1] ?? (/^[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*$/.test(text) ? text : "");
  const parts = dotted.split(".").filter(Boolean);
  return parts.filter((part, index) => isName(part) || (call && index === parts.length - 1)).map((name) => ({ name }));
}

/** Every code name of a page, with its line. */
function namesOfPage(source) {
  const found = [];
  let fenced = false;
  for (const [index, line] of source.split("\n").entries()) {
    if (/^\s*(?:```|~~~)/.test(line)) fenced = !fenced;
    else if (!fenced) for (const [, text] of line.matchAll(/`([^`]+)`/g)) for (const entry of codeNames(text)) found.push({ line: index + 1, ...entry });
  }
  return found;
}

/** The words of Babylon's typings and the paths of its files. */
function babylon() {
  const folder = path.join(root, "packages/render/node_modules/@babylonjs/core");
  const files = readdirSync(folder, { recursive: true }).map((file) => file.split(path.sep).join("/"));
  const words = new Set();
  for (const file of files) if (file.endsWith(".d.ts")) for (const [word] of readFileSync(path.join(folder, file), "utf8").matchAll(/[A-Za-z_$][\w$]*/g)) words.add(word);
  return { files: new Set(files), words };
}

/** Every use on the pages of a name the code does not have, the allowed ones included. */
function absentNames() {
  const tracked = execFileSync("git", ["ls-files", "-z"], { cwd: root, encoding: "utf8", maxBuffer: 1 << 26 }).split("\0").filter(Boolean);
  const words = new Set();
  const namedFiles = new Set();
  for (const file of tracked) {
    if (file === SELF || !CODE_FILE.test(file) || file === "pnpm-lock.yaml" || (file.includes("/") && !CODE.some((folder) => file.startsWith(folder)))) continue;
    const source = read(file);
    for (const [word] of source.matchAll(/[A-Za-z_$][\w$]*/g)) words.add(word);
    for (const [name] of source.matchAll(/[\w-][\w.-]*\.(?:[mc]?[jt]sx?|css|glsl|wgsl)\b/g)) namedFiles.add(name);
  }
  const files = new Set(tracked.flatMap((file) => file.split("/").map((_, index, parts) => parts.slice(index).join("/"))));
  const inPackage = (name) => {
    const [folder, ...rest] = name.split("/");
    return rest.length > 0 && tracked.some((file) => file.startsWith(`packages/${folder}/src/`) && file.endsWith(`/${rest.join("/")}`));
  };
  let engine;
  const exists = ({ name, file }) => {
    if (name) return words.has(name) || (engine ??= babylon()).words.has(name);
    return files.has(file) || inPackage(file) || (!file.includes("/") && namedFiles.has(file)) || (engine ??= babylon()).files.has(file);
  };
  return tracked.filter((file) => PAGES.some((folder) => file.startsWith(folder)) && file.endsWith(".md") && !DEFERRED.has(file))
    .flatMap((page) => namesOfPage(read(page)).filter((entry) => !exists(entry)).map(({ line, name, file }) => ({ at: `${page}:${line}`, name: name ?? file })));
}

const absent = absentNames();

test("every code name on the reference and rule pages is in the code", () => {
  const missing = absent.filter(({ name }) => !ALLOWED.has(name)).map(({ at, name }) => `${at} ${name}`);
  assert.deepEqual(missing, [], `No code has these names; say what replaced them:\n${missing.join("\n")}`);
});

test("every exception is still a name the pages use and the code lacks", () => {
  const used = new Set(absent.map(({ name }) => name));
  assert.deepEqual([...ALLOWED.keys()].filter((name) => !used.has(name)), []);
});

test("what counts as a code name", () => {
  const names = (text) => codeNames(text).map(({ name, file }) => name ?? file);
  assert.deepEqual(names("slotValueForRuntime"), ["slotValueForRuntime"]);
  assert.deepEqual(names("RUNTIME_FIELD_KEYS"), ["RUNTIME_FIELD_KEYS"]);
  assert.deepEqual(names("this.publish(value)"), ["publish"]);
  assert.deepEqual(names("Engine.loadAsset"), ["loadAsset"]);
  assert.deepEqual(names("bridge/command-bus.ts"), ["bridge/command-bus.ts"]);
  for (const text of ["publish", "Actor", ".test.ts", "a ?? b", "kind: \"dataTree\"", "agent/<topic>"]) assert.deepEqual(names(text), [], text);
  assert.deepEqual(namesOfPage("```ts\ngoneName\n```\nUse `goneName`.").map(({ line, name }) => `${line} ${name}`), ["4 goneName"]);
});
