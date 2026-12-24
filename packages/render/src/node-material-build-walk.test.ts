import { AddBlock } from "@babylonjs/core/Materials/Node/Blocks/addBlock";
import { FragmentOutputBlock } from "@babylonjs/core/Materials/Node/Blocks/Fragment/fragmentOutputBlock";
import { InputBlock } from "@babylonjs/core/Materials/Node/Blocks/Input/inputBlock";
import { TransformBlock } from "@babylonjs/core/Materials/Node/Blocks/transformBlock";
import { VertexOutputBlock } from "@babylonjs/core/Materials/Node/Blocks/Vertex/vertexOutputBlock";
import { NodeMaterialSystemValues } from "@babylonjs/core/Materials/Node/Enums/nodeMaterialSystemValues";
import { NodeMaterial } from "@babylonjs/core/Materials/Node/nodeMaterial";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createTestEngine } from "./test-support/test-engine";

const handles: ReturnType<typeof createTestEngine>[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  for (const { scene, engine } of handles.splice(0)) {
    scene.dispose();
    engine.dispose();
  }
});

/** `depth` sums, each adding the one before to itself: 2 to the power `depth` paths lead from the output to the first. */
function doublingMaterial(depth: number) {
  const handle = createTestEngine();
  handles.push(handle);
  const material = new NodeMaterial("doubling", handle.scene);
  const position = new InputBlock("position");
  position.setAsAttribute("position");
  const viewProjection = new InputBlock("worldViewProjection");
  viewProjection.setAsSystemValue(NodeMaterialSystemValues.WorldViewProjection);
  const transform = new TransformBlock("toClip");
  const vertexOutput = new VertexOutputBlock("vertexOutput");
  position.output.connectTo(transform.vector);
  viewProjection.output.connectTo(transform.transform);
  transform.output.connectTo(vertexOutput.vector);
  const colour = new InputBlock("colour");
  colour.value = new Color3(0.001, 0.002, 0.003);
  const sums: AddBlock[] = [];
  for (let index = 0; index < depth; index += 1) {
    const sum = new AddBlock(`sum${index}`);
    const from = index === 0 ? colour.output : sums[index - 1]!.output;
    from.connectTo(sum.left);
    from.connectTo(sum.right);
    sums.push(sum);
  }
  const fragmentOutput = new FragmentOutputBlock("fragmentOutput");
  sums[depth - 1]!.output.connectTo(fragmentOutput.rgb);
  material.addOutputNode(vertexOutput);
  material.addOutputNode(fragmentOutput);
  return { material, sums, transform };
}

const built = (material: NodeMaterial) => new Promise<void>((resolve) => material.onBuildObservable.addOnce(() => resolve()));

describe("a NodeMaterial build", () => {
  // Babylon walked every path: this graph's first sum was initialized 32,768 times, and a lit Material's transforms,
  // bones and morphs about fifty, each asking the browser for shader modules again.
  it("initializes a block that many paths lead to once, on every build, and still builds what it feeds", async () => {
    const { material, sums, transform } = doublingMaterial(16);
    const initialized = [sums[0]!, sums[15]!, transform].map((block) => vi.spyOn(block, "initialize"));
    let done = built(material);
    material.build();
    await done;
    expect(initialized.map((spy) => spy.mock.calls.length)).toEqual([1, 1, 1]);
    const code = material.compiledShaders;
    expect(sums.every((sum) => code.includes(`${sum.output.associatedVariableName} = `))).toBe(true);
    expect(material.attachedBlocks).toEqual(expect.arrayContaining([...sums, transform]));

    done = built(material);
    material.build();
    await done;
    expect(initialized.map((spy) => spy.mock.calls.length)).toEqual([2, 2, 2]);
    expect(material.compiledShaders).toBe(code);
  });
});
