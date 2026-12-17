import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { docsContentSecurityPolicy, editorContentSecurityPolicy, inlineScriptHashes, playerContentSecurityPolicy } from "./content-security-policy";

function directives(policy: string): Map<string, string[]> {
  return new Map(policy.split(";").map((part) => part.trim().split(/\s+/)).map(([name, ...values]) => [name!, values]));
}

describe("desktop content security policies", () => {
  it("allows exactly the editor page's inline scripts, by hash", () => {
    const html = `<head><script src="/coi-serviceworker.js"></script>\n<script>boot();</script><style>a{}</style></head>`
      + `<body><script type="module" crossorigin src="/assets/index.js"></script><SCRIPT>\nintro()\n</SCRIPT></body>`;
    const sha = (text: string) => `'sha256-${createHash("sha256").update(text).digest("base64")}'`;
    expect(inlineScriptHashes(html)).toEqual([sha("boot();"), sha("\nintro()\n")]);
    const script = directives(editorContentSecurityPolicy(inlineScriptHashes(html))).get("script-src")!;
    expect(script).toEqual(expect.arrayContaining([sha("boot();"), sha("\nintro()\n")]));
    // A hash source alone never re-enables inline script.
    expect(script).not.toContain("'unsafe-inline'");
  });

  // The HTML parser turns CR LF and lone CR into LF before a script runs, and the browser hashes that text. A Windows
  // checkout (core.autocrlf) builds the packaged index.html with CR LF, whose raw bytes hash differently.
  it("hashes inline scripts with their line breaks as the browser parses them", () => {
    const sha = (text: string) => `'sha256-${createHash("sha256").update(text).digest("base64")}'`;
    expect(inlineScriptHashes("<script>\r\nboot();\r\n</script><script>a();\rb();</script>")).toEqual([sha("\nboot();\n"), sha("a();\nb();")]);
    const editorPage = readFileSync(fileURLToPath(new URL("../../editor/index.html", import.meta.url)), "utf8").replace(/\r\n?/g, "\n");
    expect(inlineScriptHashes(editorPage)).toHaveLength(2);
    expect(inlineScriptHashes(editorPage.replace(/\n/g, "\r\n"))).toEqual(inlineScriptHashes(editorPage));
  });

  it("keeps the editor's plugins, base, forms and embedding shut while frames stay limited to Preview and billing", () => {
    const policy = directives(editorContentSecurityPolicy([]));
    expect(policy.get("object-src")).toEqual(["'none'"]);
    expect(policy.get("frame-ancestors")).toEqual(["'none'"]);
    expect(policy.get("form-action")).toEqual(["'none'"]);
    expect(policy.get("base-uri")).toEqual(["'self'"]);
    expect(policy.get("frame-src")).toContain("app://preview");
    // Its own bundled documentation, which the main process lets subframes load only under /docs/.
    expect(policy.get("frame-src")).toContain("'self'");
    expect(policy.get("frame-src")).not.toContain("https:");
    expect(policy.get("frame-src")).not.toContain("*");
  });

  it("lets only the editor frame the bundled documentation, which runs its own and hashed inline scripts and reaches nothing else", () => {
    const sha = (text: string) => `'sha256-${createHash("sha256").update(text).digest("base64")}'`;
    const policy = directives(docsContentSecurityPolicy(inlineScriptHashes("<script>theme()</script>")));
    expect(policy.get("frame-ancestors")).toEqual(["'self'"]);
    expect(policy.get("script-src")).toEqual(["'self'", sha("theme()")]);
    expect(policy.get("connect-src")).toEqual(["'self'"]);
    expect(policy.get("frame-src")).toEqual(["'none'"]);
    expect(policy.get("form-action")).toEqual(["'none'"]);
    expect(docsContentSecurityPolicy([])).toContain("script-src 'self';");
  });

  it("lets games and Preview connect to any HTTPS or secure WebSocket host but load scripts and frames only from themselves", () => {
    const shared = "default-src 'self'; script-src 'self' 'unsafe-eval' 'wasm-unsafe-eval'; worker-src 'self' blob:; "
      + "style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' data: blob:; font-src 'self' data: blob:; "
      + "connect-src 'self' data: blob: https: wss:; frame-src 'none'; object-src 'none'; base-uri 'self'; form-action 'none'; ";
    // A game behaves the same in Preview as exported: only who may embed it differs.
    expect(playerContentSecurityPolicy("app://babylonslate")).toBe(`${shared}frame-ancestors app://babylonslate`);
    expect(playerContentSecurityPolicy("'none'")).toBe(`${shared}frame-ancestors 'none'`);
    for (const plain of ["http:", "ws:", "*"]) {
      expect(playerContentSecurityPolicy("'none'").split(/[\s;]+/)).not.toContain(plain);
    }
  });

  // The iOS and Android game templates are compiled by Xcode and Gradle, so they hold their own copy of the exported
  // game's policy; this source-read check is the contract that keeps each copy identical to it.
  it.each([
    ["the iOS game template", "../ios-game/HapticGame/HapticGameApp.swift", /static let contentSecurityPolicy = "([^"\\]*)"/],
    ["the Android game template", "../android-game/app/src/main/java/com/haptic/game/GameActivity.java", /CONTENT_SECURITY_POLICY = "([^"\\]*)";/],
  ])("gives %s the exported desktop game's policy", (_name, file, pattern) => {
    const source = readFileSync(fileURLToPath(new URL(file, import.meta.url)), "utf8");
    const copies = [...source.matchAll(new RegExp(pattern, "g"))];
    expect(copies).toHaveLength(1);
    expect(copies[0]![1]).toBe(playerContentSecurityPolicy("'none'"));
  });

  // The web package ships no policy; the hosting page tells hosts which one to set. A host's policy cannot know who
  // embeds the game, so the page leaves out frame-ancestors and must otherwise match the native games' policy.
  it("gives the web hosting page the native games' policy without frame-ancestors", () => {
    const page = readFileSync(fileURLToPath(new URL("../../../docs/publishing/web-hosting.md", import.meta.url)), "utf8");
    const copies = [...page.matchAll(/^default-src .*$/gm)].map(([line]) => line);
    expect(copies).toEqual([playerContentSecurityPolicy("'none'").replace(/; frame-ancestors 'none'$/, "")]);
    expect(copies[0]).not.toContain("frame-ancestors");
  });
});
