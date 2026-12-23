import { NodeMaterial } from "@babylonjs/core/Materials/Node/nodeMaterial";
import type { NodeMaterialBlock } from "@babylonjs/core/Materials/Node/nodeMaterialBlock";
import type { NodeMaterialBuildState } from "@babylonjs/core/Materials/Node/nodeMaterialBuildState";

/** The graph walks of Babylon's NodeMaterial build that `buildEachBlockOnce` stands in front of. */
type BuildWalk = {
  _initializeBlock(node: NodeMaterialBlock, state: NodeMaterialBuildState, otherStage: NodeMaterialBlock[], autoConfigure?: boolean): void;
  _finishBuildProcess(...args: unknown[]): void;
  _resetDualBlocks(node: NodeMaterialBlock, id: number): void;
};

let installed = false;

/**
 * Makes a NodeMaterial build visit each block once per stage. Babylon's walks follow every path from the outputs to
 * each block, so a value several nodes read was initialized once per path, and the count multiplied down the graph:
 * a lit Material initialized its bones, morph and transform blocks about fifty times, each time asking the browser for
 * four shader modules it had loaded long ago (a Play start of the Feature Test's main Scene asked 46,000 times). A second
 * visit changes nothing: a block's initialization only declares names and starts that load, it was attached and
 * configured the first time, and the lists the walks fill are read one block at a time by a build that skips a block
 * it has built. The generated code is the same.
 */
export function buildEachBlockOnce(): void {
  if (installed) return;
  installed = true;
  const prototype = NodeMaterial.prototype as unknown as BuildWalk;
  const { _initializeBlock, _finishBuildProcess, _resetDualBlocks } = prototype;
  // Each build makes a new state per stage, so a rebuild starts over.
  const initialized = new WeakMap<NodeMaterialBuildState, Set<NodeMaterialBlock>>();
  prototype._initializeBlock = function (node, state, otherStage, autoConfigure) {
    let visited = initialized.get(state);
    if (!visited) initialized.set(state, visited = new Set());
    if (visited.has(node)) return;
    visited.add(node);
    _initializeBlock.call(this, node, state, otherStage, autoConfigure);
  };
  // The reset marks every block both stages build as not built yet, once, between the two stages.
  let reset: Set<NodeMaterialBlock> | null = null;
  prototype._finishBuildProcess = function (...args) {
    const outer = reset;
    reset = new Set();
    try {
      _finishBuildProcess.apply(this, args);
    } finally {
      reset = outer;
    }
  };
  prototype._resetDualBlocks = function (node, id) {
    if (reset?.has(node)) return;
    reset?.add(node);
    _resetDualBlocks.call(this, node, id);
  };
}
