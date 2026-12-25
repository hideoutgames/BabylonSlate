import type { InputBlock } from "@babylonjs/core/Materials/Node/Blocks/Input/inputBlock";
import type { NodeMaterial } from "@babylonjs/core/Materials/Node/nodeMaterial";
import type { Material } from "@babylonjs/core/Materials/material";
import { lowerMaterialDocument, type MaterialDocument, type MaterialFunctionDocument } from "@haptic/shader-graph";
import { materialOperationBlockName } from "../material-compiler";
import { MaterialRecordReadBlock } from "../material-record";

/**
 * The name the compiler gives the block realizing `nodeId` of `doc` (`materialOperationBlockName`: its plan position,
 * never its id). `nodeId` is the operation id: a node of a called Material Function is `callId/innerId`.
 */
export function nodeBlockName(doc: MaterialDocument, nodeId: string, functions: Record<string, MaterialFunctionDocument> = {}): string {
  const lowered = lowerMaterialDocument(doc, { functions });
  if (!lowered.ok) throw new Error(`lowering failed: ${lowered.diagnostics.map((row) => row.code).join(", ")}`);
  const index = lowered.plan.operations.findIndex((operation) => operation.id === nodeId);
  if (index < 0) throw new Error(`No operation realizes node "${nodeId}"`);
  return materialOperationBlockName(index);
}

/**
 * The value `material` draws in the block called `name`: a uniform's or constant's own, or the Material's slot of its
 * record, which Materials drawing one graph (`copyCompiledMaterial`) each hold for themselves.
 */
export function drawnBlock(material: Material | null, name: string): { value: unknown } {
  const block = (material as NodeMaterial).getBlockByName(name);
  return { value: block instanceof MaterialRecordReadBlock ? block.valueIn(material!) : (block as InputBlock).value };
}
