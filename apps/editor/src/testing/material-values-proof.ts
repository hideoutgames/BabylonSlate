/**
 * Test-build-only reader of what Material nodes give: each graph is drawn on a plane or a sphere through the production
 * scene view as an unlit color, its value brought from `range` to 0 to 1, and the middle pixel is read back.
 */
import { Camera } from "@babylonjs/core/Cameras/camera";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { Engine } from "@babylonjs/core/Engines/engine";
import type { Effect } from "@babylonjs/core/Materials/effect";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { RawTexture } from "@babylonjs/core/Materials/Textures/rawTexture";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { Scene } from "@babylonjs/core/scene";
import type { QualityLevel } from "@haptic/core";
import { compileMaterialPlan, MaterialLibrary } from "@haptic/render";
import { clearDecals, noteModelFile, sceneDecalStats, setDecalMaterialSource, spawnDynamicDecal } from "@haptic/render/editor-proofs";
import "@babylonjs/core/Meshes/instancedMesh";
import { SceneRenderCoordinator } from "@haptic/render/scene-render-coordinator";
import { createDefaultMaterialDocument, lowerMaterialDocument, materialPinDefaultPropertyKey, setUseMaterialAttributes } from "@haptic/shader-graph";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import "@haptic/render/babylon-registrations";
import { acquireProofCube, PROOF_CUBE } from "./proof-cube";

const SIZE = 32;

/** A texture whose red grows from 0 to 1 along its columns and whose green does along its rows. */
function ramp(scene: Scene, [width, height]: readonly [number, number]): Texture {
  const texels = Array.from({ length: width * height }, (_, index) => [(index % width) / Math.max(width - 1, 1) * 255, Math.floor(index / width) / Math.max(height - 1, 1) * 255, 0, 255]);
  return RawTexture.CreateRGBATexture(new Uint8Array(texels.flat()), width, height, scene, false, false, Texture.NEAREST_SAMPLINGMODE);
}

/** A texture of 8 by 8 texels whose red is a quarter of its mip level. */
function levels(engine: Engine): Texture {
  const texels = (size: number, level: number) => new Uint8Array(Array.from({ length: size * size }, () => [Math.round(level / 4 * 255), 0, 0, 255]).flat());
  const texture = RawTexture.CreateRGBATexture(texels(8, 0), 8, 8, engine, true, false, Texture.TRILINEAR_SAMPLINGMODE), internal = texture.getInternalTexture()!;
  engine._bindTextureDirectly(engine._gl.TEXTURE_2D, internal, true);
  for (let level = 1; level < 4; level += 1) engine._uploadDataToTextureDirectly(internal, texels(8 >> level, level), 0, level);
  return texture;
}

export interface MaterialValueCase {
  /** Node id, node type, the literal of each unwired pin and, of a name, the node's property. */
  nodes: ReadonlyArray<readonly [id: string, type: string, pins?: Readonly<Record<string, readonly number[] | string | boolean>>]>;
  wires?: ReadonlyArray<readonly [source: string, sourcePin: string, target: string, targetPin: string]>;
  read: readonly [node: string, pin: string];
  range: readonly [low: number, high: number];
  /** The plane drawn, facing the camera unless turned (radians). */
  mesh?: { scale?: [number, number, number]; rotation?: [number, number, number]; position?: [number, number, number] };
  /**
   * The plane is the mesh of an imported Model: under its Import Scale, turned a quarter about Z and scaled by its file,
   * or `tilted`, by 45 degrees about X under a node that stretches it three times upward.
   */
  model?: boolean | "tilted";
  /** The plane stores tangents along its U. */
  tangents?: boolean;
  /** The middle of the plane's vertices, away from its origin. */
  middle?: [number, number, number];
  /** How far the plane's vertices move once it has drawn, written into the buffer they have as a cable's are. */
  swung?: [number, number, number];
  /** The plane is an instance of one that stands elsewhere, five times as large. */
  instance?: boolean;
  /** The level the Material is compiled for. */
  quality?: QualityLevel;
  /** How far the camera is rolled about its view (radians). */
  roll?: number;
  /** A Decal Material's value, on a black plane: `mesh` places the decal's box, 40 wide, whose up faces the camera. */
  decal?: boolean;
  /** How far that plane is turned about up (radians). */
  slope?: number;
  /** The value moves the plane by 0 as well, so World Position Offset reads the node too. */
  offset?: boolean;
  /** A node and its pin that World Position Offset moves the plane by: what is read then tells where the middle came from. */
  moves?: readonly [node: string, pin: string];
  /** The width and height of each texture the nodes name (`ramp`), or the one that tells its mip level (`levels`). */
  textures?: Readonly<Record<string, readonly [width: number, height: number] | "levels">>;
  /** The output node takes Material Attributes, which carry the value and the offset to it. */
  attributes?: boolean;
  /** A Post-Process Material's value, as the one pass over a black plane. */
  pass?: boolean;
  /** Reads every pixel: the lowest of each channel and then the highest. */
  every?: boolean;
}

/** `at`: where the camera and everything drawn stand, with Large World Rendering on if it is given. */
export async function runMaterialValuesProof(cases: readonly MaterialValueCase[], at?: readonly [number, number, number]): Promise<number[][]> {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = SIZE;
  document.getElementById("root")!.append(canvas);
  const engine = new Engine(canvas, false, { preserveDrawingBuffer: true, stencil: true, useLargeWorldRendering: !!at, useHighPrecisionMatrix: true });
  engine.setSize(SIZE, SIZE);
  const scene = new Scene(engine), view = new SceneRenderCoordinator(scene);
  try {
    const place = Vector3.FromArray(at ?? [0, 0, 0]);
    const camera = new FreeCamera("camera", place.add(new Vector3(0, 0, -300)), scene);
    camera.mode = Camera.ORTHOGRAPHIC_CAMERA;
    camera.orthoLeft = camera.orthoBottom = -10;
    camera.orthoRight = camera.orthoTop = 10;
    scene.activeCamera = camera;
    const read: number[][] = [];
    const ground = new StandardMaterial("ground", scene);
    ground.disableLighting = true;
    for (const { nodes, wires = [], read: [node, pin], range: [low, high], mesh: { scale = [1, 1, 1], rotation = [0, 0, 0], position = [0, 0, 0] } = {}, model, tangents, middle, swung, instance, quality, roll = 0, decal, slope = 0, offset, moves, textures = {}, pass, every, attributes } of cases) {
      camera.rotation.z = roll;
      const doc = createDefaultMaterialDocument("Value", decal ? "decal" : pass ? "postProcess" : "surface");
      doc.shadingModel = "unlit";
      doc.twoSided = !decal;
      doc.edges = doc.edges.filter((edge) => edge.targetNodeId !== "output");
      const add = (id: string, type: string, pins: Readonly<Record<string, readonly number[] | string | boolean>> = {}) => doc.nodes.push({
        id, type, position: { x: 0, y: 0 },
        properties: Object.fromEntries(Object.entries(pins).map(([key, value]) => [type.startsWith("const.") || !Array.isArray(value) ? key : materialPinDefaultPropertyKey(key), Array.isArray(value) ? [...value] : value])),
      });
      const wire = (sourceNodeId: string, sourcePinId: string, targetNodeId: string, targetPinId: string) =>
        doc.edges.push({ id: `${sourceNodeId}.${sourcePinId}-${targetNodeId}.${targetPinId}`, sourceNodeId, sourcePinId, targetNodeId, targetPinId });
      for (const [id, type, pins] of nodes) add(id, type, pins);
      for (const edge of wires) wire(...edge);
      add("shown", "math.remap", { fromMin: [low], fromMax: [high] });
      wire(node, pin, "shown", "value");
      wire("shown", "out", "output", pass ? "color" : "baseColor");
      if (offset) {
        add("still", "math.multiply", { b: [0] });
        wire(node, pin, "still", "a");
        wire("still", "out", "output", "worldPositionOffset");
      }
      if (moves) wire(moves[0], moves[1], "output", "worldPositionOffset");
      const lowered = lowerMaterialDocument(setUseMaterialAttributes(doc, attributes === true), { quality });
      if (!lowered.ok) throw new Error(JSON.stringify(lowered.diagnostics));
      const ramps = new Map(Object.entries(textures).map(([guid, size]) => [guid, size === "levels" ? levels(engine) : ramp(scene, size)]));
      const cube = lowered.plan.textures.some(({ textureGuid }) => textureGuid === PROOF_CUBE) ? acquireProofCube(engine) : null;
      if (cube) ramps.set(PROOF_CUBE, cube.resource);
      const compiled = compileMaterialPlan(lowered.plan, { scene, name: "value", resolveTexture: (guid) => ramps.get(guid) ?? null });
      if (!compiled.ok) throw new Error(JSON.stringify(compiled.diagnostics));
      const problems = await compiled.ready;
      if (problems.length) throw new Error(JSON.stringify(problems));
      const made = MeshBuilder.CreatePlane("plane", { size: 90, updatable: !!swung }, scene);
      // Babylon's plane has U along +X.
      if (middle) made.bakeTransformIntoVertices(Matrix.Translation(...middle));
      if (tangents) made.setVerticesData("tangent", [0, 1, 2, 3].flatMap(() => [1, 0, 0, 1]));
      if (instance) {
        made.position.set(500, 500, 0);
        made.scaling.setAll(5);
      }
      const plane = instance ? made.createInstance("instance") : made;
      const component = model ? new TransformNode("component", scene) : plane;
      component.scaling.fromArray(scale);
      component.rotation.fromArray(rotation);
      component.position.fromArray(position).addInPlace(place);
      if (decal) {
        component.position.copyFrom(place);
        component.rotation.set(0, slope, 0);
        component.scaling.setAll(1);
        setDecalMaterialSource(scene, { resolve: () => compiled.material });
        const turned = Quaternion.RotationAxis(Vector3.Right(), -Math.PI / 2).multiply(Quaternion.FromEulerAngles(rotation[0], rotation[1], rotation[2]));
        spawnDynamicDecal(scene, { materialGuid: "value", position: [position[0] + place.x, position[1] + place.y, position[2] + place.z], rotation: [turned.x, turned.y, turned.z, turned.w], size: [40, 40, 40] });
      }
      if (model) {
        const importScale = new TransformNode("__importScale", scene);
        importScale.parent = component;
        importScale.scaling.setAll(100);
        plane.parent = importScale;
        if (model === "tilted") {
          const part = new TransformNode("part", scene);
          part.parent = importScale;
          part.scaling.y = 3;
          plane.parent = part;
          plane.rotation.x = Math.PI / 4;
        } else {
          plane.rotation.z = Math.PI / 2;
          plane.scaling.set(0.5, 0.25, 0.5);
        }
        noteModelFile(importScale);
      }
      made.material = decal || pass ? ground : compiled.material;
      const library = pass ? new MaterialLibrary({ acquireTexture: (guid) => ({ key: guid, resource: ramps.get(guid)!, release: () => {} }) }) : undefined;
      const passes = library ? view.attachPostProcess({ scene, camera, library, documentFor: () => doc, stack: [{ id: "value", materialGuid: "value", enabled: true, order: 0 }] }) : undefined;
      const deadline = performance.now() + 30_000;
      const settle = async () => {
        for (let settled = 0; settled < 2;) {
          engine.beginFrame();
          const result = view.render();
          engine.endFrame();
          // A decal shows once its program has compiled, which the frame does not wait for.
          const decals = sceneDecalStats(scene), shown = !decal || (decals.draws > 0 && decals.pending === 0);
          settled = result.rendered && result.readyForPresentation && shown ? settled + 1 : 0;
          if (performance.now() > deadline) {
            const effects = Object.values((engine as unknown as { _compiledEffects: Record<string, Effect> })._compiledEffects);
            throw new Error(`${nodes.at(-1)![1]} did not draw: ${JSON.stringify(effects.map((effect) => effect.getCompilationError()).filter(Boolean))}`);
          }
          if (settled < 2) await new Promise<void>((resolve) => setTimeout(resolve, 4));
        }
      };
      await settle();
      if (swung) {
        made.updateVerticesData("position", made.getVerticesData("position")!.map((value, index) => value + swung[index % 3]!), false);
        await settle();
      }
      const pixels = await (every ? engine.readPixels(0, 0, SIZE, SIZE) : engine.readPixels(SIZE / 2, SIZE / 2, 1, 1)), all = new Uint8Array(pixels.buffer, pixels.byteOffset, pixels.byteLength);
      const bytes = every ? [Math.min, Math.max].flatMap((most) => [0, 1, 2].map((channel) => most(...all.filter((_, index) => index % 4 === channel)))) : [...all.subarray(0, 3)];
      read.push(bytes.map((byte) => {
        const encoded = byte / 255;
        // A pass writes display values: what its graph gives is what shows.
        return low + (pass ? encoded : encoded <= 0.04045 ? encoded / 12.92 : ((encoded + 0.055) / 1.055) ** 2.4) * (high - low);
      }));
      passes?.dispose();
      library?.dispose();
      component.dispose();
      made.dispose();
      clearDecals(scene);
      compiled.dispose();
      cube?.release();
      ramps.delete(PROOF_CUBE);
      for (const texture of ramps.values()) texture.dispose();
    }
    return read;
  } finally {
    view.dispose();
    scene.dispose();
    engine.dispose();
    canvas.remove();
  }
}
