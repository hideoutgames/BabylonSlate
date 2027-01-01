// Lists the tests of a Verify run's unit jobs above a duration, with the time limit each has in its source at that commit.
import { readFileSync } from "node:fs"; import { execFileSync } from "node:child_process"; import { createRequire } from "node:module";
const ts = createRequire(new URL("../../package.json", import.meta.url))("typescript");
const [dir, sha, min, ...runs] = process.argv.slice(2); const JOBS = ["unit-packages", "unit-editor-dom", "unit-editor-logic"];
const seen = new Map();
for (const run of runs) for (const job of JOBS) { let file = null, text; try { text = readFileSync(`${dir}/${run}-${job}.log`, "utf8"); } catch { continue; }
  for (const raw of text.split("\n")) { const line = raw.replace(/\x1b\[[0-9;]*m/g, "").replace(/^\S+Z /, "").trimEnd();
    const f = /^\s*[✓❯×]\s+\S+\s+(\S+\.test\.tsx?) \(/.exec(line); if (f) { file = f[1]; continue; }
    const t = /^\s+[✓×] (.*?)(?: (\d+)ms)$/.exec(line); if (!t || !file) continue;
    const key = `${file}\0${t[1].replace(/ \(retry x\d+\)$/, "")}`; const e = seen.get(key) ?? { job, file, title: t[1], ms: {} }; e.ms[run] = Math.max(e.ms[run] ?? 0, +t[2]); seen.set(key, e); } }
const sources = new Map();
function limits(file) { if (sources.has(file)) return sources.get(file); let text; try { text = execFileSync("git", ["show", `${sha}:${file}`], { encoding: "utf8", maxBuffer: 1e8 }); } catch { sources.set(file, null); return null; }
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS); const out = []; const consts = new Map();
  const num = (n) => n && ts.isNumericLiteral(n) ? +n.text.replace(/_/g, "") : n && ts.isIdentifier(n) ? consts.get(n.text) ?? NaN : n && ts.isObjectLiteralExpression(n) ? num(n.properties.find((p) => p.name?.getText() === "timeout")?.initializer) : undefined;
  const visit = (n, inherited) => { if (ts.isVariableDeclaration(n) && n.initializer && ts.isNumericLiteral(n.initializer)) consts.set(n.name.getText(), +n.initializer.text.replace(/_/g, ""));
    let own = inherited; if (ts.isCallExpression(n)) { const callee = n.expression.getText(); if (/vi\.setConfig$/.test(callee)) { const m = /testTimeout:\s*([\d_]+)/.exec(n.getText()); if (m) out.file = +m[1].replace(/_/g, ""); }
      const head = callee.split(/[.(]/)[0]; if (["it", "test", "describe"].includes(head) && n.arguments.length > 1 && (ts.isStringLiteralLike(n.arguments[0]) || ts.isTemplateExpression(n.arguments[0]))) { const given = n.arguments.slice(1).map(num).find((v) => v !== undefined); own = given ?? inherited;
        if (head !== "describe") { const title = ts.isStringLiteralLike(n.arguments[0]) ? n.arguments[0].text : n.arguments[0].getText().slice(1, -1).replace(/\$\{[^}]*\}/g, "%s"); const re = new RegExp("^" + title.replace(/\s+/g, " ").split(/%[sdifjo#%]|\$[\w.]+/).map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join(".*") + "$"); out.push({ re, len: title.length, limit: own, line: sf.getLineAndCharacterOfPosition(n.getStart()).line + 1 }); } } }
    ts.forEachChild(n, (c) => visit(c, own)); };
  visit(sf, undefined); sources.set(file, out); return out; }
const rows = [];
for (const e of seen.values()) { const first = e.ms[runs[0]] ?? 0; const max = Math.max(...Object.values(e.ms)); if (max <= +min) continue; const l = limits(e.file); const name = e.title.replace(/\s+/g, " "); const leaf = name.split(" > ").at(-1); const hit = l?.filter((x) => x.re.test(name) || x.re.test(leaf)).sort((a, b) => b.len - a.len)[0]; rows.push({ ...e, first, max, limit: hit ? hit.limit ?? l.file ?? null : "?", line: hit?.line }); }
console.log(JSON.stringify(rows));
