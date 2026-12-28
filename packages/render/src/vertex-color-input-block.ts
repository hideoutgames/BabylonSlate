import { InputBlock } from "@babylonjs/core/Materials/Node/Blocks/Input/inputBlock";
import { NodeMaterialBlockConnectionPointTypes } from "@babylonjs/core/Materials/Node/Enums/nodeMaterialBlockConnectionPointTypes";
import type { NodeMaterialBuildState } from "@babylonjs/core/Materials/Node/nodeMaterialBuildState";

/** What Babylon declares in place of the attribute for a mesh without colors (`VERTEXCOLOR_NME` undefined). */
const MISSING = "vec4 color = vec4(0.);";

/**
 * A mesh's vertex color, white with full alpha for a mesh that has none, as glTF and Unreal take it. Babylon's own
 * reads zero there, which draws black. Compiled for the mesh, so no mesh needs a buffer of white.
 */
export class VertexColorInputBlock extends InputBlock {
  constructor(name: string) {
    super(name, undefined, NodeMaterialBlockConnectionPointTypes.Color4);
    this.setAsAttribute("color");
  }
  protected override _buildBlock(state: NodeMaterialBuildState): void {
    super._buildBlock(state);
    // A fragment that reads it declares the attribute in the vertex stage.
    for (const stage of [state, state._vertexState]) {
      if (stage) stage._attributeDeclaration = stage._attributeDeclaration.replace(MISSING, "vec4 color = vec4(1.);");
    }
  }
}
