import type { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import type { Effect } from "@babylonjs/core/Materials/effect";
import { FragmentOutputBlock } from "@babylonjs/core/Materials/Node/Blocks/Fragment/fragmentOutputBlock";
import { InputBlock } from "@babylonjs/core/Materials/Node/Blocks/Input/inputBlock";
import { TransformBlock } from "@babylonjs/core/Materials/Node/Blocks/transformBlock";
import { VertexOutputBlock } from "@babylonjs/core/Materials/Node/Blocks/Vertex/vertexOutputBlock";
import { NodeMaterialSystemValues } from "@babylonjs/core/Materials/Node/Enums/nodeMaterialSystemValues";
import { NodeMaterial } from "@babylonjs/core/Materials/Node/nodeMaterial";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { afterEach, describe, expect, it } from "vitest";
import { tokenedSourceCount } from "./effect-source-tokens";
import { createTestEngine } from "./test-support/test-engine";

const handles: ReturnType<typeof createTestEngine>[] = [];
afterEach(() => {
  for (const { scene, engine } of handles.splice(0)) {
    scene.dispose();
    engine.dispose();
  }
});

function fixture() {
  const handle = createTestEngine();
  handles.push(handle);
  return handle;
}

const compiledKeys = (engine: NullEngine) => Object.keys((engine as unknown as { _compiledEffects: Record<string, Effect> })._compiledEffects);

/** Source text of `size` characters, a new string each time as a rebuilt Material makes one. */
const shader = (mark: string, size = 20_000) => [`// ${mark}\n`, ..."void main() {}\n".repeat(Math.ceil(size / 15))].join("");

function request(engine: NullEngine, vertex: string, fragment: string, defines = "#define A\n"): Effect {
  return engine.createEffect({ vertex: "graph", fragment: "graph", vertexSource: vertex, fragmentSource: fragment },
    { attributes: ["position"], uniformsNames: [], uniformBuffersNames: [], samplers: [], defines, fallbacks: null, onCompiled: null, onError: null } as never, engine);
}

describe("Effects made from shader source", () => {
  it("share a program for equal sources and defines, and none for others, under short keys", () => {
    const { engine } = fixture();
    const before = new Set(compiledKeys(engine));
    const effect = request(engine, shader("v"), shader("f"));
    expect(request(engine, shader("v"), shader("f"))).toBe(effect);
    const others = [
      request(engine, shader("v"), shader("f"), "#define B\n"),
      request(engine, shader("v"), shader("other")),
      request(engine, shader("other"), shader("f")),
      // The same two texts the other way round.
      request(engine, shader("f"), shader("v")),
    ];
    expect(new Set([effect, ...others]).size).toBe(5);
    const keys = compiledKeys(engine).filter((key) => !before.has(key));
    expect(keys).toHaveLength(5);
    expect(Math.max(...keys.map((key) => key.length))).toBeLessThan(100);
  });

  it("hold a source no longer than an Effect uses it, and never find an Effect of an earlier one", () => {
    const { engine } = fixture();
    const held = tokenedSourceCount(engine);
    const first = request(engine, shader("v"), shader("f"));
    const second = request(engine, shader("v"), shader("f2"));
    expect(tokenedSourceCount(engine)).toBe(held + 3);
    request(engine, shader("v"), shader("f")).dispose();
    expect(tokenedSourceCount(engine)).toBe(held + 3);
    first.dispose();
    expect(first.isDisposed).toBe(true);
    expect(tokenedSourceCount(engine)).toBe(held + 2);
    const again = request(engine, shader("v"), shader("f"));
    expect(again).not.toBe(first);
    expect(request(engine, shader("v"), shader("f"))).toBe(again);
    again.dispose(true);
    second.dispose(true);
    expect(tokenedSourceCount(engine)).toBe(held);
  });

  it("leave an Effect of named shaders, or one named by its caller, as Babylon finds it", () => {
    const { engine } = fixture();
    const held = tokenedSourceCount(engine);
    const options = { attributes: [], uniformsNames: [], uniformBuffersNames: [], samplers: [], defines: "", fallbacks: null, onCompiled: null, onError: null } as never;
    engine.createEffect({ vertex: "own", fragment: "own", vertexSource: shader("v"), fragmentSource: shader("f"), vertexToken: "own", fragmentToken: "own" }, options, engine);
    engine.createEffect("color", options, engine);
    expect(compiledKeys(engine)).toEqual(expect.arrayContaining(["own+own@", "color+color@"]));
    expect(tokenedSourceCount(engine)).toBe(held);
  });

  it("name a NodeMaterial's program without its source, one program for equal Materials", async () => {
    const { engine, scene } = fixture();
    const colour = async (value: Color3) => {
      const material = new NodeMaterial("paint", scene);
      const position = new InputBlock("position");
      position.setAsAttribute("position");
      const viewProjection = new InputBlock("worldViewProjection");
      viewProjection.setAsSystemValue(NodeMaterialSystemValues.WorldViewProjection);
      const transform = new TransformBlock("toClip"), vertexOutput = new VertexOutputBlock("vertexOutput");
      position.output.connectTo(transform.vector);
      viewProjection.output.connectTo(transform.transform);
      transform.output.connectTo(vertexOutput.vector);
      const paint = new InputBlock("colour"), fragmentOutput = new FragmentOutputBlock("fragmentOutput");
      paint.value = value;
      paint.output.connectTo(fragmentOutput.rgb);
      material.addOutputNode(vertexOutput);
      material.addOutputNode(fragmentOutput);
      const built = new Promise<void>((resolve) => material.onBuildObservable.addOnce(() => resolve()));
      material.build();
      await built;
      return material;
    };
    const before = new Set(compiledKeys(engine));
    const effects = (await Promise.all([colour(Color3.Red()), colour(Color3.Red())])).map((material, index) => {
      const mesh = MeshBuilder.CreateBox(`box${index}`, {}, scene);
      mesh.material = material;
      material.isReadyForSubMesh(mesh, mesh.subMeshes[0]!);
      return mesh.subMeshes[0]!.effect;
    });
    expect(effects[0]).toBeTruthy();
    expect(effects[1]).toBe(effects[0]);
    const keys = compiledKeys(engine).filter((key) => !before.has(key));
    expect(keys).toHaveLength(1);
    for (const key of keys) expect(key).not.toContain("void main");
  });
});
