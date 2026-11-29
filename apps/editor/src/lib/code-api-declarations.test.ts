import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { ASSET_TYPES } from "@haptic/core";
import { codeNodeApi, codeNodeApiMath } from "./code-api";
import { engineApiDeclarations } from "./code-api-declarations";

/** Type-checks `source` against the declarations; the problems' messages. */
function check(source: string): string[] {
  const dir = mkdtempSync(path.join(tmpdir(), "haptic-api-types-"));
  writeFileSync(path.join(dir, "haptic.d.ts"), engineApiDeclarations(codeNodeApi(), codeNodeApiMath(), ASSET_TYPES));
  writeFileSync(path.join(dir, "door.ts"), source);
  const program = ts.createProgram([path.join(dir, "haptic.d.ts"), path.join(dir, "door.ts")], {
    strict: true, noEmit: true, target: ts.ScriptTarget.ES2022, lib: ["lib.es2022.d.ts"], types: [],
  });
  return ts.getPreEmitDiagnostics(program).map((entry) => ts.flattenDiagnosticMessageText(entry.messageText, "\n"));
}

describe("the node API's IDE types", () => {
  it("type loadAsset's result by its type argument, as the node functions taking that asset type accept it", () => {
    expect(check(`
const rock = Engine.Assets.loadAsset<Texture>("assets/Rock.texture.hasset#rock");
Engine.Material.setMaterialTextureParameter(null, "Albedo", rock);
const hero = Engine.Assets.loadAsset<Class>("assets/Hero.class.hasset#hero");
async function spawn() { const actor = await Engine.Actor.spawnActorBlocking(hero); return actor; }
const at: { x: number; y: number; z: number } = Engine.Transform.getActorLocation();
const half: number = Math.lerp(0, 10, 0.5) + Math.floor(2.5);
void spawn; void at; void half;
`)).toEqual([]);
  });

  it("refuse an asset of another type where a node function takes a Texture", () => {
    const problems = check(`
const click = Engine.Assets.loadAsset<Audio>("assets/Click.audio.hasset#click");
Engine.Material.setMaterialTextureParameter(null, "Albedo", click);
`);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(/not assignable to parameter of type 'Texture'/);
  });
});
