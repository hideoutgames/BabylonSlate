import type { InstancesBlock } from "@babylonjs/core/Materials/Node/Blocks/Vertex/instancesBlock";
import { NodeMaterialBlockConnectionPointTypes as Types } from "@babylonjs/core/Materials/Node/Enums/nodeMaterialBlockConnectionPointTypes";
import { NodeMaterialBlockTargets as Targets } from "@babylonjs/core/Materials/Node/Enums/nodeMaterialBlockTargets";
import type { DrawWrapper } from "@babylonjs/core/Materials/drawWrapper";
import type { Effect } from "@babylonjs/core/Materials/effect";
import type { Material } from "@babylonjs/core/Materials/material";
import type { NodeMaterial, NodeMaterialDefines } from "@babylonjs/core/Materials/Node/nodeMaterial";
import { NodeMaterialBlock } from "@babylonjs/core/Materials/Node/nodeMaterialBlock";
import type { NodeMaterialConnectionPoint } from "@babylonjs/core/Materials/Node/nodeMaterialBlockConnectionPoint";
import type { NodeMaterialBuildState } from "@babylonjs/core/Materials/Node/nodeMaterialBuildState";
import type { BaseTexture } from "@babylonjs/core/Materials/Textures/baseTexture";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { SubMesh } from "@babylonjs/core/Meshes/subMesh";
import { RegisterClass } from "@babylonjs/core/Misc/typeStore";

/**
 * The vertex attributes a draw batch's mesh carries its members' world matrices in: the first three rows, a row each.
 * The fourth of an affine matrix is (0, 0, 0, 1), so three attributes carry the whole matrix.
 */
export const DRAW_BATCH_WORLD_KINDS = ["batchWorld0", "batchWorld1", "batchWorld2"] as const;

/**
 * The vertex attributes a draw batch's mesh carries its members' own colour and tint in (`drawBatchValue`): values a
 * member's draw binds, which differ between members that otherwise draw the same.
 */
export const DRAW_BATCH_COLOR_KIND = "batchColor";
export const DRAW_BATCH_TINT_KIND = "batchTint";
/**
 * The vertex attribute a batch of the unlit Material carries each member's texel grid in (`unlitTexelGrid`): the size
 * of the member's image and where it starts on the texture the batch samples.
 */
export const DRAW_BATCH_TEXEL_KIND = "batchTexel";
/**
 * The vertex attribute a batch of the unlit Material carries each member's alpha rule in (`unlitAlphaRule`): cutouts,
 * opaque and blended draws of a Scene Layer's paint order, which all blend, share a draw. Its last value, which says
 * whether vertex colours count, stands in a batch, whose members have none, for which of its textures the member samples
 * (`drawBatchSampled`), also in a text Material's.
 */
export const DRAW_BATCH_ALPHA_KIND = "batchAlpha";
/**
 * The vertex attribute a draw batch's mesh carries what its member's clip leaves in (`DrawBatchClipBlock`): the
 * rectangle's first pixel and the one past its last, of the target's, from its bottom left.
 */
export const DRAW_BATCH_CLIP_KIND = "batchClip";
/**
 * The vertex attributes a batch of a text Material's glyphs carries each glyph's own values in: its rectangle on the
 * atlas, its rectangle in the text's Material space, and its span colour with its visibility.
 */
export const DRAW_BATCH_TEXT_KINDS = ["batchTextAtlasRect", "batchTextMaterialRect", "batchTextTint"] as const;
/**
 * The vertex attributes a batch of the unlit Material's MSDF glyphs carries each glyph's field in (`unlitMsdfField`): its
 * outline's colour and width, and its atlas's distance range and bold weight.
 */
export const DRAW_BATCH_MSDF_KINDS = ["batchMsdf", "batchMsdfField"] as const;

/** The most textures one batch samples: with a Material's own, well inside the sixteen WebGL2 promises. */
export const DRAW_BATCH_TEXTURES = 4;
/**
 * A batch's defines, by the number of textures it samples at least, less one: the first is every batch's, and each other
 * declares and reads one sampler more. So a batch of one texture reads one, as its members do, and one of two reads two.
 * For one vertex layout a batching Material has two programs, its own and a batch's; only where batches may mix textures
 * (`layerdebug mixtextures on`) has one that does five at most (its own and a batch's of one to four).
 */
const DRAW_BATCH_DEFINES = Array.from({ length: DRAW_BATCH_TEXTURES }, (_, index) => index === 0 ? "HAPTIC_BATCH" : `HAPTIC_BATCH_TEXTURES_${index + 1}`);
/**
 * What a batch's members sample: up to the last one any of them does, by the number each vertex carries (null: none
 * samples that one); a single one whatever number they carry; empty while they share the one the batch's mesh binds as a
 * member does.
 */
export type DrawBatchTextures = ReadonlyArray<BaseTexture | null>;

const batchMeshes = new WeakMap<AbstractMesh, DrawBatchTextures>();

/**
 * Marks `mesh` as a draw batch's: its Material draws it with each vertex's own world matrix (`DrawBatchWorldBlock`). It
 * samples `textures`, read at each draw.
 */
export function markDrawBatchMesh(mesh: AbstractMesh, textures: DrawBatchTextures = []): void {
  batchMeshes.set(mesh, textures);
}

/** The textures `mesh` samples as a draw batch's; undefined for any other mesh. */
export function drawBatchTextures(mesh: AbstractMesh): DrawBatchTextures | undefined {
  return batchMeshes.get(mesh);
}

const mixingMaterials = new WeakSet<Material>();

/** Marks a `material` whose draws may batch as one whose batches sample up to `DRAW_BATCH_TEXTURES` (its graph reads them through `drawBatchSampled`). */
export function markMixesBatchTextures(material: Material): void {
  mixingMaterials.add(material);
}

export function mixesBatchTextures(material: Material): boolean {
  return mixingMaterials.has(material);
}

export function isDrawBatchMesh(mesh: AbstractMesh): boolean {
  return batchMeshes.has(mesh);
}

const boundedMaterials = new WeakSet<Material>();

/**
 * Marks an authored `material` whose vertex stage keeps every vertex on its mesh's own geometry (no World Position
 * Offset, no custom or wave stage): a mesh drawing it stays inside its bounds, whatever the Material binds per mesh. A
 * batcher orders its batches around such a draw by where it is, even when it cannot join one.
 */
export function markBoundedMaterial(material: Material): void {
  boundedMaterials.add(material);
}

export function isBoundedMaterial(material: Material): boolean {
  return boundedMaterials.has(material);
}

/** Puts the numbers a Material binds of `mesh` which its batch binds once, as its first member has them. */
export type DrawBatchShared = (mesh: AbstractMesh, put: (value: number) => void) => void;

/** Authored Materials whose draws may batch, whether each is a text's, and what the members of its batches must agree on. */
const batchMaterials = new WeakMap<Material, { text: boolean; shared: DrawBatchShared | null }>();

/**
 * Marks an authored `material` whose draws may batch: but for the world matrix and the overlay style, which a batch
 * carries per vertex, and Receive Shadows, which its members share, it draws every mesh the same (the compiler marks a
 * Scene Layer surface with the stock vertex stage and nothing else bound per mesh). A `text` Material's glyphs each
 * bind values of their own besides, which a batch carries per vertex too (`DRAW_BATCH_TEXT_KINDS`). Of what it binds of
 * the object it draws (`shared`), a batch's members have the same.
 */
export function markDrawBatchMaterial(material: Material, text = false, shared: DrawBatchShared | null = null): void {
  batchMaterials.set(material, { text, shared });
}

export function isDrawBatchMaterial(material: Material): boolean {
  return batchMaterials.has(material);
}

/** Whether `material` is a text's whose glyphs may batch. */
export function isDrawBatchTextMaterial(material: Material): boolean {
  return batchMaterials.get(material)?.text === true;
}

export function drawBatchShared(material: Material): DrawBatchShared | null {
  return batchMaterials.get(material)?.shared ?? null;
}

const batchMembers = new WeakMap<AbstractMesh, AbstractMesh>();
/** Has `batch` bind of the object it draws what `member` does, whose vertices it holds among others'. */
export function standForDrawBatchMember(batch: AbstractMesh, member: AbstractMesh): void {
  batchMembers.set(batch, member);
}
/** The mesh whose object a draw of `mesh` shows: a batch's first member, or `mesh` itself. */
export function drawBatchMember(mesh: AbstractMesh): AbstractMesh {
  return batchMembers.get(mesh) ?? mesh;
}

const BATCH_DEFINES = /#define HAPTIC_BATCH(?:_TEXTURES_\d)?\n/g;

/** How many textures the batch program with these `defines` samples (1 where its Material samples none); 0 for a program that is no batch's. */
export function drawBatchDefined(defines: string): number {
  return defines.match(BATCH_DEFINES)?.length ?? 0;
}

/** `defines` without a batch's own: its members'. */
export function withoutBatchDefines(defines: string): string {
  return defines.replace(BATCH_DEFINES, "");
}

/** The parts of a NodeMaterial that `isReadyForSubMesh` compiles from. */
interface CompiledNodeMaterial {
  _buildId: number;
  _vertexCompilationState: { compilationString: string; attributes: string[]; uniforms: string[]; samplers: string[] };
  _fragmentCompilationState: { compilationString: string };
  maxSimultaneousLights: number;
}

/** The program `subMesh` last drew with in any render pass, with its defines; null for one that has none yet. */
export function drawnProgram(subMesh: SubMesh): { effect: Effect; defines: { [name: string]: unknown; toString(): string } } | null {
  for (const wrapper of (subMesh as unknown as { _drawWrappers: ReadonlyArray<DrawWrapper | undefined> })._drawWrappers)
    if (wrapper?.effect && wrapper.defines && typeof wrapper.defines !== "string") return { effect: wrapper.effect, defines: wrapper.defines as never };
  return null;
}

/**
 * Asks for the program that batches of `count` textures of the draw `subMesh` makes will use, under the key Babylon's own
 * gate will ask for it: the draw's defines and a batch's. Null while the draw has no program itself. The caller disposes it.
 */
export function requestBatchProgram(subMesh: SubMesh, count: number): Effect | null {
  const program = drawnProgram(subMesh);
  if (!program || program.defines.HAPTIC_BATCH === undefined) return null;
  const { effect: own, defines } = program;
  const material = subMesh.getMaterial() as NodeMaterial, compiled = material as unknown as CompiledNodeMaterial;
  DRAW_BATCH_DEFINES.forEach((name, index) => { defines[name] = count > index; });
  const join = defines.toString();
  for (const name of DRAW_BATCH_DEFINES) defines[name] = false;
  const { _vertexCompilationState: vertex, _fragmentCompilationState: fragment } = compiled, name = `nodeMaterial${compiled._buildId}`;
  const engine = material.getScene().getEngine();
  return engine.createEffect(
    { vertex: name, fragment: name, vertexSource: vertex.compilationString, fragmentSource: fragment.compilationString },
    {
      attributes: vertex.attributes, uniformsNames: vertex.uniforms, uniformBuffersNames: own.getUniformBuffersNames(), samplers: vertex.samplers, defines: join,
      fallbacks: null, onCompiled: material.onCompiled ?? null, onError: material.onError ?? null,
      indexParameters: { maxSimultaneousLights: compiled.maxSimultaneousLights }, shaderLanguage: material.shaderLanguage,
    },
    engine,
  );
}

/**
 * Vertex: the world matrix a draw transforms with. A draw batch's mesh (`overlay-draw-batcher.ts`) holds its members'
 * own vertices and, per vertex, the rows of the member's world matrix as its own draw uploads them
 * (`DRAW_BATCH_WORLD_KINDS`). Under `HAPTIC_BATCH` the matrix is built from those, so the vertex stage transforms each
 * vertex with the same expression on the same 32-bit values as the member's draw, whatever its pose. Every other draw
 * passes `world` through, and declares none of the attributes, which only a batch's mesh has buffers for.
 */
export class DrawBatchWorldBlock extends NodeMaterialBlock {
  constructor(name: string) {
    super(name, Targets.Vertex);
    this.registerInput("world", Types.Matrix);
    this.registerOutput("output", Types.Matrix);
  }
  get world(): NodeMaterialConnectionPoint { return this._inputs[0]!; }
  get output(): NodeMaterialConnectionPoint { return this._outputs[0]!; }
  override getClassName(): string { return "DrawBatchWorldBlock"; }

  /** Asked of each draw of an unlit Material in every frame, in a world as in a layer: it makes nothing. */
  override prepareDefines(defines: NodeMaterialDefines, _material: NodeMaterial, mesh?: AbstractMesh): void {
    const textures = mesh && batchMeshes.get(mesh), count = textures ? Math.max(1, textures.length) : 0;
    for (let index = 0; index < DRAW_BATCH_DEFINES.length; index += 1) defines.setValue(DRAW_BATCH_DEFINES[index]!, count > index, true);
  }

  protected override _buildBlock(state: NodeMaterialBuildState): this {
    super._buildBlock(state);
    state.sharedData.blocksWithDefines.push(this);
    for (const kind of DRAW_BATCH_WORLD_KINDS) {
      if (state.attributes.includes(kind)) continue;
      state.attributes.push(kind);
      state._attributeDeclaration += `#ifdef HAPTIC_BATCH\nattribute vec4 ${kind};\n#endif\n`;
    }
    const [x, y, z] = DRAW_BATCH_WORLD_KINDS;
    // Column by column, from the rows.
    const columns = ["x", "y", "z", "w"].map((part) => `vec4(${x}.${part}, ${y}.${part}, ${z}.${part}, ${part === "w" ? "1.0" : "0.0"})`).join(", ");
    state.compilationString += `#ifdef HAPTIC_BATCH\n${state._declareOutput(this.output)} = mat4(${columns});\n#else\n` +
      `${state._declareOutput(this.output)} = ${this.world.associatedVariableName};\n#endif\n`;
    return this;
  }
}
RegisterClass("BABYLON.DrawBatchWorldBlock", DrawBatchWorldBlock);

/** The world matrix of a Material whose draws may batch: `instances`' output, or a draw batch's per-vertex matrix. */
export function drawBatchWorld(name: string, instances: InstancesBlock, blocks: NodeMaterialBlock[]): NodeMaterialConnectionPoint {
  const world = new DrawBatchWorldBlock(`${name}_batchWorld`);
  instances.output.connectTo(world.world);
  blocks.push(world);
  return world.output;
}

/** Hands the vertex attribute `kind` of a draw batch's mesh to the fragment stage, flat (`drawBatchValue`), and returns the varying, which `HAPTIC_BATCH` alone declares. */
function drawBatchVarying(state: NodeMaterialBuildState, kind: string): string {
  const vertex = state._vertexState;
  const varying = `v_${kind}`;
  if (vertex.attributes.includes(kind)) return varying;
  vertex.attributes.push(kind);
  vertex._attributeDeclaration += `#ifdef HAPTIC_BATCH\nattribute vec4 ${kind};\n#endif\n`;
  state._emitVaryingFromString(varying, Types.Vector4, "HAPTIC_BATCH");
  // The declaration is `varying vec4 v;`, which Babylon's processor turns into `flat in/out`.
  const declaration = new RegExp(`(^|\\n)varying (\\w+ ${varying};)`, "g");
  const shared = state.sharedData;
  shared.varyingDeclaration = shared.varyingDeclaration.replace(declaration, "$1flat varying $2");
  shared.varyingDeclarationFragment = shared.varyingDeclarationFragment.replace(declaration, "$1flat varying $2");
  vertex.compilationString += `#ifdef HAPTIC_BATCH\n${varying} = ${kind};\n#endif\n`;
  return varying;
}

const batchSamplers = new Map<string, readonly string[]>();

/** The samplers of a batch's textures after the first, which `sampler` reads. Kept: every batch's draw binds by them. */
export function drawBatchSamplers(sampler: string): readonly string[] {
  return batchSamplers.get(sampler) ?? nameBatchSamplers(sampler);
}

/** Apart from the lookup, which a closure here would have allocate at every call. */
function nameBatchSamplers(sampler: string): readonly string[] {
  const names = Array.from({ length: DRAW_BATCH_TEXTURES - 1 }, (_, index) => `${sampler}Batch${index + 1}`);
  batchSamplers.set(sampler, names);
  return names;
}

/**
 * Fragment: gives `value`, a local that holds `read(sampler)`, what the member's own texture answers under
 * `HAPTIC_BATCH`. Every texture the batch samples (`DRAW_BATCH_DEFINES`) is read, outside any branch and as the member's own draw reads it, and the number each
 * vertex carries picks one: a lookup takes its level and its anisotropic taps from the UV's derivatives, which have to be
 * defined, and a lookup told either (`textureLod`, `textureGrad`) need not answer the same on every device.
 */
export function drawBatchSampled(state: NodeMaterialBuildState, sampler: string, type: Types, value: string, read: (sampler: string) => string): void {
  const which = `${drawBatchVarying(state, DRAW_BATCH_ALPHA_KIND)}.w`;
  const samplers = drawBatchSamplers(sampler);
  samplers.forEach((other, index) => {
    const define = DRAW_BATCH_DEFINES[index + 1]!, own = state._getFreeVariableName(`${value}Batch`);
    state._emit2DSampler(other, `defined(${define})`);
    state.compilationString += `#ifdef ${define}\n${state._declareLocalVar(own, type)} = ${read(other)};\nif (${which} > ${index}.5) { ${value} = ${own}; }\n#endif\n`;
  });
}

/** Binds a batch's textures (`drawBatchTextures`), in place of the first member's own, and `fallback` where no member samples one. */
export function bindDrawBatchTextures(effect: Effect, sampler: string, textures: DrawBatchTextures, own: BaseTexture | null, fallback: BaseTexture | null): void {
  effect.setTexture(sampler, textures.length > 0 ? textures[0] ?? fallback : own);
  const others = drawBatchSamplers(sampler);
  // A place no member samples is bound though: a unit may still hold the target being drawn, or a texture of another kind.
  for (let index = 1; index < textures.length; index += 1) effect.setTexture(others[index - 1]!, textures[index] ?? fallback);
}

/**
 * Fragment, a terminal block of a Material whose draws may batch: under `HAPTIC_BATCH`, drops the pixels outside the
 * member's clip (`DRAW_BATCH_CLIP_KIND`), which the member's own draw scissors away. `gl_FragCoord` and a scissor count a
 * target's pixels from the same corner, and a pixel's centre is a half past its number, so the two leave the same
 * pixels. It comes last in the program: every derivative and lookup is taken as without it, and no colour differs. Any
 * other draw's program has none of it.
 */
export class DrawBatchClipBlock extends NodeMaterialBlock {
  constructor(name: string) {
    super(name, Targets.Fragment);
  }
  override getClassName(): string { return "DrawBatchClipBlock"; }

  protected override _buildBlock(state: NodeMaterialBuildState): this {
    super._buildBlock(state);
    const clip = drawBatchVarying(state, DRAW_BATCH_CLIP_KIND);
    state._injectAtEnd += `#ifdef HAPTIC_BATCH\nif (any(lessThan(gl_FragCoord.xy, ${clip}.xy)) || any(greaterThanEqual(gl_FragCoord.xy, ${clip}.zw))) { discard; }\n#endif\n`;
    return this;
  }
}
RegisterClass("BABYLON.DrawBatchClipBlock", DrawBatchClipBlock);

/**
 * Fragment: a per-mesh vec4 that a draw batch's mesh carries with each vertex instead of binding it. Under `HAPTIC_BATCH`
 * the value is the vertex attribute `kind`, handed on flat: every vertex of a member holds the same value, and a flat
 * varying gives the fragment stage exactly it, where an interpolated one could round. Every other draw reads `bound`,
 * the expression of the value as it binds it. Returns a local that holds the value, for the block's code to use.
 */
export function drawBatchValue(
  state: NodeMaterialBuildState,
  kind: string,
  bound: string,
  alternate?: { define: string; varying: string },
): string {
  const varying = drawBatchVarying(state, kind);
  const local = state._getFreeVariableName(`${kind}Value`);
  const declared = state._declareLocalVar(local, Types.Vector4);
  state.compilationString += `#ifdef HAPTIC_BATCH\n${declared} = ${varying};\n`
    + (alternate ? `#elif defined(${alternate.define})\n${declared} = ${alternate.varying};\n` : "")
    + `#else\n${declared} = ${bound};\n#endif\n`;
  return local;
}
