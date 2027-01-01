import { readFileSync, writeFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { minify, type Plugin, type UserConfig } from "vite";
import ts from "typescript";
import player from "./vite.config";

/**
 * The player's own build with two more plugins (`.agents/reference/export-stripping-plan.md`, Measurement method): one
 * lists every module of every output file with its share, one replaces the modules that match STUB by empty ones.
 * `measure.mjs` copies this file beside the player's config and runs it.
 */
const patterns = (process.env.STUB ?? "").split("\n").filter(Boolean).map((text) => new RegExp(text));
const replacements = JSON.parse(process.env.REPLACE ?? "[]") as { file: string; from: string; to: string }[];
const clean = (id: string) => id.replace(/\0/g, "").replace(/^.*\/node_modules\/(?!\.pnpm)/, "npm:").replace(/^.*?\/(?=(packages|apps)\/)/, "").replace(/\?.*$/, "");
const files: unknown[] = [];
const stubbed = new Set<string>();

function exportsOf(code: string, name: string): string {
  const source = ts.createSourceFile(name, code, ts.ScriptTarget.Latest, true, name.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const names = new Set<string>(), stars: string[] = [];
  const bind = (node: ts.BindingName): void => {
    if (ts.isIdentifier(node)) names.add(node.text);
    else for (const element of node.elements) if (ts.isBindingElement(element)) bind(element.name);
  };
  for (const node of source.statements) {
    if (ts.isExportDeclaration(node)) {
      if (node.isTypeOnly) continue;
      if (!node.exportClause) stars.push(node.getText(source));
      else if (ts.isNamedExports(node.exportClause)) for (const element of node.exportClause.elements) { if (!element.isTypeOnly) names.add(element.name.text); }
      else names.add(node.exportClause.name.text);
      continue;
    }
    if (ts.isExportAssignment(node)) { names.add("default"); continue; }
    const modifiers = ts.canHaveModifiers(node) ? ts.getModifiers(node) : undefined;
    if (!modifiers?.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword)) continue;
    if (modifiers.some((modifier) => modifier.kind === ts.SyntaxKind.DefaultKeyword)) { names.add("default"); continue; }
    if (ts.isVariableStatement(node)) for (const declaration of node.declarationList.declarations) bind(declaration.name);
    else if ((ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node) || ts.isEnumDeclaration(node)) && node.name) names.add(node.name.text);
  }
  return [...stars, ...[...names].map((each) => each === "default" ? "export default undefined;" : `const __${each} = undefined; export { __${each} as ${each} };`)].join("\n");
}

const stub = (): Plugin => ({
  name: "measure-stub",
  enforce: "pre",
  load(id) {
    const name = id.replace(/\?.*$/, "");
    if (id.startsWith("\0") || !/\.[cm]?[jt]sx?$/.test(name) || /[?&](worker|url|raw)/.test(id)) return null;
    const edits = replacements.filter((each) => clean(id) === each.file);
    if (edits.length > 0) {
      let code = readFileSync(name, "utf8");
      for (const { from, to } of edits) {
        if (!code.includes(from)) throw new Error(`Nothing to replace in ${clean(id)}`);
        code = code.replace(from, () => to);
      }
      return code;
    }
    if (!patterns.some((pattern) => pattern.test(clean(id)))) return null;
    stubbed.add(clean(id));
    return { code: exportsOf(readFileSync(name, "utf8"), name), moduleSideEffects: false };
  },
});

const measure = (kind: string): Plugin => ({
  name: "measure-modules",
  enforce: "post",
  async generateBundle(_options, bundle) {
    for (const chunk of Object.values(bundle)) {
      if (chunk.type !== "chunk") continue;
      const modules = [];
      for (const [id, module] of Object.entries(chunk.modules)) {
        if (!module.code) continue;
        const small = (await minify(clean(id) + ".js", module.code, { module: true, compress: false })).code || module.code;
        modules.push({ id: clean(id), minified: Buffer.byteLength(small), gzip: gzipSync(small).length, importers: this.getModuleInfo(id)?.importers.map(clean).slice(0, 12) ?? [] });
      }
      files.push({ kind, file: chunk.fileName, bytes: Buffer.byteLength(chunk.code), gzip: gzipSync(chunk.code).length, modules });
    }
  },
  closeBundle() {
    if (kind === "page") writeFileSync(process.env.OUT!, JSON.stringify({ files, stubbed: [...stubbed].sort() }));
  },
});

const base = player as UserConfig;
const workerPlugins = base.worker!.plugins!;
const withoutPackageCheck = (plugins: unknown[]) => (plugins.flat(3) as Plugin[]).filter((plugin) => patterns.length + replacements.length === 0 || !/bundled-packages/.test(plugin?.name ?? ""));
export default {
  ...base,
  plugins: [stub(), ...withoutPackageCheck(base.plugins as unknown[]), measure("page")],
  worker: { ...base.worker, plugins: () => [stub(), ...withoutPackageCheck(workerPlugins() as unknown[]), measure("worker")] },
} satisfies UserConfig;
