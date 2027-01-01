import { afterEach, describe, expect, it, vi } from "vitest";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { Constants } from "@babylonjs/core/Engines/constants";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import type { BaseTexture } from "@babylonjs/core/Materials/Textures/baseTexture";
import { RawTexture } from "@babylonjs/core/Materials/Textures/rawTexture";
import { Scene } from "@babylonjs/core/scene";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import type { AbstractEngine } from "@babylonjs/core/Engines/abstractEngine";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { NodeMaterial } from "@babylonjs/core/Materials/Node/nodeMaterial";
import { drawsAlphaCoverage } from "./alpha-to-coverage";
import { limitSceneColorGlsl } from "./scene-color-limit";
import { isDrawBatchMesh, markDrawBatchMesh } from "./draw-batch-world-block";
import { acquireAuthoredMaterialVariant } from "./material-compiler";
import { materialIneligibility } from "./instance-pool";
import { unlitAlphaUse, unlitBinding, unlitTexelGrid } from "./unlit-material-blocks";
import { ensureLatticeShadowAdapter, releaseLatticeShadowAdapter } from "./lattice-deformer-binding";
import { applyOverlayVisualStyle, overlayVisualStyle, setOverlayInheritedOpacity } from "./overlay-visual-style";
import { configureOverlayPaintOrder, OverlayPaintOrder, setOverlayHardCutouts } from "./overlay-paint-order";
import { RENDERING_GROUP } from "./sorting";
import { hasStockVertexStage } from "./shadow-material-policy";
import { drawsOnlyBlended } from "./shadow-mesh-policy";
import { isWorldSpriteBatchMesh, markWorldSpriteBatchMesh } from "./sprite-batch-block";
import { isUnlitMaterial, setUnlitMaterial, unlitMaterial, type UnlitBinding, type UnlitMaterialKey } from "./unlit-material";

const handles: Array<{ dispose: () => void }> = [];
afterEach(() => { while (handles.length) handles.pop()!.dispose(); });

function scene(): Scene {
  const engine = new NullEngine();
  const value = new Scene(engine);
  handles.push(engine, value);
  // Disposed scene first, then its engine.
  handles.reverse();
  return value;
}

const world: UnlitMaterialKey = { textured: true, backFaceCulling: false, fog: true, role: "world" };
const solid: UnlitMaterialKey = { textured: false, backFaceCulling: true, fog: true, role: "world" };

function texture(target: Scene): Texture {
  const value = RawTexture.CreateRGBATexture(new Uint8Array([255, 0, 0, 255]), 1, 1, target, false, false, Texture.NEAREST_SAMPLINGMODE);
  // NullEngine never uploads, so its textures never report ready.
  value.isReady = () => true;
  return value;
}

function binding(overrides: Partial<UnlitBinding> = {}): UnlitBinding {
  return { texture: null, color: [1, 1, 1], alpha: 1, cutoff: 0, blend: false, textureAlpha: true, ...overrides };
}

/** The build finishes once its blocks' shader code has loaded. */
async function built(material: NodeMaterial): Promise<void> {
  await vi.waitFor(() => expect((material as unknown as { _buildWasSuccessful: boolean })._buildWasSuccessful).toBe(true));
}

async function ready(material: NodeMaterial, mesh: Mesh): Promise<void> {
  await vi.waitFor(() => expect(material.isReadyForSubMesh(mesh, mesh.subMeshes[0]!)).toBe(true));
}

function effectCount(engine: AbstractEngine): number {
  return Object.keys((engine as unknown as { _compiledEffects: Record<string, unknown> })._compiledEffects).length;
}

/** The end of a program that may draw a batch. */
const BATCH_CLIP = "#ifdef HAPTIC_BATCH if (any(lessThan(gl_FragCoord.xy, v_batchClip.xy)) || any(greaterThanEqual(gl_FragCoord.xy, v_batchClip.zw))) { discard; } #endif }";

describe("unlit Material", () => {
  it("shares one instance per key and one program per texturing across keys", async () => {
    const target = scene();
    const a = unlitMaterial(target, world);
    expect(unlitMaterial(target, { ...world })).toBe(a);
    const helper = unlitMaterial(target, { ...world, role: "helper", fog: false });
    expect(helper).not.toBe(a);
    expect(helper.fogEnabled).toBe(false);
    expect(a.backFaceCulling).toBe(false);
    const other = unlitMaterial(target, solid);
    for (const material of [a, helper, other]) await built(material);
    // Render state differs, the code does not: the same program.
    expect(helper.buildId).toBe(a.buildId);
    expect(other.buildId).not.toBe(a.buildId);
    expect(isUnlitMaterial(a)).toBe(true);
  });

  it("draws meshes of different vertex layouts and bindings with one Effect, and binding changes compile nothing", async () => {
    const target = scene();
    const plane = MeshBuilder.CreatePlane("plane", {}, target);
    const box = MeshBuilder.CreateBox("box", {}, target);
    // Extra attributes the surface never reads: they must not split the program.
    box.setVerticesData(VertexBuffer.UV2Kind, new Float32Array(box.getTotalVertices() * 2));
    const red = texture(target), blue = texture(target);
    const material = setUnlitMaterial(plane, world, binding({ texture: red }));
    expect(setUnlitMaterial(box, world, binding({ texture: blue, color: [0.5, 0.5, 0.5], alpha: 0.5 }))).toBe(material);
    await ready(material, plane);
    await ready(material, box);
    expect(box.subMeshes[0]!.effect).toBe(plane.subMeshes[0]!.effect);
    const effects = effectCount(target.getEngine());
    setUnlitMaterial(plane, world, binding({ texture: blue, cutoff: 0.4 }));
    plane.visibility = 0.5;
    await ready(material, plane);
    expect(effectCount(target.getEngine())).toBe(effects);
    // No light block: no light defines, and the surface reads no normal.
    expect(plane.subMeshes[0]!.effect!.defines).not.toMatch(/#define LIGHT\d|#define NORMAL\b|#define UV2\b/);
    expect(plane.subMeshes[0]!.effect!.defines).toMatch(/#define UV1\b/);
  });

  it("keeps the color of a lit sprite within what the scene holds, whatever its lights", async () => {
    const target = scene(), limit = `gl_FragColor.rgb = ${limitSceneColorGlsl("gl_FragColor.rgb")};`;
    for (const lighting of [undefined, "2d", "3d"] as const) {
      const plane = MeshBuilder.CreatePlane("plane", {}, target);
      const material = setUnlitMaterial(plane, { ...solid, lighting }, binding());
      await ready(material, plane);
      expect(material.compiledShaders.includes(limit), String(lighting)).toBe(lighting !== undefined);
    }
  });

  it("writes the geometry normal by the drawn position and the facing alone, whatever the binding and the view", async () => {
    const target = scene();
    const plane = MeshBuilder.CreatePlane("plane", {}, target);
    const material = setUnlitMaterial(plane, solid, binding());
    await ready(material, plane);
    const fragment = material.compiledShaders.split("// Fragment shader")[1]!.replace(/\s+/g, " ");
    // The side the camera sees, and round on a back face; a mirrored view turns both, which cancels.
    const seen = fragment.match(/vec3 (\w+) = normalize\(cross\(dFdy\((\w+)\.xyz\), dFdx\(\2\.xyz\)\)\);/);
    expect(seen).not.toBeNull();
    const written = fragment.match(new RegExp(`vec3 (\\w+) = ${seen![1]}; if \\(!HAPTIC_FRONT_FACING\\) \\{ \\1 = -\\1; \\} #endif`));
    expect(written).not.toBeNull();
    expect(fragment).toContain(`vec4(${written![1]} * 0.5 + 0.5, `);
  });

  it("transforms a draw batch's mesh by the world matrix each vertex carries, with a program that differs by that alone", async () => {
    const target = scene();
    const member = MeshBuilder.CreatePlane("member", {}, target);
    const batch = MeshBuilder.CreatePlane("batch", {}, target);
    markDrawBatchMesh(batch);
    expect({ member: isDrawBatchMesh(member), batch: isDrawBatchMesh(batch) }).toEqual({ member: false, batch: true });
    const material = setUnlitMaterial(member, solid, binding());
    setUnlitMaterial(batch, solid, binding());
    await ready(material, member);
    await ready(material, batch);
    // The batch variant declares the three rows and builds the matrix from them, column by column; every other draw
    // keeps its own world.
    const vertex = material.compiledShaders.split("// Fragment shader")[0]!.replace(/\s+/g, " ");
    const rows = ["batchWorld0", "batchWorld1", "batchWorld2"];
    for (const row of rows) expect(vertex).toContain(`#ifdef HAPTIC_BATCH attribute vec4 ${row}; #endif`);
    const column = (part: string, last: string) => `vec4(${rows.map((row) => `${row}.${part}`).join(", ")}, ${last})`;
    const matrix = `mat4(${column("x", "0.0")}, ${column("y", "0.0")}, ${column("z", "0.0")}, ${column("w", "1.0")})`;
    const start = vertex.indexOf(`= ${matrix}; #else mat4 `);
    expect(start).toBeGreaterThan(-1);
    const world = vertex.slice(0, start).match(/#ifdef HAPTIC_BATCH mat4 (\w+) $/);
    expect(world).not.toBeNull();
    // The position is transformed by it.
    expect(vertex).toContain(`= ${world![1]} * vec4(position, 1.0)`);
    expect(batch.subMeshes[0]!.effect!.getAttributesNames()).toEqual(expect.arrayContaining(rows));
    // The mesh's colour and tint come with each vertex too, handed to the fragment stage flat, in place of the bound
    // values; every other draw reads the uniforms.
    const fragment = material.compiledShaders.split("// Fragment shader")[1]!.replace(/\s+/g, " ");
    for (const [kind, uniform] of [["batchColor", "unlitColor"], ["batchTint", "unlitTint"]] as const) {
      expect(vertex).toContain(`#ifdef HAPTIC_BATCH attribute vec4 ${kind}; #endif`);
      expect(vertex).toContain(`#ifdef HAPTIC_BATCH v_${kind} = ${kind}; #endif`);
      for (const stage of [vertex, fragment]) expect(stage).toContain(`#ifdef HAPTIC_BATCH flat varying vec4 v_${kind}; #endif`);
      const value = fragment.match(new RegExp(`#ifdef HAPTIC_BATCH vec4 (\\w+) = v_${kind}; #else vec4 \\1 = ${uniform}; #endif`));
      expect(value, kind).not.toBeNull();
      // Nothing else reads the uniform.
      expect(fragment.split(uniform).length - 1, kind).toBe(2);
    }
    // What a member's clip leaves, from its first pixel up to the one past its last: the rest goes at the program's very
    // end, after every lookup and derivative (the text is the contract: a scissor cuts the same pixels).
    expect(vertex).toContain("#ifdef HAPTIC_BATCH attribute vec4 batchClip; #endif");
    for (const stage of [vertex, fragment]) expect(stage).toContain("#ifdef HAPTIC_BATCH flat varying vec4 v_batchClip; #endif");
    expect(fragment.trimEnd()).toSatisfy((code: string) => code.endsWith(BATCH_CLIP));
    const own = member.subMeshes[0]!.effect!.defines, batched = batch.subMeshes[0]!.effect!.defines;
    expect(own).not.toContain("#define HAPTIC_BATCH");
    expect(batched).toContain("#define HAPTIC_BATCH\n");
    expect(batched.replace("#define HAPTIC_BATCH\n", "")).toBe(own);
    expect(batch.subMeshes[0]!.effect).not.toBe(member.subMeshes[0]!.effect);
  });

  it("transforms a world sprite batch's thin instances with per-instance size/pivot, UV rect, finish and texel grid", async () => {
    const target = scene();
    const member = MeshBuilder.CreatePlane("sprite-member", {}, target);
    const batch = MeshBuilder.CreatePlane("sprite-batch", {}, target);
    markWorldSpriteBatchMesh(batch);
    expect({ member: isWorldSpriteBatchMesh(member), batch: isWorldSpriteBatchMesh(batch) }).toEqual({ member: false, batch: true });
    const tex = texture(target);
    const material = setUnlitMaterial(member, world, binding({ texture: tex }));
    setUnlitMaterial(batch, world, binding({ texture: tex }));
    await ready(material, member);
    await ready(material, batch);
    const vertex = material.compiledShaders.split("// Fragment shader")[0]!.replace(/\s+/g, " ");
    const fragment = material.compiledShaders.split("// Fragment shader")[1]!.replace(/\s+/g, " ");
    for (const attr of ["spriteSizePivot", "spriteUvRect", "spriteFinish", "spriteTexel"]) {
      expect(vertex).toContain(`#ifdef HAPTIC_SPRITE_BATCH attribute vec4 ${attr}; #endif`);
    }
    for (const kind of ["spriteFinish", "spriteTexel"]) {
      for (const stage of [vertex, fragment]) {
        expect(stage).toContain(`#ifdef HAPTIC_SPRITE_BATCH flat varying vec4 v_${kind}; #endif`);
      }
    }
    expect(batch.subMeshes[0]!.effect!.getAttributesNames()).toEqual(
      expect.arrayContaining(["spriteSizePivot", "spriteUvRect", "spriteFinish", "spriteTexel"]),
    );
    const own = member.subMeshes[0]!.effect!.defines, batched = batch.subMeshes[0]!.effect!.defines;
    expect(own).not.toContain("#define HAPTIC_SPRITE_BATCH");
    expect(batched).toContain("#define HAPTIC_SPRITE_BATCH\n");
    expect(batched.replace("#define HAPTIC_SPRITE_BATCH\n", "")).toBe(own);
    expect(batch.subMeshes[0]!.effect).not.toBe(member.subMeshes[0]!.effect);
  });

  it("binds a draw batch's textures by their numbers, and waits for each of them", async () => {
    const target = scene();
    const member = MeshBuilder.CreatePlane("member", {}, target), batch = MeshBuilder.CreatePlane("batch", {}, target);
    const [own, second] = [texture(target), texture(target)];
    const textures: Array<BaseTexture | null> = [];
    markDrawBatchMesh(batch, textures);
    const material = setUnlitMaterial(member, world, binding({ texture: own }));
    setUnlitMaterial(batch, world, binding({ texture: own }));
    await ready(material, member);
    await ready(material, batch);
    const surface = material.getBlockByPredicate((block) => block.getClassName() === "UnlitSurfaceBlock")!;
    const boundFor = (mesh: Mesh) => {
      const effect = mesh.subMeshes[0]!.effect!, bound: Record<string, BaseTexture | null> = {};
      const spy = vi.spyOn(effect, "setTexture").mockImplementation((name, value) => { bound[name] = value as BaseTexture | null; });
      surface.bind(effect, material, mesh);
      spy.mockRestore();
      return bound;
    };
    expect(boundFor(member)).toEqual({ unlitTextureSampler: own });
    // Its members share one texture: the one the batch's mesh binds, and the only one its program reads.
    expect(boundFor(batch)).toEqual({ unlitTextureSampler: own });
    textures.push(second);
    expect(boundFor(batch)).toEqual({ unlitTextureSampler: second });
    // A place that no member samples holds the fallback; there is none past the last.
    textures.splice(0, 1, null, second, own);
    const mixed = boundFor(batch), white = mixed.unlitTextureSampler!;
    expect(white.name).toBe("haptic:unlitFallback");
    expect(mixed).toEqual({ unlitTextureSampler: white, unlitTextureSamplerBatch1: second, unlitTextureSamplerBatch2: own });
    vi.spyOn(second, "isReady").mockReturnValue(false);
    expect([member, batch].map((mesh) => surface.isReady(mesh, material, null as never))).toEqual([true, false]);
  });

  it("finds the texel a nearest texture's UV falls in and samples its centre, on the mesh's grid or a batch's per vertex", async () => {
    const target = scene();
    const member = MeshBuilder.CreatePlane("member", {}, target);
    const batch = MeshBuilder.CreatePlane("batch", {}, target);
    markDrawBatchMesh(batch);
    const image = RawTexture.CreateRGBATexture(new Uint8Array(64 * 32 * 4), 64, 32, target, false, false, Texture.NEAREST_SAMPLINGMODE);
    image.isReady = () => true;
    image.wrapU = Texture.WRAP_ADDRESSMODE;
    image.wrapV = Texture.CLAMP_ADDRESSMODE;
    const material = setUnlitMaterial(member, world, binding({ texture: image }));
    setUnlitMaterial(batch, world, binding({ texture: image }));
    await ready(material, member);
    await ready(material, batch);
    // The shader text is the contract here: a draw of an image's own texture and a batch that samples the image from a
    // shared page must find the texel by the same expressions on the same UV.
    const vertex = material.compiledShaders.split("// Fragment shader")[0]!.replace(/\s+/g, " ");
    const fragment = material.compiledShaders.split("// Fragment shader")[1]!.replace(/\s+/g, " ");
    expect(vertex).toContain("#ifdef HAPTIC_BATCH attribute vec4 batchTexel; #endif");
    for (const stage of [vertex, fragment]) expect(stage).toContain("#ifdef HAPTIC_BATCH flat varying vec4 v_batchTexel; #endif");
    // The grid: the mesh's own, bound, or a batch member's, flat from its vertices or thin instances.
    const grid = fragment.match(
      /#ifdef HAPTIC_BATCH vec4 (\w+) = v_batchTexel; #elif defined\(HAPTIC_SPRITE_BATCH\) vec4 \1 = v_spriteTexel; #else vec4 \1 = unlitTexel; #endif/,
    )?.[1];
    expect(grid).toBeDefined();
    // The size of the texture the draw samples is the sampler's own, never one a texture object records.
    const sampled = fragment.match(/vec2 (\w+) = vec2\(textureSize\(unlitTextureSampler, 0\)\);/)?.[1];
    expect(sampled).toBeDefined();
    // The image is the whole of it (a negative origin), or a cell of the grid's own size.
    const size = fragment.match(new RegExp(`vec2 (\\w+) = ${grid}\\.z < 0\\.0 \\? ${sampled} : abs\\(${grid}\\.xy\\);`))?.[1];
    expect(size).toBeDefined();
    // The texel the interpolated UV falls in.
    const found = fragment.match(new RegExp(`vec2 (\\w+) = floor\\((v_\\w+) \\* ${size}\\);`));
    expect(found).not.toBeNull();
    const [, texel, uv] = found!;
    // Outside the image it is taken as the texture's sampler takes it: to the edge, or around where the grid's sign is
    // negative.
    expect(fragment).toContain(`${texel} = mix(clamp(${texel}, vec2(0.0), ${size} - vec2(1.0)), ` +
      `${texel} - ${size} * floor(${texel} / ${size}), step(${grid}.xy, vec2(-0.5)));`);
    // Its centre on the sampled texture, where the image starts at the grid's origin; a texture without a grid is
    // sampled at the UV as it is.
    const lookup = fragment.match(new RegExp(
      `vec2 (\\w+) = ${grid}\\.x != 0\\.0 \\? \\(max\\(${grid}\\.zw, vec2\\(0\\.0\\)\\) \\+ ${texel} \\+ vec2\\(0\\.5\\)\\) / ${sampled} : ${uv};`))?.[1];
    expect(lookup).toBeDefined();
    expect(fragment).toContain(`texture2D(unlitTextureSampler, ${lookup})`);
    // A batch reads each of its textures there too, and no more of them than it has, outside any branch as a lookup's derivatives need, and takes the one
    // its member's number says; so it does with their sizes, before the texel is found. No other draw has any of it.
    const others = [1, 2, 3].map((index) => `unlitTextureSamplerBatch${index}`);
    const picked = (type: string, value: string, read: (sampler: string) => string) => others.map((other, index) => {
      const name = fragment.match(new RegExp(`${type} (\\w+) = ${read(other).replace(/[()]/g, "\\$&")};`))?.[1];
      return `#ifdef HAPTIC_BATCH_TEXTURES_${index + 2} ${type} ${name} = ${read(other)}; if (v_batchAlpha.w > ${index}.5) { ${value} = ${name}; } #endif`;
    }).join(" ");
    const sample = fragment.match(new RegExp(`vec4 (\\w+) = texture2D\\(unlitTextureSampler, ${lookup}\\);`))![1]!;
    expect(fragment).toContain(`texture2D(unlitTextureSampler, ${lookup}); ${picked("vec4", sample, (sampler) => `texture2D(${sampler}, ${lookup})`)}`);
    expect(fragment).toContain(`textureSize(unlitTextureSampler, 0)); ${picked("vec2", sampled!, (sampler) => `vec2(textureSize(${sampler}, 0))`)}`);
    others.forEach((other, index) => expect(fragment).toContain(`#if defined(HAPTIC_BATCH_TEXTURES_${index + 2}) uniform sampler2D ${other}; #endif`));
    // Nothing else samples the texture.
    expect(fragment.split("texture2D(unlitTextureSampler").length - 1).toBe(4);
    // A draw binds how its texture leaves its image along each axis (it repeats along U here and clamps along V), over
    // the whole of the texture.
    const effect = member.subMeshes[0]!.effect!;
    const bound = new Map<string, number[]>();
    vi.spyOn(effect, "setFloat4").mockImplementation((name, x, y, z, w) => { bound.set(name, [x, y, z, w]); return effect; });
    material.getBlockByPredicate((block) => block.getClassName() === "UnlitSurfaceBlock")!.bind(effect, material, member);
    expect(bound.get("unlitTexel")).toEqual([-1, 1, -1, -1]);
    // The size a texture object records is never bound: Babylon leaves a mip-mapped KTX2 it decoded to plain colour
    // at its last level's, which a grid of that size would draw as one texel.
    image.getInternalTexture()!.width = 1;
    image.getInternalTexture()!.height = 1;
    bound.clear();
    material.getBlockByPredicate((block) => block.getClassName() === "UnlitSurfaceBlock")!.bind(effect, material, member);
    expect(bound.get("unlitTexel")).toEqual([-1, 1, -1, -1]);
    expect([...bound.keys()].filter((name) => /page|size/i.test(name))).toEqual([]);
  });

  it("gives a texel grid to a texture sampled nearest that repeats or clamps, and to no other", () => {
    const target = scene();
    const image = RawTexture.CreateRGBATexture(new Uint8Array(64 * 32 * 4), 64, 32, target, false, false, Texture.NEAREST_SAMPLINGMODE);
    const grid = (edit: (texture: RawTexture) => void = () => {}) => {
      image.updateSamplingMode(Texture.NEAREST_SAMPLINGMODE);
      image.wrapU = image.wrapV = Texture.WRAP_ADDRESSMODE;
      edit(image);
      const out = [9, 9, 9, 9];
      unlitTexelGrid(image, out, 1);
      return out;
    };
    // Per axis, -1 where the texture repeats and 1 where it clamps; written at the offset asked for, and nowhere else.
    expect(grid()).toEqual([9, -1, -1, 9]);
    expect(grid((texture) => { texture.wrapU = Texture.CLAMP_ADDRESSMODE; })).toEqual([9, 1, -1, 9]);
    expect(grid((texture) => { texture.wrapV = Texture.CLAMP_ADDRESSMODE; })).toEqual([9, -1, 1, 9]);
    // A mirrored repeat is the sampler's alone, as is every filtered lookup.
    expect(grid((texture) => { texture.wrapU = Texture.MIRROR_ADDRESSMODE; })).toEqual([9, 0, 0, 9]);
    expect(grid((texture) => { texture.wrapV = Texture.MIRROR_ADDRESSMODE; })).toEqual([9, 0, 0, 9]);
    for (const mode of [Texture.BILINEAR_SAMPLINGMODE, Texture.TRILINEAR_SAMPLINGMODE, Texture.NEAREST_NEAREST_MIPLINEAR, Texture.NEAREST_LINEAR])
      expect(grid((texture) => { texture.updateSamplingMode(mode); }), String(mode)).toEqual([9, 0, 0, 9]);
    const none = [9, 9];
    unlitTexelGrid(null, none);
    expect(none).toEqual([0, 0]);
  });

  it("samples an MSDF atlas with a program of its own, its outline bound per mesh", async () => {
    const target = scene();
    const msdf: UnlitMaterialKey = { ...world, msdf: true, fog: false, imageProcessing: "atlas" };
    const glyph = MeshBuilder.CreatePlane("glyph", {}, target);
    const outlined = MeshBuilder.CreatePlane("outlined", {}, target);
    const atlas = texture(target);
    const material = setUnlitMaterial(glyph, msdf, binding({ texture: atlas, blend: true, cutoff: 0.01, textureAlpha: false }));
    setUnlitMaterial(outlined, msdf, binding({ texture: atlas, blend: true, cutoff: 0.01, msdf: { strokeColor: [1, 0, 0], strokeWidth: 0.32, distanceRange: 4, weight: 0 } }));
    const textured = unlitMaterial(target, world);
    for (const candidate of [material, textured]) await built(candidate);
    expect(material).not.toBe(textured);
    // Its code differs from the plain textured surface's: another program.
    expect(material.buildId).not.toBe(textured.buildId);
    await ready(material, glyph);
    await ready(material, outlined);
    expect(outlined.subMeshes[0]!.effect).toBe(glyph.subMeshes[0]!.effect);
    expect(material.needAlphaBlendingForMesh(glyph)).toBe(true);
    expect(material.fogEnabled).toBe(false);
    // A draw batch carries the outline, range and weight with each vertex, and nothing else reads the bound ones.
    const fragment = material.compiledShaders.split("// Fragment shader")[1]!.replace(/\s+/g, " ");
    for (const [kind, uniform] of [["batchMsdf", "unlitMsdf"], ["batchMsdfField", "unlitMsdfField"]] as const) {
      expect(fragment).toMatch(new RegExp(`#ifdef HAPTIC_BATCH vec4 (\\w+) = v_${kind}; #else vec4 \\1 = ${uniform}; #endif`));
      expect(fragment.match(new RegExp(`\\b${uniform}\\b`, "g"))).toHaveLength(2);
    }
    // Its coverage reads the size of its atlas: a batch samples one.
    expect(fragment).not.toContain("unlitTextureSamplerBatch");
  });

  it("binds each mesh's own colour on every draw of a frozen Material that Babylon skips rebinding", async () => {
    const target = scene();
    target.activeCamera = new FreeCamera("camera", new Vector3(0, 0, -10), target);
    const colours: Array<[number, number, number]> = [[0.95, 0.95, 1], [0.6, 1, 0.7], [1, 0.85, 0.5]];
    const planes = colours.map((color, index) => {
      const plane = MeshBuilder.CreatePlane(`label${index}`, {}, target);
      plane.position.x = index * 2;
      setUnlitMaterial(plane, solid, binding({ color }));
      return plane;
    });
    const material = unlitMaterial(target, solid);
    await built(material);
    for (const plane of planes) await ready(material, plane);
    material.freeze();
    const effect = planes[0]!.subMeshes[0]!.effect!;
    // The colour the program holds as each mesh draws.
    let held: number[] = [];
    const drawn: number[][] = [];
    const set = effect.setFloat4.bind(effect);
    vi.spyOn(effect, "setFloat4").mockImplementation((name, x, y, z, w) => {
      if (name === "unlitColor") held = [x, y, z];
      return set(name, x, y, z, w);
    });
    for (const plane of planes) plane.onBeforeDrawObservable.add(() => { drawn.push(held); });
    // The first frame binds every draw's wrapper afresh; later frames share the cached Material and Effect, so Babylon
    // skips a frozen Material's own binds and the Material's hook must rebind each mesh's colour.
    target.render();
    drawn.length = 0;
    target.render();
    expect(drawn).toEqual(colours);
  });

  it("waits for the mesh's bound texture before drawing", async () => {
    const target = scene();
    const plane = MeshBuilder.CreatePlane("plane", {}, target);
    const loading = texture(target);
    let loaded = false;
    loading.isReady = () => loaded;
    const material = setUnlitMaterial(plane, world, binding({ texture: loading }));
    await built(material);
    expect(material.isReadyForSubMesh(plane, plane.subMeshes[0]!)).toBe(false);
    loaded = true;
    await ready(material, plane);
  });

  it("blends and alpha-tests per mesh, as Standard's alpha rules do", () => {
    const target = scene();
    const meshes = Array.from({ length: 6 }, (_, index) => MeshBuilder.CreatePlane(`m${index}`, {}, target));
    const material = unlitMaterial(target, world);
    setUnlitMaterial(meshes[0]!, world, binding());
    setUnlitMaterial(meshes[1]!, world, binding({ blend: true }));
    setUnlitMaterial(meshes[2]!, world, binding({ alpha: 0.5 }));
    setUnlitMaterial(meshes[3]!, world, binding({ cutoff: 0.4 }));
    setUnlitMaterial(meshes[4]!, world, binding({ cutoff: 0.4 }));
    meshes[4]!.visibility = 0.5;
    setUnlitMaterial(meshes[5]!, world, binding());
    applyOverlayVisualStyle(meshes[5]!, { opacity: 0.5 });
    expect(meshes.map((mesh) => material.needAlphaBlendingForMesh(mesh))).toEqual([false, true, true, false, true, true]);
    expect(meshes.map((mesh) => material.needAlphaTestingForMesh(mesh))).toEqual([false, false, false, true, true, false]);
    // A shadow map reads the same rules per caster: the blended ones draw nothing into it, the cutout draws its quad.
    expect(meshes.map((mesh) => drawsOnlyBlended(mesh))).toEqual([false, true, true, false, true, true]);
    // The stock depth program alpha-tests only by the Material's alpha-test texture, which an unlit Material has none
    // of: a cutout's depth is its geometry's whatever texture it samples, so a texture swap leaves its shadow as it is.
    expect(material.getAlphaTestTexture()).toBeNull();
  });

  it("blends opaque, cut-out and blended visuals under a faded parent at their own alpha times the inherited Opacity", () => {
    const target = scene();
    const material = unlitMaterial(target, world);
    const named = ["opaque", "cutout", "blended"].map((id) => MeshBuilder.CreatePlane(`actor-1|${id}`, {}, target));
    setUnlitMaterial(named[0]!, world, binding());
    setUnlitMaterial(named[1]!, world, binding({ cutoff: 0.4 }));
    setUnlitMaterial(named[2]!, world, binding({ blend: true }));
    named.forEach((mesh, index) => applyOverlayVisualStyle(mesh, { opacity: index === 2 ? 0.5 : 1 }));
    expect(named.map((mesh) => material.needAlphaBlendingForMesh(mesh))).toEqual([false, false, true]);
    for (const mesh of named) setOverlayInheritedOpacity(target, mesh.name, 0.5);
    // Faded by their parent, all three blend; the cutout still discards below its cutoff and keeps its alpha above it.
    expect(named.map((mesh) => material.needAlphaBlendingForMesh(mesh))).toEqual([true, true, true]);
    expect(named.map((mesh) => unlitAlphaUse(mesh, unlitBinding(mesh)))).toEqual([1, 1, 1]);
    expect(named.map((mesh) => overlayVisualStyle(mesh).opacity)).toEqual([0.5, 0.5, 0.25]);
    for (const mesh of named) setOverlayInheritedOpacity(target, mesh.name, 1);
    expect(named.map((mesh) => material.needAlphaBlendingForMesh(mesh))).toEqual([false, false, true]);
  });

  it("writes alpha-to-coverage under MSAA only for a cutout whose texture is filtered", () => {
    const target = scene();
    const engine = target.getEngine();
    // A colour draw into a 4-sample target.
    (engine as unknown as { _currentRenderTarget: { samples: number } })._currentRenderTarget = { samples: 4 };
    const draws = (samplingMode: number, overrides: Partial<UnlitBinding> = {}) => {
      const mesh = MeshBuilder.CreatePlane(`cutout-${samplingMode}`, {}, target);
      const value = RawTexture.CreateRGBATexture(new Uint8Array([255, 255, 255, 0]), 1, 1, target, false, false, samplingMode);
      setUnlitMaterial(mesh, world, binding({ texture: value, cutoff: 0.4, ...overrides }));
      return drawsAlphaCoverage(engine, mesh.material, mesh);
    };
    // Sprites' and tiles' pixel-art sampling steps alpha at texel edges: they discard at the cutoff.
    expect([
      draws(Constants.TEXTURE_NEAREST_NEAREST), draws(Constants.TEXTURE_NEAREST_NEAREST_MIPNEAREST),
      draws(Constants.TEXTURE_NEAREST_NEAREST_MIPLINEAR), draws(Constants.TEXTURE_BILINEAR_SAMPLINGMODE),
      draws(Constants.TEXTURE_TRILINEAR_SAMPLINGMODE), draws(Constants.TEXTURE_LINEAR_NEAREST),
      draws(Constants.TEXTURE_BILINEAR_SAMPLINGMODE, { cutoff: 0 }),
    ]).toEqual([false, false, false, true, true, true, false]);
  });

  it("blends every mesh of a Scene Layer's 2D paint order, drawing what it would draw unblended", () => {
    const target = scene();
    configureOverlayPaintOrder(target, new OverlayPaintOrder(), RENDERING_GROUP.background);
    const material = unlitMaterial(target, world);
    const mesh = (name: string, overrides: Partial<UnlitBinding> = {}, group: number = RENDERING_GROUP.background) => {
      const plane = MeshBuilder.CreatePlane(name, {}, target);
      setUnlitMaterial(plane, world, binding(overrides));
      plane.renderingGroupId = group;
      return plane;
    };
    const filtered = RawTexture.CreateRGBATexture(new Uint8Array([255, 255, 255, 0]), 1, 1, target, false, false, Texture.BILINEAR_SAMPLINGMODE);
    const stepped = RawTexture.CreateRGBATexture(new Uint8Array([255, 255, 255, 0]), 1, 1, target, false, false, Texture.NEAREST_SAMPLINGMODE);
    const meshes = [
      mesh("opaque"), mesh("cutout", { texture: filtered, cutoff: 0.4 }), mesh("pixel art", { texture: stepped, cutoff: 0.4 }),
      mesh("blended", { alpha: 0.5 }), mesh("3D opaque", {}, RENDERING_GROUP.world), mesh("3D cutout", { texture: filtered, cutoff: 0.4 }, RENDERING_GROUP.world),
    ];
    // One list for the 2D group, the blended one; another group keeps Standard's rules.
    expect(meshes.map((plane) => material.needAlphaBlendingForMesh(plane))).toEqual([true, true, true, true, false, false]);
    expect(meshes.map((plane) => material.needAlphaTestingForMesh(plane))).toEqual([false, false, false, false, false, true]);
    // What each draw does with its alpha (`unlitAlpha.y`): 1 keeps it, -1 writes 1 (blended over, it covers), -2 the
    // edge coverage of a cutout whose texture is filtered (Bitmap text), 0 Standard's opaque and cutout rule.
    const surface = material.getBlockByPredicate((block) => block.getClassName() === "UnlitSurfaceBlock")!;
    const alphaUse = () => meshes.map((plane) => {
      let use = Number.NaN;
      const effect = new Proxy({}, {
        get: (_target, key) => key === "setFloat4"
          ? (name: string, _x: number, y: number) => { if (name === "unlitAlpha") use = y; }
          : () => {},
      });
      surface.bind(effect as never, material, plane);
      return use;
    });
    expect(alphaUse()).toEqual([-1, -2, -1, 1, 0, 0]);
    // Shown enlarged as square pixels, that edge stays hard.
    setOverlayHardCutouts(target, true);
    expect(alphaUse()).toEqual([-1, -1, -1, 1, 0, 0]);
    setOverlayHardCutouts(target, false);
    // A fade leaves the filtered cutout's edge as it is, so nothing changes as an Opacity reaches 1.
    for (const plane of meshes) applyOverlayVisualStyle(plane, { opacity: 0.99 });
    expect(alphaUse()).toEqual([1, -2, 1, 1, 1, 1]);
  });

  it("reports the textures its meshes sample", () => {
    const target = scene();
    const plane = MeshBuilder.CreatePlane("plane", {}, target);
    const other = MeshBuilder.CreatePlane("other", {}, target);
    const red = texture(target), blue = texture(target);
    const material = setUnlitMaterial(plane, world, binding({ texture: red }));
    setUnlitMaterial(other, world, binding({ texture: blue }));
    expect(material.getActiveTextures()).toEqual(expect.arrayContaining([red, blue]));
    expect(material.hasTexture(blue)).toBe(true);
    other.dispose();
    expect(material.getActiveTextures()).not.toContain(blue);
    expect(material.hasTexture(blue)).toBe(false);
    // A mesh given another Material since (a 2D Material's fallback until its own Material arrives) leaves too when it
    // is disposed, rather than staying listed, with everything it holds, for the rest of the session.
    const green = texture(target);
    const replaced = MeshBuilder.CreatePlane("replaced", {}, target);
    setUnlitMaterial(replaced, world, binding({ texture: green }));
    replaced.material = unlitMaterial(target, solid);
    replaced.dispose();
    expect(material.getActiveTextures()).not.toContain(green);
    expect(material.hasTexture(green)).toBe(false);
    // A disposed texture a live mesh still binds never becomes ready: a scene load must not wait on it.
    const retired = texture(target);
    setUnlitMaterial(MeshBuilder.CreatePlane("holder", {}, target), world, binding({ texture: retired }));
    expect(material.getActiveTextures()).toContain(retired);
    retired.dispose();
    expect(material.getActiveTextures()).not.toContain(retired);
    expect(material.getActiveTextures()).toContain(red);
  });

  it("gives the outline, capture and shadow passes variants, deforms by lattice, and keeps the stock shadow path", async () => {
    const target = scene();
    const material = unlitMaterial(target, world);
    for (const kind of ["outlineMask", "captureDepth", "captureNormal", "shadowDepth"] as const) {
      const variant = acquireAuthoredMaterialVariant(material, kind);
      expect(variant?.compiled.material.getClassName(), kind).toBe("NodeMaterial");
      expect(variant!.compiled.buildState).toBe("ready");
      await variant!.release();
    }
    expect(ensureLatticeShadowAdapter(material)).toBe(true);
    expect(material.shadowDepthWrapper).not.toBeNull();
    releaseLatticeShadowAdapter(material);
    expect(material.shadowDepthWrapper).toBeNull();
    await built(material);
    expect(hasStockVertexStage(material)).toBe(true);
  });

  it("keeps drawing the other meshes when one mesh is disposed with its materials", () => {
    const target = scene();
    const first = MeshBuilder.CreatePlane("first", {}, target);
    const second = MeshBuilder.CreatePlane("second", {}, target);
    const material = setUnlitMaterial(first, solid, binding());
    setUnlitMaterial(second, solid, binding());
    first.dispose(false, true);
    expect(target.materials).toContain(material);
    expect(second.material).toBe(material);
    expect(unlitMaterial(target, solid)).toBe(material);
  });

  it("keeps its meshes out of instance pool groups, and draws a visual's binding on the mesh that replaces its leaf", () => {
    const target = scene();
    const root = MeshBuilder.CreatePlane("root", {}, target);
    const red = texture(target);
    const material = setUnlitMaterial(root, world, binding({ texture: red, color: [0.5, 0.25, 1] }));
    // A group's instances draw with their source's binding: an unlit mesh never joins one.
    expect(materialIneligibility(root, material)).toBe("perMeshBinding");
    const own = MeshBuilder.CreatePlane("own", {}, target);
    own.parent = root;
    own.material = material;
    expect(unlitBinding(own)).toBe(unlitBinding(root));
  });

  it("frees its instance and variants with the Scene", () => {
    const target = scene();
    const material = unlitMaterial(target, world);
    const variant = acquireAuthoredMaterialVariant(material, "outlineMask")!;
    target.dispose();
    expect(target.materials).toHaveLength(0);
    expect(variant.compiled.material.getScene().materials).not.toContain(variant.compiled.material);
  });
});
