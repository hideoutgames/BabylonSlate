import { InputBlock } from "@babylonjs/core/Materials/Node/Blocks/Input/inputBlock";
import { BonesBlock } from "@babylonjs/core/Materials/Node/Blocks/Vertex/bonesBlock";
import { InstancesBlock } from "@babylonjs/core/Materials/Node/Blocks/Vertex/instancesBlock";
import { MorphTargetsBlock } from "@babylonjs/core/Materials/Node/Blocks/Vertex/morphTargetsBlock";
import { VertexOutputBlock } from "@babylonjs/core/Materials/Node/Blocks/Vertex/vertexOutputBlock";
import { TransformBlock } from "@babylonjs/core/Materials/Node/Blocks/transformBlock";
import {
  NodeMaterialBlockConnectionPointTypes,
} from "@babylonjs/core/Materials/Node/Enums/nodeMaterialBlockConnectionPointTypes";
import { NodeMaterialSystemValues } from "@babylonjs/core/Materials/Node/Enums/nodeMaterialSystemValues";
import type { NodeMaterialBlock } from "@babylonjs/core/Materials/Node/nodeMaterialBlock";
import type { MaterialPlumbing } from "./material-block-registry";
import { drawBatchWorld } from "./draw-batch-world-block";
import { SpriteBatchVertexBlock } from "./sprite-batch-block";
import { ViewVectorBlock } from "./view-vector-block";
function matrixInput(
  name: string,
  systemValue: NodeMaterialSystemValues,
): InputBlock {
  const block = new InputBlock(
    // Babylon's floating-origin adapter recognizes u_World/u_View prefixes.
    // Keep the system matrix first; authored material names may be arbitrary.
    `${NodeMaterialSystemValues[systemValue]}_${name}`,
    undefined,
    NodeMaterialBlockConnectionPointTypes.Matrix,
  );
  block.setAsSystemValue(systemValue);
  return block;
}

/** Vertex transform and world geometry shared by surfaces and coverage passes. */
export function createSurfacePlumbing(
  name: string,
  created: NodeMaterialBlock[],
  plumbing: MaterialPlumbing,
  options?: { spriteBatch?: boolean },
): NodeMaterialBlock[] {
  const position = new InputBlock(
    `${name}_position`,
    undefined,
    NodeMaterialBlockConnectionPointTypes.Vector3,
  );
  position.setAsAttribute("position");
  const normal = new InputBlock(
    `${name}_normal`,
    undefined,
    NodeMaterialBlockConnectionPointTypes.Vector3,
  );
  normal.setAsAttribute("normal");
  const uv = new InputBlock(
    `${name}_uv`,
    undefined,
    NodeMaterialBlockConnectionPointTypes.Vector2,
  );
  uv.setAsAttribute("uv");

  const world = matrixInput(`${name}_world`, NodeMaterialSystemValues.World);
  const instances = new InstancesBlock(`${name}_instances`);
  world.output.connectTo(instances.world);
  const bones = new BonesBlock(`${name}_bones`);
  // A draw batch's mesh carries its members' world matrices per vertex.
  const meshWorld = drawBatchWorld(name, instances, created);
  meshWorld.connectTo(bones.world);
  const indicesExtra = new InputBlock(`${name}_indicesExtra`);
  indicesExtra.setAsAttribute("matricesIndicesExtra");
  indicesExtra.output.connectTo(bones.matricesIndicesExtra);
  const weightsExtra = new InputBlock(`${name}_weightsExtra`);
  weightsExtra.setAsAttribute("matricesWeightsExtra");
  weightsExtra.output.connectTo(bones.matricesWeightsExtra);
  const morph = new MorphTargetsBlock(`${name}_morphTargets`);
  position.output.connectTo(morph.position);
  normal.output.connectTo(morph.normal);
  uv.output.connectTo(morph.uv);
  let localPosition = morph.positionOutput;
  let localUv = morph.uvOutput;
  if (options?.spriteBatch) {
    const spriteBatch = new SpriteBatchVertexBlock(`${name}_spriteBatch`);
    localPosition.connectTo(spriteBatch.position);
    localUv.connectTo(spriteBatch.uv);
    localPosition = spriteBatch.positionOutput;
    localUv = spriteBatch.uvOutput;
    created.push(spriteBatch);
  }
  const viewProjection = matrixInput(
    `${name}_viewProjection`,
    NodeMaterialSystemValues.ViewProjection,
  );
  const view = matrixInput(`${name}_view`, NodeMaterialSystemValues.View);
  const projection = matrixInput(`${name}_projection`, NodeMaterialSystemValues.Projection);
  const cameraPosition = new InputBlock(
    `${name}_cameraPosition`,
    undefined,
    NodeMaterialBlockConnectionPointTypes.Vector3,
  );
  cameraPosition.setAsSystemValue(NodeMaterialSystemValues.CameraPosition);

  const worldPosition = new TransformBlock(`${name}_worldPos`);
  localPosition.connectTo(worldPosition.vector);
  bones.output.connectTo(worldPosition.transform);

  const clipPosition = new TransformBlock(`${name}_clipPos`);
  viewProjection.output.connectTo(clipPosition.transform);

  const worldNormal = new TransformBlock(`${name}_worldNormal`);
  worldNormal.transformAsDirection = true;
  morph.normalOutput.connectTo(worldNormal.vector);
  bones.output.connectTo(worldNormal.transform);

  const viewDirection = new ViewVectorBlock(`${name}_viewDirection`);
  worldPosition.output.connectTo(viewDirection.worldPosition);
  cameraPosition.output.connectTo(viewDirection.cameraPosition);
  view.output.connectTo(viewDirection.view);
  projection.output.connectTo(viewDirection.projection);

  const vertexOutput = new VertexOutputBlock(`${name}_vertexOutput`);
  clipPosition.output.connectTo(vertexOutput.vector);

  created.push(
    position,
    normal,
    uv,
    world,
    instances,
    bones,
    indicesExtra,
    weightsExtra,
    morph,
    viewProjection,
    view,
    projection,
    cameraPosition,
    worldPosition,
    clipPosition,
    worldNormal,
    viewDirection,
    vertexOutput,
  );

  plumbing.worldPosition = worldPosition.output;
  plumbing.restWorldPosition = worldPosition.output;
  plumbing.position = localPosition;
  plumbing.localNormal = morph.normalOutput;
  plumbing.world = bones.output;
  plumbing.meshWorld = meshWorld;
  plumbing.localTangent = morph.tangentOutput;
  plumbing.clipPosition = clipPosition.vector;
  plumbing.worldNormal = worldNormal.xyz;
  plumbing.worldNormal4 = worldNormal.output;
  plumbing.cameraPosition = cameraPosition.output;
  plumbing.viewDirection = viewDirection.output;
  plumbing.uv = localUv;
  plumbing.uv2 = morph.uv2Output;
  plumbing.view = view.output;
  plumbing.projection = projection.output;
  plumbing.viewProjection = viewProjection.output;
  return [vertexOutput];
}
