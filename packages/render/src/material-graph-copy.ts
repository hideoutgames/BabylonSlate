import { NodeMaterial } from "@babylonjs/core/Materials/Node/nodeMaterial";
import type { NodeMaterialBlock } from "@babylonjs/core/Materials/Node/nodeMaterialBlock";
import type { NodeMaterialConnectionPoint } from "@babylonjs/core/Materials/Node/nodeMaterialBlockConnectionPoint";
import type { NodeMaterialBuildStateSharedData } from "@babylonjs/core/Materials/Node/nodeMaterialBuildStateSharedData";
import { ShaderLanguage } from "@babylonjs/core/Materials/shaderLanguage";
import type { Texture } from "@babylonjs/core/Materials/Textures/texture";
import type { Scene } from "@babylonjs/core/scene";
import type { ResourceLease } from "./resource-cache";

/** What Babylon 9.40's NodeMaterial keeps of its built graph. Re-derive on a pin move (`Materials/Node/nodeMaterial`). */
type GraphState = {
  _sharedData: NodeMaterialBuildStateSharedData | null;
  _vertexCompilationState: unknown;
  _fragmentCompilationState: unknown;
  _vertexOutputNodes: NodeMaterialBlock[];
  _fragmentOutputNodes: NodeMaterialBlock[];
  _optimizers: unknown[];
  _buildId: number;
  _buildWasSuccessful: boolean;
  _buildIsInProgress: boolean;
  _animationFrame: number;
};

/** The lists of the build's shared data that hold blocks a stand-in replaces. */
const BLOCK_LISTS = [
  "textureBlocks", "bindableBlocks", "forcedBindableBlocks", "blocksWithFallbacks", "blocksWithDefines",
  "repeatableContentBlocks", "dynamicUniformBlocks", "blockingBlocks",
] as const satisfies ReadonlyArray<keyof NodeMaterialBuildStateSharedData>;

/** A sampling block's own state of the texture it draws (`QualityImageSourceBlock`, `QualityTextureBlock`), unset. */
const UNSET_TEXTURE_STATE = {
  _texture: null, variant: null, qualityLease: undefined, qualitySource: undefined, qualityAnisotropy: undefined,
};

type TexturedBlock = NodeMaterialBlock & { texture: Texture | null };
type BlockInternals = { _inputs: NodeMaterialConnectionPoint[] };

/** One Texture Parameter's stand-ins in a copy: its image source and every block that samples from it. */
interface TextureStandIns {
  readonly source: TexturedBlock;
  readonly blocks: ReadonlyMap<NodeMaterialBlock, NodeMaterialBlock>;
}

/**
 * A block that is `block` in everything but the texture it draws: names, defines and connections are read through to the
 * built block, and what a write changes stays on the stand-in.
 */
function standInFor<T extends NodeMaterialBlock>(block: T): T {
  return Object.assign(Object.create(block) as T, UNSET_TEXTURE_STATE);
}

function createTextureStandIns(built: TexturedBlock): TextureStandIns {
  const source = standInFor(built);
  const blocks = new Map<NodeMaterialBlock, NodeMaterialBlock>([[built, source]]);
  for (const output of built.outputs) for (const { ownerBlock: reader } of output.endpoints) {
    if (blocks.has(reader)) continue;
    const standIn = standInFor(reader);
    // A sample asks its input for the image source: that one input answers with the copy's.
    (standIn as unknown as BlockInternals)._inputs = reader.inputs.map((input) => {
      const connected = input.connectedPoint;
      if (connected?.ownerBlock !== built) return input;
      return Object.create(input, {
        _connectedPoint: { value: Object.create(connected, { _ownerBlock: { value: source } }) as unknown },
      }) as NodeMaterialConnectionPoint;
    });
    blocks.set(reader, standIn);
  }
  // Until a texture is given, the copy samples what the graph does.
  source.texture = built.texture;
  return { source, blocks };
}

/**
 * A NodeMaterial without a graph of its own: it draws the built graph of another (`graph`), sharing its blocks, shader
 * code, defines and build id, and so its programs. What Babylon keeps per Material (render state, freezing, bind
 * observers, draw wrappers) stays its own. Blocks receive the drawing Material when they bind, so
 * `MaterialRecordReadBlock` binds the copy's record; a Texture Parameter the copy sets draws through stand-ins for the
 * blocks that sample it (`textureOf`), which hold the copy's texture and anisotropy variant.
 *
 * `constructor` answers `NodeMaterial`: a copy is one wherever a policy asks for exactly that type.
 */
export class MaterialGraphCopy extends NodeMaterial {
  /** The Material whose graph draws; undefined while Babylon constructs the copy, and once it is disposed. */
  declare graph: NodeMaterial | undefined;
  private declare standIns: Map<NodeMaterialBlock, TextureStandIns> | undefined;
  /** `graph`'s shared data and blocks with the stand-ins in place, for the build and stand-ins they were made from. */
  private declare view: {
    from: NodeMaterialBuildStateSharedData; standIns: number; sharedData: NodeMaterialBuildStateSharedData; blocks: NodeMaterialBlock[];
  } | undefined;

  constructor(name: string, scene: Scene, graph: NodeMaterial) {
    super(name, scene, { shaderLanguage: ShaderLanguage.GLSL });
    this.graph = graph;
    this.mode = graph.mode;
  }

  /** The graph's blocks as the copy draws them. A new array only when the graph was rebuilt or a stand-in was made since. */
  drawnBlocks(): NodeMaterialBlock[] {
    return this.graphView()?.blocks ?? this.graph?.attachedBlocks ?? [];
  }

  /** The build's shared data as the copy draws it (`_sharedData`). */
  drawnSharedData(): NodeMaterialBuildStateSharedData | null {
    return this.graphView()?.sharedData ?? (this.graph as unknown as GraphState | undefined)?._sharedData ?? null;
  }

  /** What the copy draws in `block`'s place: a stand-in, or `block` itself. */
  drawn<T extends NodeMaterialBlock>(block: T): T {
    for (const { blocks } of this.standIns?.values() ?? []) {
      const standIn = blocks.get(block);
      if (standIn) return standIn as T;
    }
    return block;
  }

  /** The copy's own image source for the built image source `block` of a Texture Parameter. */
  textureOf(block: NodeMaterialBlock): { texture: Texture | null } {
    this.standIns ??= new Map();
    let made = this.standIns.get(block);
    if (!made) this.standIns.set(block, (made = createTextureStandIns(block as TexturedBlock)));
    return made.source;
  }

  private graphView() {
    const state = this.graph as unknown as GraphState | undefined;
    const from = state?._sharedData;
    if (!this.standIns || !from) return undefined;
    if (this.view?.from === from && this.view.standIns === this.standIns.size) return this.view;
    const drawn = (block: NodeMaterialBlock) => this.drawn(block);
    const sharedData = Object.create(from) as NodeMaterialBuildStateSharedData;
    for (const list of BLOCK_LISTS) (sharedData[list] as NodeMaterialBlock[]) = (from[list] as NodeMaterialBlock[]).map(drawn);
    const view = { from, standIns: this.standIns.size, sharedData, blocks: this.graph!.attachedBlocks.map(drawn) };
    // A build fills its lists over several task turns.
    if (!state._buildIsInProgress) this.view = view;
    return view;
  }

  /** The graph is another Material's: its owner builds it. */
  override build(): void {
    throw new Error(`Material "${this.name}" draws a shared graph, which only its owner builds.`);
  }

  override dispose(forceDisposeEffect?: boolean, _forceDisposeTextures?: boolean, notBoundToMesh?: boolean): void {
    // Each sample holds a lease of its anisotropy variant. Its own `dispose` would also dispose the built block's pins.
    for (const { source, blocks } of this.standIns?.values() ?? []) {
      for (const block of blocks.values()) (block as { qualityLease?: ResourceLease<Texture> }).qualityLease?.release();
      if (source.texture) source.texture = null;
    }
    this.standIns = undefined;
    this.view = undefined;
    // Babylon disposes the blocks a NodeMaterial lists: the graph's are not this one's.
    this.graph = undefined;
    super.dispose(forceDisposeEffect, false, notBoundToMesh);
  }
}

/** The state a copy reads from its graph, and what it answers with without one. Writes are the graph's own business. */
const DETACHED: Partial<GraphState> = {
  _vertexCompilationState: null, _fragmentCompilationState: null, _buildId: -1, _buildWasSuccessful: false, _buildIsInProgress: false,
};
const prototype = MaterialGraphCopy.prototype as unknown as MaterialGraphCopy & GraphState;
for (const key of ["_vertexCompilationState", "_fragmentCompilationState", "_buildId", "_buildWasSuccessful", "_buildIsInProgress"] as const) {
  Object.defineProperty(prototype, key, {
    configurable: true,
    get(this: MaterialGraphCopy) { return this.graph ? (this.graph as unknown as GraphState)[key] : DETACHED[key]; },
    set() {},
  });
}
for (const key of ["_vertexOutputNodes", "_fragmentOutputNodes", "_optimizers"] as const) {
  Object.defineProperty(prototype, key, {
    configurable: true,
    get(this: MaterialGraphCopy) { return this.graph ? (this.graph as unknown as GraphState)[key] : []; },
    set() {},
  });
}
Object.defineProperties(prototype, {
  attachedBlocks: { configurable: true, get(this: MaterialGraphCopy) { return this.drawnBlocks(); }, set() {} },
  _sharedData: { configurable: true, get(this: MaterialGraphCopy) { return this.drawnSharedData(); }, set() {} },
  // An animated input advances once per frame, however many copies draw the graph.
  _animationFrame: {
    configurable: true,
    get(this: MaterialGraphCopy) { return (this.graph as unknown as GraphState | undefined)?._animationFrame ?? -1; },
    set(this: MaterialGraphCopy, frame: number) { if (this.graph) (this.graph as unknown as GraphState)._animationFrame = frame; },
  },
  constructor: { configurable: true, value: NodeMaterial },
});
