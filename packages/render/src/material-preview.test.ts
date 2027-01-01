import { afterEach, describe, expect, it, vi } from "vitest";
import { Animation } from "@babylonjs/core/Animations/animation";
import { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import { Camera } from "@babylonjs/core/Cameras/camera";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { meshFileMatrix } from "./mesh-file-axes";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { NodeMaterial } from "@babylonjs/core/Materials/Node/nodeMaterial";
import { RenderTargetTexture } from "@babylonjs/core/Materials/Textures/renderTargetTexture";
import { Scene } from "@babylonjs/core/scene";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import { MATERIAL_PREVIEW_MESHES, createDefaultMaterialDocument } from "@haptic/shader-graph";
import { normalizeCelShadingSettings } from "@haptic/core";
import { isEngineDefaultMaterial } from "./default-material";
import { setSceneRenderSettings } from "./scene-render-mode";
import { MaterialLibrary } from "./material-library";
import { adaptNullEngineFrameGraph } from "./framegraph-test-fixtures";
import {
  MATERIAL_PREVIEW_MESH_NAME,
  aimPreviewCameraAtMesh,
  attachMaterialPreviewGestures,
  createMaterialPreviewMesh,
  createMaterialPreviewPresenter,
  createMaterialPreviewScene,
  renderPreviewFrame,
  type MaterialPreviewScene,
} from "./material-preview";
import { encodeTriangleGlb, encodeUvHierarchyGlb } from "./glb-test-fixtures";
import { SCENE_SHADER_WARM_TIMEOUT_MS } from "./stall-deadline";
import { installVirtualClock, POLL_MS } from "./virtual-clock-test-fixtures";
import { visualMeshes } from "./visual-meshes";
import { markSceneReadinessDirty } from "./scene-readiness-signal";
import { setGlobalParameterCatalog } from "./global-parameter-values";

type Listener = (event: Event) => void;

/** Node has no DOM canvas; gestures only need the listener surface. */
class FakeCanvas {
  clientWidth = 320;
  clientHeight = 180;
  #width = 320;
  #height = 180;
  widthAssigns = 0;
  heightAssigns = 0;
  readonly listeners = new Map<string, Set<Listener>>();
  capturedPointers: number[] = [];
  readonly dataset: Record<string, string> = {};

  get width(): number {
    return this.#width;
  }

  set width(value: number) {
    this.widthAssigns += 1;
    this.#width = value;
  }

  get height(): number {
    return this.#height;
  }

  set height(value: number) {
    this.heightAssigns += 1;
    this.#height = value;
  }

  addEventListener(type: string, listener: Listener): void {
    const set = this.listeners.get(type) ?? new Set<Listener>();
    set.add(listener);
    this.listeners.set(type, set);
  }

  removeEventListener(type: string, listener: Listener): void {
    this.listeners.get(type)?.delete(listener);
  }

  setPointerCapture(pointerId: number): void {
    this.capturedPointers.push(pointerId);
  }

  getBoundingClientRect() {
    return {
      left: 0,
      top: 0,
      width: this.clientWidth,
      height: this.clientHeight,
    };
  }

  capturedImages: Array<{
    data: Uint8ClampedArray;
    width?: number;
    height?: number;
  }> = [];

  getContext(): {
    clearRect: () => void;
    putImageData: (image: { data: Uint8ClampedArray }) => void;
    createImageData: (width: number, height: number) => ImageData;
  } {
    return {
      clearRect: () => {},
      putImageData: (image) => {
        this.capturedImages.push(image);
      },
      createImageData: (width, height) =>
        ({
          data: new Uint8ClampedArray(width * height * 4),
          width,
          height,
        }) as ImageData,
    };
  }

  emit(type: string, event: Record<string, unknown>): void {
    const payload = { preventDefault: () => {}, ...event } as unknown as Event;
    for (const listener of this.listeners.get(type) ?? []) {
      listener(payload);
    }
  }

  listenerCount(): number {
    let total = 0;
    for (const set of this.listeners.values()) total += set.size;
    return total;
  }
}

function pointer(pointerId: number, x: number, y: number) {
  return { pointerId, clientX: x, clientY: y };
}

const disposers: Array<() => void> = [];

afterEach(() => {
  while (disposers.length > 0) disposers.pop()?.();
});

function engine(): NullEngine {
  const created = adaptNullEngineFrameGraph(new NullEngine());
  disposers.push(() => created.dispose());
  return created;
}

describe("material preview scene", () => {
  it("previews Text-domain glyphs and retires their atlas when leaving Text", () => {
    const host = createMaterialPreviewScene(engine() as never);
    disposers.push(host.dispose);
    const library = new MaterialLibrary();
    disposers.push(() => library.dispose());
    const material = library.resolve(host.scene, "text", createDefaultMaterialDocument("Letters", "text"))!;
    host.applyMaterial(material);
    const root = host.scene.getMeshByName("materialPreviewText")!;
    expect(root.getChildMeshes().length).toBeGreaterThan(0);
    expect(root.getChildMeshes().every((glyph) => glyph.material === material)).toBe(true);
    expect(host.mesh.isEnabled()).toBe(false);
    host.applyMaterial(new StandardMaterial("surface", host.scene));
    expect(root.isDisposed()).toBe(true);
    expect(host.mesh.isEnabled()).toBe(true);
    expect(host.scene.textures.some((texture) => texture.name.includes("bitmap-atlas"))).toBe(false);
  });
  it("previews a User Interface Material on one quad filling an orthographic view, inert, and restores the orbit after", () => {
    const created = engine();
    const host = createMaterialPreviewScene(created as never);
    disposers.push(host.dispose);
    const library = new MaterialLibrary();
    disposers.push(() => library.dispose());
    host.camera.alpha = 1.2;
    host.camera.beta = 0.8;
    host.camera.radius = 500;
    const orbit = { alpha: 1.2, beta: 0.8, radius: 500, target: host.camera.target.asArray() };
    const sky = new Mesh("sky", host.scene);
    sky.metadata = { skybox: true };
    const material = library.resolve(host.scene, "widget", createDefaultMaterialDocument("Widget", "ui"))!;
    host.applyMaterial(material);
    expect(host.flat).toBe(true);
    // Over the dark backdrop: a pale shape would not show in front of the sky's bright horizon.
    expect(sky.isVisible).toBe(false);
    expect(host.mesh.isEnabled()).toBe(false);
    expect(host.camera.mode).toBe(Camera.ORTHOGRAPHIC_CAMERA);
    const quad = host.scene.getMeshByName("materialPreviewUserInterface")!;
    expect(quad.material).toBe(material);
    // Every vertex lands on the view's edge its UV names (UV 0 at the top left, V down), whatever the buffer's shape.
    const filled = () => {
      const transform = host.camera.getViewMatrix(true).multiply(host.camera.getProjectionMatrix(true));
      const positions = quad.getVerticesData(VertexBuffer.PositionKind)!;
      const uvs = quad.getVerticesData(VertexBuffer.UVKind)!;
      return Array.from({ length: uvs.length / 2 }, (_, index) => {
        const clip = Vector3.TransformCoordinates(Vector3.FromArray(positions, index * 3), transform);
        const expected = [uvs[index * 2]! * 2 - 1, 1 - uvs[index * 2 + 1]! * 2];
        return [clip.x, clip.y].map((value, axis) => Math.abs(value - expected[axis]!) < 1e-5);
      }).flat().every(Boolean);
    };
    expect(filled()).toBe(true);
    vi.spyOn(created, "getRenderWidth").mockReturnValue(1600);
    vi.spyOn(created, "getRenderHeight").mockReturnValue(200);
    expect(filled()).toBe(true);
    vi.restoreAllMocks();
    // Orbit, pinch, wheel and the zoom buttons do nothing.
    const canvas = new FakeCanvas();
    const gestures = attachMaterialPreviewGestures(canvas as unknown as HTMLCanvasElement, host.camera);
    disposers.push(() => gestures.dispose());
    const flatCamera = [host.camera.alpha, host.camera.beta, host.camera.radius];
    canvas.emit("pointerdown", pointer(1, 160, 90));
    canvas.emit("pointermove", pointer(1, 240, 130));
    canvas.emit("pointerup", pointer(1, 240, 130));
    canvas.emit("wheel", { deltaY: -240 });
    gestures.zoomDrive.step(1);
    expect([host.camera.alpha, host.camera.beta, host.camera.radius]).toEqual(flatCamera);
    // A material of another domain restores the sky, the orbit camera and the mesh; the mesh choice applies again.
    host.applyMaterial(new StandardMaterial("surface", host.scene));
    expect(host.flat).toBe(false);
    expect(sky.isVisible).toBe(true);
    expect(quad.isDisposed()).toBe(true);
    expect(host.mesh.isEnabled()).toBe(true);
    expect(host.camera.mode).toBe(Camera.PERSPECTIVE_CAMERA);
    expect([host.camera.orthoLeft, host.camera.orthoRight, host.camera.orthoBottom, host.camera.orthoTop]).toEqual([null, null, null, null]);
    expect({ alpha: host.camera.alpha, beta: host.camera.beta, radius: host.camera.radius, target: host.camera.target.asArray() }).toEqual(orbit);
  });
  it("previews a Surface Material flat on the 2D mesh whichever comes first, and restores the orbit on another mesh", async () => {
    const host = createMaterialPreviewScene(engine() as never);
    disposers.push(host.dispose);
    host.camera.alpha = 1.2;
    host.camera.beta = 0.8;
    host.camera.radius = 500;
    const surface = new StandardMaterial("surface", host.scene);
    const flatOn = (material: StandardMaterial) => {
      expect(host.flat).toBe(true);
      expect(host.camera.mode).toBe(Camera.ORTHOGRAPHIC_CAMERA);
      expect([host.camera.orthoLeft, host.camera.orthoRight, host.camera.orthoBottom, host.camera.orthoTop]).toEqual([-0.5, 0.5, -0.5, 0.5]);
      expect(host.mesh.isEnabled()).toBe(false);
      expect(host.scene.getMeshByName("materialPreviewUserInterface")!.material).toBe(material);
    };
    const orbitRestored = () => {
      expect(host.flat).toBe(false);
      expect(host.scene.getMeshByName("materialPreviewUserInterface")).toBeNull();
      expect(host.mesh.isEnabled()).toBe(true);
      expect(host.camera.mode).toBe(Camera.PERSPECTIVE_CAMERA);
      expect([host.camera.orthoLeft, host.camera.orthoRight, host.camera.orthoBottom, host.camera.orthoTop]).toEqual([null, null, null, null]);
      expect([host.camera.alpha, host.camera.beta, host.camera.radius]).toEqual([1.2, 0.8, 500]);
    };
    // The mesh chosen before the Material arrives.
    await host.setMesh("flat");
    host.applyMaterial(surface);
    flatOn(surface);
    await host.setMesh("sphere");
    orbitRestored();
    expect(host.mesh.material).toBe(surface);
    // The Material applied before the mesh is chosen, then a later Material keeps the 2D view.
    await host.setMesh("flat");
    flatOn(surface);
    const next = new StandardMaterial("next", host.scene);
    host.applyMaterial(next);
    flatOn(next);
    await host.setMesh("plane");
    orbitRestored();
  });
  it("starts flat with the 2D mesh, which Text, Decal and particle Materials ignore", () => {
    const host = createMaterialPreviewScene(engine() as never, { mesh: "flat" });
    disposers.push(host.dispose);
    expect(host.flat).toBe(true);
    const library = new MaterialLibrary();
    disposers.push(() => library.dispose());
    host.applyMaterial(library.resolve(host.scene, "text", createDefaultMaterialDocument("Letters", "text"))!);
    expect(host.flat).toBe(false);
    expect(host.scene.getMeshByName("materialPreviewText")).not.toBeNull();
    host.applyMaterial(library.resolve(host.scene, "decal", createDefaultMaterialDocument("Stamp", "decal"))!);
    expect(host.flat).toBe(false);
    expect(host.decalStageMeshes().length).toBeGreaterThan(0);
    // The stage's own pose, not one worked out again from where the camera was.
    expect([host.camera.alpha, host.camera.beta, host.camera.radius].map((value) => Math.round(value * 1000) / 1000)).toEqual([-1.047, 0.95, 420]);
    host.applyMaterial(new StandardMaterial("surface", host.scene));
    expect(host.flat).toBe(true);
    expect(host.decalStageMeshes()).toHaveLength(0);
    host.applyParticleMaterial(new NodeMaterial("particle-preview", host.scene));
    host.applyMaterial(null);
    expect(host.flat).toBe(false);
    expect(host.scene.getMeshByName("materialPreviewParticlePlane")).not.toBeNull();
  });
  it("previews one particle plane and removes it when leaving the domain", () => {
    const host = createMaterialPreviewScene(engine() as never);
    disposers.push(host.dispose);
    const material = new NodeMaterial("particle-preview", host.scene);
    host.applyParticleMaterial(material);
    expect(host.mesh.isEnabled()).toBe(false);
    expect(host.scene.particleSystems).toHaveLength(0);
    const plane = host.scene.getMeshByName("materialPreviewParticlePlane")!;
    expect(plane.getTotalIndices()).toBe(6);
    expect(plane.material).toBe(material);
    host.applyMaterial(new StandardMaterial("surface", host.scene));
    expect(plane.isDisposed()).toBe(true);
    expect(host.mesh.isEnabled()).toBe(true);
    host.applyParticleMaterial(material);
    host.applyParticleMaterial(null);
    expect(host.scene.getMeshByName("materialPreviewParticlePlane")).toBeNull();
    expect(host.scene.particleSystems).toHaveLength(0);
  });
  it("goes back to the mesh's view after Particle, Text and Decal previews turned the camera", () => {
    const host = createMaterialPreviewScene(engine() as never);
    disposers.push(host.dispose);
    host.camera.alpha = -1.2;
    host.camera.beta = 0.9;
    host.camera.radius = 300;
    const view = () => ({ alpha: host.camera.alpha, beta: host.camera.beta, radius: host.camera.radius, target: host.camera.target.asArray() });
    const mesh = view();
    const ofDomain = (materialDomain: string) => {
      const material = new StandardMaterial(materialDomain, host.scene);
      material.metadata = { materialDomain };
      return material;
    };
    host.applyParticleMaterial(new NodeMaterial("particle", host.scene));
    expect(view()).not.toEqual(mesh);
    host.applyMaterial(ofDomain("text"));
    host.applyMaterial(ofDomain("decal"));
    expect(view()).not.toEqual(mesh);
    host.applyMaterial(ofDomain("surface"));
    expect(view()).toEqual(mesh);
  });
  it("keeps the preview mesh hidden behind the particle plane through the editor's compile sequence", async () => {
    const host = createMaterialPreviewScene(engine() as never);
    disposers.push(host.dispose);
    const material = new NodeMaterial("particle-preview", host.scene);
    // The editor's particle-domain compile: the plane first, then no mesh Material.
    host.applyParticleMaterial(material);
    host.applyMaterial(null);
    expect(host.scene.getMeshByName("materialPreviewParticlePlane")).not.toBeNull();
    expect(host.mesh.isEnabled()).toBe(false);
    // A new preview mesh starts hidden while the plane is up, and stays hidden through the next compile.
    await host.setMesh("sphere");
    expect(host.mesh.isEnabled()).toBe(false);
    host.applyParticleMaterial(material);
    host.applyMaterial(null);
    expect(host.mesh.isEnabled()).toBe(false);
    // Leaving the domain removes the plane and shows the mesh again.
    host.applyParticleMaterial(null);
    expect(host.scene.getMeshByName("materialPreviewParticlePlane")).toBeNull();
    expect(host.mesh.isEnabled()).toBe(true);
  });
  it("builds a mesh for every preview primitive", () => {
    const scene = new Scene(engine());
    disposers.push(() => scene.dispose());
    for (const kind of MATERIAL_PREVIEW_MESHES) {
      const mesh = createMaterialPreviewMesh(scene, kind);
      expect(mesh.getTotalVertices()).toBeGreaterThan(0);
      mesh.dispose();
    }
  });

  it("collapses the cone apex onto the axis", () => {
    const scene = new Scene(engine());
    disposers.push(() => scene.dispose());
    const cone = createMaterialPreviewMesh(scene, "cone");
    const positions = cone.getVerticesData("position")!;
    let maxY = -Infinity;
    for (let index = 1; index < positions.length; index += 3) {
      maxY = Math.max(maxY, positions[index]!);
    }
    let widestAtTop = 0;
    for (let index = 0; index < positions.length; index += 3) {
      if (Math.abs(positions[index + 1]! - maxY) > 1e-5) continue;
      widestAtTop = Math.max(
        widestAtTop,
        Math.hypot(positions[index]!, positions[index + 2]!),
      );
    }
    expect(widestAtTop).toBeLessThan(1e-5);
  });

  it("falls back to a cube when a custom mesh has no bytes", () => {
    const scene = new Scene(engine());
    disposers.push(() => scene.dispose());
    const mesh = createMaterialPreviewMesh(scene, "custom");
    expect(mesh.getTotalVertices()).toBe(24);
    expect(mesh.name).toBe(MATERIAL_PREVIEW_MESH_NAME);
  });

  it("loads the full custom Model hierarchy with UVs and paints every part", async () => {
    const host = createMaterialPreviewScene(engine() as never);
    disposers.push(() => host.dispose());
    await host.setMesh("custom", encodeUvHierarchyGlb());
    const visuals = visualMeshes(host.mesh);
    expect(visuals).toHaveLength(2);
    for (const part of visuals) {
      expect(
        part.getVerticesData(VertexBuffer.UVKind)?.length ?? 0,
      ).toBeGreaterThan(0);
    }
    const preview = new StandardMaterial("preview", host.scene);
    host.applyMaterial(preview);
    for (const part of visuals) {
      expect(part.material).toBe(preview);
    }
  });

  /** How high and wide of the view the corners of what the mesh draws reach, 1 being its edge, and the depth planes they lie between, 0 to 1. */
  function inView(host: ReturnType<typeof createMaterialPreviewScene>) {
    host.camera.computeWorldMatrix();
    const transform = host.camera.getViewMatrix(true).multiply(host.camera.getProjectionMatrix(true));
    const corners = visualMeshes(host.mesh).flatMap((part) => {
      part.computeWorldMatrix(true);
      return part.getBoundingInfo().boundingBox.vectorsWorld.map((corner) => Vector3.TransformCoordinates(corner, transform));
    });
    return { edge: Math.max(...corners.flatMap(({ x, y }) => [Math.abs(x), Math.abs(y)])), near: Math.min(...corners.map(({ z }) => z)), far: Math.max(...corners.map(({ z }) => z)) };
  }

  it.each([["3 cm", 3], ["1 m", 100], ["30 m", 3000], ["300 m", 30_000]] as const)("shows a custom Model of %s whole, in the size it has in a game, and gives the camera back with the next mesh", async (_, height) => {
    const host = createMaterialPreviewScene(engine() as never);
    disposers.push(() => host.dispose());
    const held = () => [host.camera.radius, host.camera.lowerRadiusLimit, host.camera.upperRadiusLimit, host.camera.minZ, host.camera.maxZ];
    const before = held();
    // The file's triangle is 1 by 1, in metres: its Import Scale makes it as large as the Model asked for.
    await host.setMesh("custom", encodeTriangleGlb(), height);
    const [part] = visualMeshes(host.mesh) as [Mesh], box = part.getBoundingInfo().boundingBox;
    part.computeWorldMatrix(true);
    expect(box.maximumWorld.y - box.minimumWorld.y).toBeCloseTo(height, 2);
    expect(Vector3.TransformCoordinates(Vector3.Up(), meshFileMatrix(part)).y).toBeCloseTo(height, 2);
    expect(host.camera.radius / box.maximumWorld.subtract(box.minimumWorld).length()).toBeCloseTo(1.5, 5);
    // A frame keeps the distance: no limit pulls the camera back in.
    host.scene.render();
    for (const zoom of [1, host.camera.upperRadiusLimit! / host.camera.radius, host.camera.lowerRadiusLimit! / host.camera.radius]) {
      const fitted = host.camera.radius;
      host.camera.radius = fitted * zoom;
      const { edge, near, far } = inView(host);
      if (zoom >= 1) expect(edge).toBeLessThan(0.95);
      expect(near).toBeGreaterThan(0);
      expect(far).toBeLessThan(1);
      host.camera.radius = fitted;
    }
    expect(inView(host).edge).toBeGreaterThan(0.3);
    await host.setMesh("sphere");
    expect(held()).toEqual(before);
  });

  it("keeps a zoom made by hand while the same custom Model is set again, and fits another", async () => {
    const host = createMaterialPreviewScene(engine() as never);
    disposers.push(() => host.dispose());
    await host.setMesh("custom", encodeTriangleGlb(), 3000);
    const fitted = host.camera.radius;
    host.camera.radius = fitted * 0.6;
    await host.setMesh("custom", encodeTriangleGlb(), 3000);
    expect(host.camera.radius).toBe(fitted * 0.6);
    await host.setMesh("custom", encodeTriangleGlb(), 6000);
    expect(host.camera.radius).toBeCloseTo(fitted * 2, 3);
  });

  it("fits a custom Model that is set while a Decal's stage shows, and gives the camera back to a shape set there", async () => {
    const host = createMaterialPreviewScene(engine() as never);
    disposers.push(() => host.dispose());
    const before = host.camera.radius, stage = [420, 1200];
    const surface = new StandardMaterial("surface", host.scene), decal = new StandardMaterial("decal", host.scene);
    decal.metadata = { materialDomain: "decal" };
    host.applyMaterial(decal);
    await host.setMesh("custom", encodeTriangleGlb(), 3000);
    expect([host.camera.radius, host.camera.upperRadiusLimit]).toEqual(stage);
    host.applyMaterial(surface);
    expect(inView(host).edge).toBeLessThan(0.95);
    expect(host.camera.radius).toBeCloseTo(1.5 * 3000 * Math.SQRT2, 2);
    // Back to the stage, which a camera 64 m away would not show.
    host.applyMaterial(decal);
    expect([host.camera.radius, host.camera.upperRadiusLimit]).toEqual(stage);
    await host.setMesh("sphere");
    host.applyMaterial(surface);
    expect([host.camera.radius, host.camera.upperRadiusLimit]).toEqual([before, 1200]);
  });

  it("loads a custom Model nested in a larger ArrayBuffer", async () => {
    const host = createMaterialPreviewScene(engine() as never);
    disposers.push(() => host.dispose());
    const glb = encodeTriangleGlb();
    const padded = new Uint8Array(glb.byteLength + 32);
    padded.fill(0xab);
    padded.set(glb, 16);
    const view = padded.subarray(16, 16 + glb.byteLength);
    expect(view.byteOffset).toBe(16);
    await host.setMesh("custom", view);
    expect(visualMeshes(host.mesh).length).toBeGreaterThan(0);
    expect(host.mesh.visibility).toBe(0);
  });

  it("creates a scene with a camera, lights and a mesh", () => {
    const host = createMaterialPreviewScene(engine() as never);
    disposers.push(() => host.dispose());
    expect(host.scene.cameras.length).toBe(1);
    expect(host.scene.lights.length).toBeGreaterThan(0);
    expect(host.mesh.name).toBe(MATERIAL_PREVIEW_MESH_NAME);
    expect(host.mesh.getTotalVertices()).toBe(24);
    expect(isEngineDefaultMaterial(host.scene.defaultMaterial)).toBe(true);
    // A metre-scale studio in centimetres, so a Material that tiles by world position previews as it draws in a scene:
    // a 1.4 m cube seen from 4 m.
    host.mesh.refreshBoundingInfo();
    expect(host.mesh.getBoundingInfo().boundingBox.extendSize.x * 2).toBeCloseTo(140, 6);
    expect(host.camera.radius).toBeCloseTo(400, 6);
  });

  it("binds the same CEL uniforms as world scenes", async () => {
    const host = createMaterialPreviewScene(engine() as never);
    disposers.push(() => host.dispose());
    setSceneRenderSettings(host.scene, {
      mode: "cel",
      cel: normalizeCelShadingSettings({
        shadowBands: 4,
        shadowThreshold: 0.4,
        shadowStrength: 0.7,
        specularStrength: 0.3,
        specularSize: 0.25,
      }),
    });
    // The engine default is a graph Material, which follows the render mode itself.
    const material = host.scene.defaultMaterial as NodeMaterial;
    const mesh = host.mesh;
    mesh.material = material;
    host.scene.setTransformMatrix(Matrix.Identity(), Matrix.Identity());
    await vi.waitFor(() => expect(material.compiledShaders).toContain("hapticCelLighting"));
    await material.forceCompilationAsync(mesh);
    const subMesh = mesh.subMeshes[0]!;
    expect(material.isReadyForSubMesh(mesh, subMesh)).toBe(true);
    const uniforms = vi.spyOn(subMesh.effect!, "setFloat4");
    material.bindForSubMesh(mesh.computeWorldMatrix(), mesh, subMesh);
    expect(
      uniforms.mock.calls.filter(([name]) => name === "hapticCelBands").at(-1),
    // Bands - 1, the ramp's exponent and the first lit band's brightness, as `bindCelSettings` packs them.
    ).toEqual(["hapticCelBands", 3, expect.closeTo(Math.log(0.5) / Math.log(0.4), 6), 0,
      expect.closeTo((0.5 / 3) ** (Math.log(0.4) / Math.log(0.5)), 6)]);
    expect(
      uniforms.mock.calls.filter(([name]) => name === "hapticCelShade").at(-1),
    // What shade keeps of a surface's colour: 1 - Shadow Strength, grey without a sky's light to take a hue from.
    ).toEqual(["hapticCelShade", expect.closeTo(0.3, 6), expect.closeTo(0.3, 6), expect.closeTo(0.3, 6), 0]);
    expect(
      uniforms.mock.calls.filter(([name]) => name === "hapticCelSpecular").at(-1),
    // Strength, the highlight's cosine (Specular Size is its sine) and a rect light's form-factor threshold.
    ).toEqual(["hapticCelSpecular", 0.3, expect.closeTo(Math.sqrt(1 - 0.25 ** 2), 6), 0.75, 0]);
  });

  it("swaps the primitive while keeping the applied material", async () => {
    const host = createMaterialPreviewScene(engine() as never);
    disposers.push(() => host.dispose());
    const before = host.mesh.getTotalVertices();
    const next = await host.setMesh("sphere");
    expect(next.getTotalVertices()).not.toBe(before);
    expect(host.scene.meshes.length).toBe(1);
  });

  it("disposes the old mesh when the primitive changes", async () => {
    const host = createMaterialPreviewScene(engine() as never);
    disposers.push(() => host.dispose());
    const original = host.mesh;
    await host.setMesh("plane");
    expect(original.isDisposed()).toBe(true);
  });

  it("aims the camera at a mesh that is not at the origin", () => {
    const scene = new Scene(engine());
    disposers.push(() => scene.dispose());
    const camera = new ArcRotateCamera(
      "aim",
      0,
      Math.PI / 2,
      4,
      Vector3.Zero(),
      scene,
    );
    const mesh = MeshBuilder.CreateBox("offset", { size: 1 }, scene);
    mesh.position.set(2, 3, 4);
    mesh.computeWorldMatrix(true);
    aimPreviewCameraAtMesh(camera, mesh);
    expect(camera.target.x).toBeCloseTo(2);
    expect(camera.target.y).toBeCloseTo(3);
    expect(camera.target.z).toBeCloseTo(4);
    // Seen from the same angle and distance.
    expect([camera.alpha, camera.beta, camera.radius]).toEqual([0, Math.PI / 2, 4]);
  });

  it("aims at visible glTF parts, not the hidden placeholder cube", () => {
    const scene = new Scene(engine());
    disposers.push(() => scene.dispose());
    const camera = new ArcRotateCamera(
      "aim",
      0,
      Math.PI / 2,
      4,
      Vector3.Zero(),
      scene,
    );
    const placeholder = MeshBuilder.CreateBox(
      "placeholder",
      { size: 10 },
      scene,
    );
    placeholder.visibility = 0;
    const part = MeshBuilder.CreateBox("part", { size: 1 }, scene);
    part.position.set(0, 8, 0);
    part.parent = placeholder;
    placeholder.computeWorldMatrix(true);
    part.computeWorldMatrix(true);
    aimPreviewCameraAtMesh(camera, placeholder);
    expect(camera.target.x).toBeCloseTo(0);
    expect(camera.target.y).toBeCloseTo(8);
    expect(camera.target.z).toBeCloseTo(0);
  });

  it("reframes the camera when the preview primitive changes", async () => {
    const host = createMaterialPreviewScene(engine() as never);
    disposers.push(() => host.dispose());
    host.mesh.position.set(1.5, 0, 0);
    host.mesh.computeWorldMatrix(true);
    const next = await host.setMesh("cube");
    next.computeWorldMatrix(true);
    const center = next.getBoundingInfo().boundingBox.centerWorld;
    expect(host.camera.target.x).toBeCloseTo(center.x);
    expect(host.camera.target.y).toBeCloseTo(center.y);
    expect(host.camera.target.z).toBeCloseTo(center.z);
  });

  it("disposes its scene on close", async () => {
    const created = engine();
    const host = createMaterialPreviewScene(created as never);
    const scene = host.scene;
    host.dispose();
    await vi.waitFor(() => expect(scene.isDisposed).toBe(true));
  });

  it("previews a post-process material as a FrameGraph pass, never a camera pass", async () => {
    const host = createMaterialPreviewScene(engine() as never);
    disposers.push(() => host.dispose());
    const library = new MaterialLibrary();
    disposers.push(() => library.dispose());
    host.applyPostProcess({ library, materialGuid: "pp", document: createDefaultMaterialDocument("Blur", "postProcess") });
    await host.renderer.prepare();
    expect(host.camera._postProcesses.filter(Boolean)).toEqual([]);
    expect(host.renderer.postProcessPassCount()).toBe(1);
    host.applyPostProcess(null);
    await host.renderer.prepare();
    expect(host.renderer.postProcessPassCount()).toBe(0);
  });

  it("defers preview Scene disposal until its renderer confirms release", async () => {
    const host = createMaterialPreviewScene(engine() as never);
    let release!: () => void;
    const held = new Promise<void>((resolve) => { release = resolve; });
    vi.spyOn(host.renderer, "whenReleased").mockReturnValue(held);
    const scene = host.scene;
    host.dispose();
    await Promise.resolve();
    expect(scene.isDisposed).toBe(false);
    release();
    await host.whenReleased();
    expect(scene.isDisposed).toBe(true);
  });
});

describe("renderPreviewFrame", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  /** A preview host whose renderer answers its nth draw with `presentable(n)`. */
  function previewHost(presentable: (draw: number) => boolean) {
    const host = createMaterialPreviewScene(engine() as never);
    disposers.push(() => host.dispose());
    vi.spyOn(host.renderer, "prepare").mockResolvedValue({ path: "frameGraph" });
    let draws = 0;
    vi.spyOn(host.renderer, "render").mockImplementation(() => {
      draws += 1;
      return { path: "frameGraph", rendered: true, readyForPresentation: presentable(draws) };
    });
    return host;
  }

  // Without KHR_parallel_shader_compile a draw links the effects it needs before it returns.
  it("presents a frame whose draw held the thread for longer than the shader warm bound", async () => {
    const clock = installVirtualClock();
    const host = previewHost((draw) => {
      clock.advance(draw === 1 ? 15_000 : POLL_MS);
      return draw > 1;
    });
    await expect(renderPreviewFrame(host)).resolves.toBe(true);
    expect(clock.elapsed()).toBeGreaterThan(SCENE_SHADER_WARM_TIMEOUT_MS);
  });

  it("gives up on a frame that never becomes presentable at the shader warm bound", async () => {
    const clock = installVirtualClock();
    const host = previewHost(() => { clock.advance(POLL_MS); return false; });
    await expect(renderPreviewFrame(host)).resolves.toBe(false);
    expect(clock.elapsed()).toBeLessThanOrEqual(SCENE_SHADER_WARM_TIMEOUT_MS + POLL_MS);
  });
});

describe("material preview orbit gestures", () => {
  it("orbits around a fixed target so the camera position moves", () => {
    const host = createMaterialPreviewScene(engine() as never);
    disposers.push(() => host.dispose());
    const canvas = new FakeCanvas();
    const handle = attachMaterialPreviewGestures(
      canvas as unknown as HTMLCanvasElement,
      host.camera,
    );
    disposers.push(() => handle.dispose());
    host.camera.getViewMatrix();
    const targetBefore = host.camera.target.clone();
    const positionBefore = host.camera.position.clone();
    const alphaBefore = host.camera.alpha;

    canvas.emit("pointerdown", pointer(1, 160, 90));
    canvas.emit("pointermove", pointer(1, 220, 110));
    canvas.emit("pointerup", pointer(1, 220, 110));
    host.camera.getViewMatrix();

    expect(host.camera.alpha).not.toBeCloseTo(alphaBefore, 5);
    expect(host.camera.target.x).toBeCloseTo(targetBefore.x, 5);
    expect(host.camera.target.y).toBeCloseTo(targetBefore.y, 5);
    expect(host.camera.target.z).toBeCloseTo(targetBefore.z, 5);
    expect(
      host.camera.position.subtract(positionBefore).length(),
    ).toBeGreaterThan(0.01);
  });

  it("does not orbit when blockOrbit is true", () => {
    const host = createMaterialPreviewScene(engine() as never);
    disposers.push(() => host.dispose());
    const canvas = new FakeCanvas();
    const handle = attachMaterialPreviewGestures(
      canvas as unknown as HTMLCanvasElement,
      host.camera,
      { blockOrbit: () => true },
    );
    disposers.push(() => handle.dispose());
    const alphaBefore = host.camera.alpha;
    canvas.emit("pointerdown", pointer(1, 160, 90));
    canvas.emit("pointermove", pointer(1, 220, 110));
    canvas.emit("pointerup", pointer(1, 220, 110));
    expect(host.camera.alpha).toBeCloseTo(alphaBefore, 5);
  });

  it("decreases beta when dragging down to match the Scene viewport", () => {
    const host = createMaterialPreviewScene(engine() as never);
    disposers.push(() => host.dispose());
    const canvas = new FakeCanvas();
    const handle = attachMaterialPreviewGestures(
      canvas as unknown as HTMLCanvasElement,
      host.camera,
    );
    disposers.push(() => handle.dispose());
    const betaBefore = host.camera.beta;

    canvas.emit("pointerdown", pointer(1, 160, 90));
    canvas.emit("pointermove", pointer(1, 160, 140));
    canvas.emit("pointerup", pointer(1, 160, 140));

    expect(host.camera.beta).toBeLessThan(betaBefore);
  });

  it("zooms radius on wheel and pinch without panning the target", () => {
    const host = createMaterialPreviewScene(engine() as never);
    disposers.push(() => host.dispose());
    const canvas = new FakeCanvas();
    const handle = attachMaterialPreviewGestures(
      canvas as unknown as HTMLCanvasElement,
      host.camera,
    );
    disposers.push(() => handle.dispose());
    const targetBefore = host.camera.target.clone();
    const radiusBefore = host.camera.radius;

    canvas.emit("wheel", { deltaY: 240 });
    expect(host.camera.radius).toBeGreaterThan(radiusBefore);
    expect(host.camera.target.equals(targetBefore)).toBe(true);

    const afterWheel = host.camera.radius;
    canvas.emit("pointerdown", pointer(1, 100, 90));
    canvas.emit("pointerdown", pointer(2, 220, 90));
    canvas.emit("pointermove", pointer(1, 40, 90));
    canvas.emit("pointermove", pointer(2, 280, 90));
    expect(host.camera.radius).toBeLessThan(afterWheel);
    expect(host.camera.target.equals(targetBefore)).toBe(true);
  });

  it("orbits a new one-finger drag after a finger whose up never came, instead of zooming against it", () => {
    const host = createMaterialPreviewScene(engine() as never);
    disposers.push(() => host.dispose());
    const canvas = new FakeCanvas();
    const handle = attachMaterialPreviewGestures(canvas as unknown as HTMLCanvasElement, host.camera);
    disposers.push(() => handle.dispose());
    // A finger goes down and lifts, but its up never reaches the canvas.
    canvas.emit("pointerdown", { ...pointer(1, 40, 40), isPrimary: true });
    const alphaBefore = host.camera.alpha;
    const radiusBefore = host.camera.radius;
    // The next touch is a new gesture's primary pointer: one finger orbits.
    canvas.emit("pointerdown", { ...pointer(2, 160, 90), isPrimary: true });
    canvas.emit("pointermove", { ...pointer(2, 220, 110), isPrimary: true });
    expect(host.camera.alpha).not.toBeCloseTo(alphaBefore, 5);
    expect(host.camera.radius).toBeCloseTo(radiusBefore, 9);
  });

  it("goes back to orbiting when a pinching finger's capture is lost", () => {
    const host = createMaterialPreviewScene(engine() as never);
    disposers.push(() => host.dispose());
    const canvas = new FakeCanvas();
    const handle = attachMaterialPreviewGestures(canvas as unknown as HTMLCanvasElement, host.camera);
    disposers.push(() => handle.dispose());
    canvas.emit("pointerdown", { ...pointer(1, 100, 90), isPrimary: true });
    canvas.emit("pointerdown", { ...pointer(2, 220, 90), isPrimary: false });
    canvas.emit("lostpointercapture", pointer(2, 220, 90));
    const alphaBefore = host.camera.alpha;
    const radiusBefore = host.camera.radius;
    canvas.emit("pointermove", { ...pointer(1, 160, 110), isPrimary: true });
    expect(host.camera.alpha).not.toBeCloseTo(alphaBefore, 5);
    expect(host.camera.radius).toBeCloseTo(radiusBefore, 9);
  });

  it("notifies onChange after orbit, pinch, and wheel", () => {
    const host = createMaterialPreviewScene(engine() as never);
    disposers.push(() => host.dispose());
    const canvas = new FakeCanvas();
    const onChange = vi.fn();
    const handle = attachMaterialPreviewGestures(
      canvas as unknown as HTMLCanvasElement,
      host.camera,
      { onChange },
    );
    disposers.push(() => handle.dispose());
    canvas.emit("pointerdown", pointer(1, 160, 90));
    canvas.emit("pointermove", pointer(1, 220, 110));
    expect(onChange).toHaveBeenCalled();
    onChange.mockClear();
    canvas.emit("wheel", { deltaY: 240 });
    expect(onChange).toHaveBeenCalled();
  });

  it("taps only for a single pointer released in place", () => {
    const host = createMaterialPreviewScene(engine() as never);
    disposers.push(() => host.dispose());
    const canvas = new FakeCanvas();
    const onTap = vi.fn();
    const handle = attachMaterialPreviewGestures(
      canvas as unknown as HTMLCanvasElement,
      host.camera,
      { onTap },
    );
    disposers.push(() => handle.dispose());
    canvas.emit("pointerdown", pointer(1, 100, 90));
    canvas.emit("pointerdown", pointer(2, 220, 90));
    canvas.emit("pointermove", pointer(2, 280, 90));
    canvas.emit("pointerup", pointer(2, 280, 90));
    canvas.emit("pointerup", pointer(1, 100, 90));
    canvas.emit("pointerdown", pointer(3, 160, 90));
    canvas.emit("pointercancel", pointer(3, 160, 90));
    expect(onTap).not.toHaveBeenCalled();
    canvas.emit("pointerdown", pointer(4, 160, 90));
    canvas.emit("pointerup", pointer(4, 162, 91));
    expect(onTap).toHaveBeenCalledOnce();
    expect(onTap).toHaveBeenCalledWith(162, 91);
  });

  it("attaches listeners only to the preview canvas and drops them on dispose", () => {
    const host = createMaterialPreviewScene(engine() as never);
    disposers.push(() => host.dispose());
    const canvas = new FakeCanvas();
    const other = new FakeCanvas();
    const handle = attachMaterialPreviewGestures(
      canvas as unknown as HTMLCanvasElement,
      host.camera,
    );
    expect(canvas.listenerCount()).toBeGreaterThan(0);
    expect(other.listenerCount()).toBe(0);
    handle.dispose();
    expect(canvas.listenerCount()).toBe(0);
  });
});

describe("material preview presenter", () => {
  /** The first present binds the preview RTT; its graph then prepares. */
  async function prime(presenter: ReturnType<typeof createMaterialPreviewPresenter>, host: MaterialPreviewScene) {
    presenter.present({ force: true });
    await host.renderer.prepare();
  }

  async function previewHost(created = engine()) {
    const host = createMaterialPreviewScene(created as never);
    disposers.push(() => host.dispose());
    // Pixel/readback tests need a renderable material; NullEngine cannot upload
    // the editor default checker's RawTexture.
    host.applyMaterial(new StandardMaterial("preview-fixture", host.scene));
    await host.scene.whenReadyAsync();
    return host;
  }

  it("reports a render failure once while it repeats, and clears it only when a frame reaches the canvas", async () => {
    const host = await previewHost();
    const fail = () => { throw new Error("shader failed"); };
    const render = vi.spyOn(host.scene, "render").mockImplementationOnce(fail).mockImplementationOnce(fail).mockImplementationOnce(fail);
    const onError = vi.fn();
    const presenter = createMaterialPreviewPresenter(host, new FakeCanvas() as unknown as HTMLCanvasElement, { onError });
    disposers.push(() => presenter.dispose());
    await prime(presenter, host);
    expect(() => presenter.present({ force: true })).not.toThrow();
    presenter.present({ force: true });
    presenter.present({ force: true });
    expect(onError.mock.calls).toEqual([["shader failed"]]);
    presenter.present({ force: true });
    expect(render).toHaveBeenCalledTimes(4);
    await vi.waitFor(() => expect(onError).toHaveBeenLastCalledWith(null));
    expect(onError.mock.calls).toEqual([["shader failed"], [null]]);
  });

  it("keeps scheduling when mesh shader readiness throws", async () => {
    const host = await previewHost();
    vi.spyOn(host.mesh, "isReady").mockImplementationOnce(() => { throw new Error("compile failed"); });
    const render = vi.spyOn(host.scene, "render");
    const onError = vi.fn();
    const presenter = createMaterialPreviewPresenter(host, new FakeCanvas() as unknown as HTMLCanvasElement, { onError });
    disposers.push(() => presenter.dispose());
    expect(() => presenter.present({ force: true })).not.toThrow();
    expect(onError).toHaveBeenLastCalledWith("compile failed");
    await host.renderer.prepare();
    presenter.present({ force: true });
    expect(render).toHaveBeenCalledOnce();
    await vi.waitFor(() => expect(onError).toHaveBeenLastCalledWith(null));
  });

  it.each(["surface", "text", "ui"] as const)("waits for %s shader readiness without consuming the static preview frame interval", async (domain) => {
    const host = await previewHost();
    if (domain !== "surface") {
      const library = new MaterialLibrary();
      disposers.push(() => library.dispose());
      host.applyMaterial(library.resolve(host.scene, domain, createDefaultMaterialDocument("Preview", domain))!);
    }
    const drawn = domain === "text" ? host.scene.getMeshByName("materialPreviewText")!.getChildMeshes()
      : domain === "ui" ? [host.scene.getMeshByName("materialPreviewUserInterface")!] : [host.mesh];
    const readiness = drawn.map(mesh => vi.spyOn(mesh, "isReady").mockReturnValue(true));
    const ready = readiness[0]!.mockReturnValue(false);
    const render = vi.spyOn(host.scene, "render");
    const presenter = createMaterialPreviewPresenter(
      host,
      new FakeCanvas() as unknown as HTMLCanvasElement,
      { maxFps: 1, now: () => 0 },
    );
    disposers.push(() => presenter.dispose());

    presenter.present({ force: true });
    expect(render).not.toHaveBeenCalled();
    // Babylon's own readiness from here, so the probe sees the variant it processes drawn.
    ready.mockRestore();
    await host.renderer.prepare();
    presenter.present();
    expect(render).toHaveBeenCalledTimes(1);
  });

  it("retains forced redraws requested while the previous frame is being read", async () => {
    let finishRead!: (pixels: Uint8Array) => void;
    const read = vi
      .spyOn(RenderTargetTexture.prototype, "readPixels")
      .mockReturnValueOnce(
        new Promise((resolve) => {
          finishRead = resolve;
        }),
      )
      .mockResolvedValue(new Uint8Array(4));
    disposers.push(() => read.mockRestore());
    const host = await previewHost();
    const render = vi.spyOn(host.scene, "render");
    const presenter = createMaterialPreviewPresenter(
      host,
      new FakeCanvas() as unknown as HTMLCanvasElement,
      { maxFps: 1, now: () => 0 },
    );
    disposers.push(() => presenter.dispose());
    await prime(presenter, host);

    presenter.present();
    presenter.present({ force: true });
    expect(render).toHaveBeenCalledTimes(1);
    finishRead(new Uint8Array(4));
    await Promise.resolve();
    presenter.present();
    expect(render).toHaveBeenCalledTimes(2);
  });

  it("names on the canvas the mesh its picture shows, not one chosen since that picture was drawn", async () => {
    const reads: Array<(pixels: Uint8Array) => void> = [];
    const read = vi.spyOn(RenderTargetTexture.prototype, "readPixels").mockImplementation(() => new Promise((resolve) => { reads.push(resolve); }));
    disposers.push(() => read.mockRestore());
    vi.stubGlobal("ImageData", class {
      constructor(public data: Uint8ClampedArray, public width: number, public height: number) {}
    });
    disposers.push(() => vi.unstubAllGlobals());
    const host = await previewHost(), canvas = new FakeCanvas();
    const presenter = createMaterialPreviewPresenter(host, canvas as unknown as HTMLCanvasElement, { maxFps: 1, now: () => 0 });
    disposers.push(() => presenter.dispose());
    await prime(presenter, host);
    presenter.present();
    await host.setMesh("cone");
    expect(canvas.dataset.drawnMesh).toBeUndefined();
    reads[0]!(new Uint8Array(320 * 180 * 4));
    await vi.waitFor(() => expect(canvas.dataset.drawnMesh).toBe("cube"));
    await host.renderer.prepare();
    presenter.present({ force: true });
    expect(canvas.dataset.drawnMesh).toBe("cube");
    reads[1]!(new Uint8Array(320 * 180 * 4));
    await vi.waitFor(() => expect(canvas.dataset.drawnMesh).toBe("cone"));
  });

  it("gives on the canvas the time of its picture, not of a newer frame still being read back", async () => {
    const reads: Array<(pixels: Uint8Array) => void> = [];
    const read = vi.spyOn(RenderTargetTexture.prototype, "readPixels").mockImplementation(() => new Promise((resolve) => { reads.push(resolve); }));
    disposers.push(() => read.mockRestore());
    vi.stubGlobal("ImageData", class {
      constructor(public data: Uint8ClampedArray, public width: number, public height: number) {}
    });
    disposers.push(() => vi.unstubAllGlobals());
    const host = await previewHost(), canvas = new FakeCanvas();
    let timeMs = 33.4;
    const presenter = createMaterialPreviewPresenter(host, canvas as unknown as HTMLCanvasElement, { maxFps: 1, now: () => 0, drawnTime: () => timeMs });
    disposers.push(() => presenter.dispose());
    await prime(presenter, host);
    presenter.present();
    timeMs = 500;
    expect(canvas.dataset.drawnMs).toBeUndefined();
    reads[0]!(new Uint8Array(320 * 180 * 4));
    await vi.waitFor(() => expect(canvas.dataset.drawnMs).toBe("33"));
    // The first blit may still be finishing, which holds the next draw back.
    await vi.waitFor(() => {
      presenter.present({ force: true });
      expect(reads).toHaveLength(2);
    });
    timeMs = 900;
    expect(canvas.dataset.drawnMs).toBe("33");
    reads[1]!(new Uint8Array(320 * 180 * 4));
    await vi.waitFor(() => expect(canvas.dataset.drawnMs).toBe("500"));
  });

  it("renders through an output RenderTargetTexture instead of the default framebuffer", async () => {
    const created = engine();
    const host = await previewHost(created);
    const canvas = new FakeCanvas();
    const registerView = vi.spyOn(created, "registerView");
    const resize = vi.spyOn(created, "resize");
    const presenter = createMaterialPreviewPresenter(
      host,
      canvas as unknown as HTMLCanvasElement,
    );
    disposers.push(() => presenter.dispose());

    presenter.present();

    expect(host.camera.outputRenderTarget).not.toBeNull();
    expect(registerView).not.toHaveBeenCalled();
    expect(resize).not.toHaveBeenCalled();
    expect(host.camera.inputs.attachedToElement).toBeFalsy();
  });

  it("draws a User Interface preview at the canvas's device pixels, up to 2048 on the longest side", async () => {
    const host = await previewHost();
    const canvas = Object.assign(new FakeCanvas(), { ownerDocument: { defaultView: { devicePixelRatio: 2 } } });
    const presenter = createMaterialPreviewPresenter(host, canvas as unknown as HTMLCanvasElement);
    disposers.push(() => presenter.dispose());
    const buffer = () => {
      presenter.present({ force: true });
      const size = host.camera.outputRenderTarget!.getSize();
      return [size.width, size.height];
    };
    // Any other domain keeps CSS pixels.
    expect(buffer()).toEqual([320, 180]);
    const library = new MaterialLibrary();
    disposers.push(() => library.dispose());
    host.applyMaterial(library.resolve(host.scene, "widget", createDefaultMaterialDocument("Widget", "ui"))!);
    expect(buffer()).toEqual([640, 360]);
    canvas.clientWidth = 1600;
    canvas.clientHeight = 900;
    expect(buffer()).toEqual([2048, 1152]);
  });

  it("reads the canvas's size once per layout change, since a read lays out the editor's own changes", async () => {
    let resized = () => {};
    const disconnect = vi.fn();
    vi.stubGlobal("ResizeObserver", class {
      constructor(notify: () => void) { resized = notify; }
      observe() {}
      disconnect() { disconnect(); }
    });
    disposers.push(() => vi.unstubAllGlobals());
    const host = await previewHost();
    const canvas = new FakeCanvas();
    let reads = 0, width = 320;
    Object.defineProperty(canvas, "clientWidth", { get: () => { reads++; return width; } });
    const presenter = createMaterialPreviewPresenter(host, canvas as unknown as HTMLCanvasElement);
    const present = () => { presenter.present({ force: true }); return host.camera.outputRenderTarget!.getSize().width; };
    expect([present(), present(), present()]).toEqual([320, 320, 320]);
    expect(reads).toBe(1);
    width = 200;
    resized();
    expect(present()).toBe(200);
    expect(reads).toBe(2);
    presenter.dispose();
    expect(disconnect).toHaveBeenCalledOnce();
  });

  it("clears the preview RTT on every scene render", async () => {
    const host = await previewHost();
    expect(host.scene.autoClear).toBe(true);
  });

  it("does not reset the 2D canvas size when the buffer is unchanged", async () => {
    const pixels = new Uint8Array(320 * 180 * 4);
    const readPixels = vi
      .spyOn(RenderTargetTexture.prototype, "readPixels")
      .mockResolvedValue(pixels);
    disposers.push(() => readPixels.mockRestore());
    const host = await previewHost();
    const canvas = new FakeCanvas();
    canvas.width = 1;
    canvas.height = 1;
    canvas.widthAssigns = 0;
    canvas.heightAssigns = 0;
    const presenter = createMaterialPreviewPresenter(
      host,
      canvas as unknown as HTMLCanvasElement,
      { maxFps: 1000 },
    );
    disposers.push(() => presenter.dispose());
    await prime(presenter, host);
    presenter.present();
    await vi.waitFor(() => expect(canvas.widthAssigns).toBeGreaterThan(0));
    const assigns = canvas.widthAssigns + canvas.heightAssigns;
    presenter.present();
    await Promise.resolve();
    await Promise.resolve();
    expect(canvas.widthAssigns + canvas.heightAssigns).toBe(assigns);
  });

  it("skips scene.render while a blit is in flight", async () => {
    const hang = vi
      .spyOn(RenderTargetTexture.prototype, "readPixels")
      .mockReturnValue(new Promise(() => {}));
    disposers.push(() => hang.mockRestore());
    const host = await previewHost();
    const canvas = new FakeCanvas();
    let now = 0;
    const presenter = createMaterialPreviewPresenter(
      host,
      canvas as unknown as HTMLCanvasElement,
      { maxFps: 1000, now: () => (now += 50) },
    );
    disposers.push(() => presenter.dispose());
    await prime(presenter, host);
    presenter.present();
    const render = vi.spyOn(host.scene, "render");
    presenter.present();
    expect(render).not.toHaveBeenCalled();
  });

  it("skips frames inside a 1 fps interval unless force is set", async () => {
    const readPixels = vi
      .spyOn(RenderTargetTexture.prototype, "readPixels")
      .mockResolvedValue(new Uint8Array(4));
    disposers.push(() => readPixels.mockRestore());
    let now = 0;
    const host = await previewHost();
    const canvas = new FakeCanvas();
    const presenter = createMaterialPreviewPresenter(
      host,
      canvas as unknown as HTMLCanvasElement,
      { maxFps: 1, now: () => now },
    );
    disposers.push(() => presenter.dispose());
    await prime(presenter, host);
    presenter.present();
    await Promise.resolve();
    await Promise.resolve();
    const render = vi.spyOn(host.scene, "render");
    now = 500;
    presenter.present();
    expect(render).not.toHaveBeenCalled();
    presenter.present({ force: true });
    expect(render).toHaveBeenCalledTimes(1);
    await Promise.resolve();
    await Promise.resolve();
    now = 1500;
    presenter.present();
    expect(render).toHaveBeenCalledTimes(2);
  });

  it("caps present to the editor viewport frame cap", async () => {
    const readPixels = vi
      .spyOn(RenderTargetTexture.prototype, "readPixels")
      .mockResolvedValue(new Uint8Array(4));
    disposers.push(() => readPixels.mockRestore());
    let now = 0;
    const host = await previewHost();
    const canvas = new FakeCanvas();
    const presenter = createMaterialPreviewPresenter(
      host,
      canvas as unknown as HTMLCanvasElement,
      { maxFps: 30, now: () => now },
    );
    disposers.push(() => presenter.dispose());
    await prime(presenter, host);
    presenter.present();
    await Promise.resolve();
    await Promise.resolve();
    const render = vi.spyOn(host.scene, "render");
    presenter.present();
    expect(render).not.toHaveBeenCalled();
    now = 34;
    presenter.present();
    expect(render).toHaveBeenCalledTimes(1);
  });

  describe("Half Rate When Idle", () => {
    /** A preview capped at 30 fps on a 59 Hz display: a presentation every 17 ms, and the frames each stretch draws. */
    async function idlePreview(idleHalfRate: () => boolean, content: { motion?: boolean } = {}, steps: readonly number[] = [17], primed = true) {
      const readPixels = vi.spyOn(RenderTargetTexture.prototype, "readPixels").mockResolvedValue(new Uint8Array(4));
      disposers.push(() => readPixels.mockRestore());
      let now = 0;
      const host = await previewHost();
      const canvas = new FakeCanvas();
      const presenter = createMaterialPreviewPresenter(host, canvas as unknown as HTMLCanvasElement, { maxFps: 30, now: () => now, idleHalfRate });
      disposers.push(() => presenter.dispose());
      if (primed) await prime(presenter, host);
      const render = vi.spyOn(host.scene, "render");
      const drawn = async (presentations: number) => {
        const before = render.mock.calls.length;
        for (let index = 0; index < presentations; index += 1) {
          now += steps[index % steps.length]!;
          presenter.present(content);
          // The readback ends on later microtasks, and the next frame waits for it.
          for (let turn = 0; turn < 8; turn += 1) await Promise.resolve();
        }
        return render.mock.calls.length - before;
      };
      return { host, canvas, presenter, drawn };
    }

    it("draws at half the cap after a second without activity, and at the cap again from the first one", async () => {
      const { host, canvas, presenter, drawn } = await idlePreview(() => true);
      const second = 59;
      expect(await drawn(second)).toBeGreaterThanOrEqual(28);
      expect(await drawn(40)).toBeLessThanOrEqual(11);

      canvas.emit("pointermove", pointer(1, 160, 90));
      expect(await drawn(40)).toBe(20);
      await drawn(second);
      expect(await drawn(40)).toBe(10);

      // An edit, or a camera moved from elsewhere (the zoom buttons).
      presenter.present({ force: true });
      expect(await drawn(40)).toBeGreaterThanOrEqual(19);
      await drawn(second);
      expect(await drawn(40)).toBe(10);

      // Particles that start over change the Scene with every run: that alone is no activity.
      markSceneReadinessDirty(host.scene);
      expect(await drawn(40)).toBeLessThanOrEqual(11);
    });

    it("draws playing content past the cap while it is watched over, and at the cap once idle", async () => {
      const { drawn, canvas } = await idlePreview(() => true, { motion: true });
      expect(await drawn(50)).toBe(50);
      await drawn(20);
      expect(await drawn(40)).toBe(20);
      canvas.emit("pointerdown", pointer(1, 160, 90));
      expect(await drawn(40)).toBe(40);
    });

    it("keeps the cap while the setting is off, and follows it at once", async () => {
      let on = false;
      const { drawn } = await idlePreview(() => on);
      await drawn(80);
      expect(await drawn(40)).toBe(20);
      on = true;
      expect(await drawn(40)).toBe(10);
    });

    it("opens at the cap however long its first frame took to prepare", async () => {
      const { host, drawn } = await idlePreview(() => true, {}, [17], false);
      const prepared = vi.spyOn(host.renderer, "render").mockReturnValue({ rendered: false, readyForPresentation: false } as ReturnType<typeof host.renderer.render>);
      expect(await drawn(150)).toBe(0);
      prepared.mockRestore();
      await host.renderer.prepare();
      expect(await drawn(40)).toBeGreaterThanOrEqual(19);
    });

    it("reaches its cap on a 60 Hz display whose frames jitter", async () => {
      const { drawn } = await idlePreview(() => false, {}, [16.4, 16.9]);
      expect(await drawn(40)).toBe(20);
    });

    it("stops listening for input once disposed", async () => {
      const { canvas, presenter } = await idlePreview(() => true);
      presenter.dispose();
      expect([...canvas.listeners.values()].reduce((total, set) => total + set.size, 0)).toBe(0);
    });
  });

  it("skips scene.render when frozen or the preview canvas has no size", async () => {
    const host = await previewHost();
    const canvas = new FakeCanvas();
    const presenter = createMaterialPreviewPresenter(
      host,
      canvas as unknown as HTMLCanvasElement,
    );
    disposers.push(() => presenter.dispose());
    const render = vi.spyOn(host.scene, "render");

    presenter.setFrozen(true);
    presenter.present();
    expect(render).not.toHaveBeenCalled();

    presenter.setFrozen(false);
    canvas.clientWidth = 0;
    canvas.clientHeight = 0;
    presenter.present();
    expect(render).not.toHaveBeenCalled();
  });

  describe("static content", () => {
    /** A presenter whose clock advances past any frame interval on every call. */
    async function staticPresenter(
      host: MaterialPreviewScene,
      canvas: FakeCanvas,
      extra: { suspended?: () => boolean; animating?: () => boolean; settleWhen?: () => boolean } = {},
    ) {
      let now = 0;
      const presenter = createMaterialPreviewPresenter(
        host,
        canvas as unknown as HTMLCanvasElement,
        { maxFps: 30, now: () => (now += 100), staticContent: true, ...extra },
      );
      disposers.push(() => presenter.dispose());
      await prime(presenter, host);
      return presenter;
    }

    /** The NullEngine readback resolves on a later task; wait for it so the frame counts as presented. */
    const readbackDone = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

    it("stops drawing once a ready frame is on the canvas and draws again for a forced present or a resize", async () => {
      const host = await previewHost();
      const canvas = new FakeCanvas();
      const render = vi.spyOn(host.scene, "render");
      const presenter = await staticPresenter(host, canvas);

      presenter.present();
      expect(render).toHaveBeenCalledTimes(1);
      await readbackDone();
      presenter.present();
      presenter.present();
      expect(render).toHaveBeenCalledTimes(1);

      presenter.present({ force: true });
      expect(render).toHaveBeenCalledTimes(2);
      await readbackDone();
      presenter.present();
      expect(render).toHaveBeenCalledTimes(2);

      canvas.clientWidth = 200;
      canvas.clientHeight = 120;
      presenter.present();
      // The resized output prepares its graph before the next frame can draw.
      await host.renderer.prepare();
      presenter.present();
      expect(render).toHaveBeenCalledTimes(3);
      await readbackDone();
      presenter.present();
      expect(render).toHaveBeenCalledTimes(3);
    });

    it("keeps drawing a preview that is not static", async () => {
      const host = await previewHost();
      let now = 0;
      const presenter = createMaterialPreviewPresenter(
        host,
        new FakeCanvas() as unknown as HTMLCanvasElement,
        { maxFps: 30, now: () => (now += 100) },
      );
      disposers.push(() => presenter.dispose());
      await prime(presenter, host);
      const render = vi.spyOn(host.scene, "render");
      presenter.present();
      await readbackDone();
      presenter.present();
      expect(render).toHaveBeenCalledTimes(2);
    });

    it("draws again when the Scene gains content after the frame settled", async () => {
      const host = await previewHost();
      const render = vi.spyOn(host.scene, "render");
      const presenter = await staticPresenter(host, new FakeCanvas());
      presenter.present();
      await readbackDone();
      presenter.present();
      expect(render).toHaveBeenCalledTimes(1);

      // A model or texture that finishes loading arrives as new Scene content.
      MeshBuilder.CreateBox("late-arrival", { size: 1 }, host.scene);
      presenter.present();
      expect(render).toHaveBeenCalledTimes(2);
    });

    it("draws again for a change made while a frame's pixels were still being read", async () => {
      const host = await previewHost();
      const render = vi.spyOn(host.scene, "render");
      let loading = true;
      const presenter = await staticPresenter(host, new FakeCanvas(), { settleWhen: () => !loading });
      // Neither change is in the frame being read, so that frame settles nothing.
      presenter.present();
      loading = false;
      await readbackDone();
      presenter.present();
      expect(render).toHaveBeenCalledTimes(2);
      setGlobalParameterCatalog({ "11111111-1111-4111-8111-111111111111": [{ id: "tint", name: "Tint", type: "float", defaultValue: [0.5] }] });
      disposers.push(() => setGlobalParameterCatalog({}));
      await readbackDone();
      presenter.present();
      expect(render).toHaveBeenCalledTimes(3);
      presenter.setStaticContent(true);
      await readbackDone();
      presenter.present();
      expect(render).toHaveBeenCalledTimes(4);

      await readbackDone();
      presenter.present();
      expect(render).toHaveBeenCalledTimes(4);
    });

    it("keeps drawing while an animation is running and idles once it ends", async () => {
      const host = await previewHost();
      const spin = new Animation("spin", "rotation.y", 30, Animation.ANIMATIONTYPE_FLOAT, Animation.ANIMATIONLOOPMODE_CYCLE);
      spin.setKeys([{ frame: 0, value: 0 }, { frame: 30, value: Math.PI }]);
      const clip = host.scene.beginDirectAnimation(host.mesh, [spin], 0, 30, true);
      const render = vi.spyOn(host.scene, "render");
      const presenter = await staticPresenter(host, new FakeCanvas());
      for (let frame = 0; frame < 3; frame += 1) {
        presenter.present();
        await readbackDone();
      }
      expect(render).toHaveBeenCalledTimes(3);

      clip.stop();
      presenter.present();
      presenter.present();
      expect(render).toHaveBeenCalledTimes(3);
    });

    it("idles after an animation reaches its natural end, which removes it from the Scene", async () => {
      const host = await previewHost();
      // Each render advances the clip 1.6 s: the 1 s clip ends within two frames.
      host.scene.useConstantAnimationDeltaTime = true;
      const play = new Animation("play", "rotation.y", 30, Animation.ANIMATIONTYPE_FLOAT, Animation.ANIMATIONLOOPMODE_CONSTANT);
      play.setKeys([{ frame: 0, value: 0 }, { frame: 30, value: Math.PI }]);
      host.scene.beginDirectAnimation(host.mesh, [play], 0, 30, false, 100);
      const render = vi.spyOn(host.scene, "render");
      const presenter = await staticPresenter(host, new FakeCanvas());
      for (let frame = 0; frame < 10 && host.scene.animatables.length > 0; frame += 1) {
        presenter.present();
        await readbackDone();
      }
      expect(host.scene.animatables).toHaveLength(0);

      const rendered = render.mock.calls.length;
      expect(rendered).toBeGreaterThan(0);
      expect(rendered).toBeLessThan(10);
      presenter.present();
      presenter.present();
      expect(render).toHaveBeenCalledTimes(rendered);
    });

    it("wakes for content the Scene does not register as animating, and idles when it stops", async () => {
      const host = await previewHost();
      const render = vi.spyOn(host.scene, "render");
      let animating = false;
      const presenter = await staticPresenter(host, new FakeCanvas(), { animating: () => animating });
      presenter.present();
      await readbackDone();
      presenter.present();
      expect(render).toHaveBeenCalledTimes(1);

      // Particles advance only inside a render and never appear in `scene.animatables`.
      animating = true;
      for (let frame = 0; frame < 3; frame += 1) {
        presenter.present();
        await readbackDone();
      }
      expect(render).toHaveBeenCalledTimes(4);

      animating = false;
      presenter.present();
      presenter.present();
      expect(render).toHaveBeenCalledTimes(4);
    });

    it("draws nothing while suspended and honours the forced redraw once it clears", async () => {
      const host = await previewHost();
      const render = vi.spyOn(host.scene, "render");
      let suspended = true;
      const presenter = createMaterialPreviewPresenter(
        host,
        new FakeCanvas() as unknown as HTMLCanvasElement,
        { maxFps: 1, now: () => 0, suspended: () => suspended },
      );
      disposers.push(() => presenter.dispose());

      presenter.present({ force: true });
      presenter.present();
      expect(render).not.toHaveBeenCalled();
      suspended = false;
      // The first unsuspended present binds the preview RTT, then its graph prepares.
      presenter.present();
      await host.renderer.prepare();
      presenter.present();
      expect(render).toHaveBeenCalledTimes(1);
    });
  });

  it("flips WebGL readPixels so the 2D canvas is not upside down", async () => {
    const width = 320;
    const height = 180;
    const row = width * 4;
    const gpu = new Uint8Array(width * height * 4);
    for (let x = 0; x < width; x++) {
      const bottom = x * 4;
      gpu[bottom] = 255;
      gpu[bottom + 3] = 255;
      const top = (height - 1) * row + x * 4;
      gpu[top + 2] = 255;
      gpu[top + 3] = 255;
    }
    const readPixels = vi
      .spyOn(RenderTargetTexture.prototype, "readPixels")
      .mockResolvedValue(gpu);
    disposers.push(() => readPixels.mockRestore());
    const ImageDataStub = class {
      data: Uint8ClampedArray;
      width: number;
      height: number;
      constructor(data: Uint8ClampedArray, width: number, height: number) {
        this.data = data;
        this.width = width;
        this.height = height;
      }
    };
    const previousImageData = (globalThis as { ImageData?: unknown }).ImageData;
    (globalThis as { ImageData: unknown }).ImageData = ImageDataStub;
    disposers.push(() => {
      if (previousImageData) {
        (globalThis as { ImageData: unknown }).ImageData = previousImageData;
      } else {
        delete (globalThis as { ImageData?: unknown }).ImageData;
      }
    });
    const host = await previewHost();
    const canvas = new FakeCanvas();
    const presenter = createMaterialPreviewPresenter(
      host,
      canvas as unknown as HTMLCanvasElement,
      { maxFps: 1000 },
    );
    disposers.push(() => presenter.dispose());
    await prime(presenter, host);
    presenter.present({ force: true });
    await vi.waitFor(() =>
      expect(canvas.capturedImages.length).toBeGreaterThan(0),
    );
    const image = canvas.capturedImages[0]!;
    expect([...image.data.subarray(0, 4)]).toEqual([0, 0, 255, 255]);
    expect([
      ...image.data.subarray((height - 1) * row, (height - 1) * row + 4),
    ]).toEqual([255, 0, 0, 255]);
  });

  it("clears the camera output target on dispose", async () => {
    const host = await previewHost();
    const canvas = new FakeCanvas();
    const presenter = createMaterialPreviewPresenter(
      host,
      canvas as unknown as HTMLCanvasElement,
    );
    presenter.present();
    expect(host.camera.outputRenderTarget).not.toBeNull();
    presenter.dispose();
    expect(host.camera.outputRenderTarget).toBeNull();
  });

  it("reports a readback rejection through onError and clears it after a good frame", async () => {
    const width = 320;
    const height = 180;
    const readPixels = vi
      .spyOn(RenderTargetTexture.prototype, "readPixels")
      .mockRejectedValueOnce(new Error("readback lost"))
      .mockResolvedValue(new Uint8Array(width * height * 4));
    disposers.push(() => readPixels.mockRestore());
    const ImageDataStub = class {
      constructor(
        public data: Uint8ClampedArray,
        public width: number,
        public height: number,
      ) {}
    };
    const previousImageData = (globalThis as { ImageData?: unknown }).ImageData;
    (globalThis as { ImageData: unknown }).ImageData = ImageDataStub;
    disposers.push(() => {
      if (previousImageData) {
        (globalThis as { ImageData: unknown }).ImageData = previousImageData;
      } else {
        delete (globalThis as { ImageData?: unknown }).ImageData;
      }
    });
    const host = await previewHost();
    const canvas = new FakeCanvas();
    const onError = vi.fn();
    const presenter = createMaterialPreviewPresenter(
      host,
      canvas as unknown as HTMLCanvasElement,
      { maxFps: 1000, onError },
    );
    disposers.push(() => presenter.dispose());
    await prime(presenter, host);

    presenter.present({ force: true });
    await vi.waitFor(() =>
      expect(onError).toHaveBeenLastCalledWith("readback lost"),
    );
    expect(canvas.capturedImages).toHaveLength(0);

    presenter.present({ force: true });
    await vi.waitFor(() =>
      expect(canvas.capturedImages.length).toBeGreaterThan(0),
    );
    expect(onError).toHaveBeenLastCalledWith(null);
  });

  it("keeps a late-resolving readback from writing after dispose", async () => {
    let finishRead!: (pixels: Uint8Array) => void;
    const readPixels = vi
      .spyOn(RenderTargetTexture.prototype, "readPixels")
      .mockReturnValueOnce(
        new Promise((resolve) => {
          finishRead = resolve;
        }),
      );
    disposers.push(() => readPixels.mockRestore());
    const host = await previewHost();
    const canvas = new FakeCanvas();
    const presenter = createMaterialPreviewPresenter(
      host,
      canvas as unknown as HTMLCanvasElement,
      { maxFps: 1000 },
    );
    await prime(presenter, host);

    presenter.present({ force: true });
    presenter.dispose();
    finishRead(new Uint8Array(320 * 180 * 4));
    await Promise.resolve();
    await Promise.resolve();
    expect(canvas.capturedImages).toHaveLength(0);
  });

  it("keeps an older readback from overwriting the next RTT generation", async () => {
    let finishRead!: (pixels: Uint8Array) => void;
    const readPixels = vi
      .spyOn(RenderTargetTexture.prototype, "readPixels")
      .mockReturnValueOnce(
        new Promise((resolve) => {
          finishRead = resolve;
        }),
      )
      .mockResolvedValue(new Uint8Array(200 * 120 * 4));
    disposers.push(() => readPixels.mockRestore());
    const ImageDataStub = class {
      constructor(
        public data: Uint8ClampedArray,
        public width: number,
        public height: number,
      ) {}
    };
    const previousImageData = (globalThis as { ImageData?: unknown }).ImageData;
    (globalThis as { ImageData: unknown }).ImageData = ImageDataStub;
    disposers.push(() => {
      if (previousImageData) {
        (globalThis as { ImageData: unknown }).ImageData = previousImageData;
      } else {
        delete (globalThis as { ImageData?: unknown }).ImageData;
      }
    });
    const host = await previewHost();
    const canvas = new FakeCanvas();
    const presenter = createMaterialPreviewPresenter(
      host,
      canvas as unknown as HTMLCanvasElement,
      { maxFps: 1000 },
    );
    disposers.push(() => presenter.dispose());
    await prime(presenter, host);

    // The first present starts an RTT readback. A resize during that flight
    // latches a forced redraw; the stale frame may land first but the next
    // generation's pixels must be the last write.
    presenter.present({ force: true });
    canvas.clientWidth = 200;
    canvas.clientHeight = 120;
    presenter.present({ force: true });
    finishRead(new Uint8Array(320 * 180 * 4));
    await Promise.resolve();
    await Promise.resolve();
    // The app's rAF loop drives the next present once the flight clears; the
    // resized output prepares its graph before that frame draws.
    presenter.present();
    await host.renderer.prepare();
    presenter.present();
    await vi.waitFor(() =>
      expect(
        canvas.capturedImages.map(
          (image) => `${image.width}x${image.height}`,
        ),
      ).toEqual(["320x180", "200x120"]),
    );
  });

  it("treats a null readback under NullEngine as expected and stays silent", async () => {
    // Unmocked NullEngine readPixels resolves null — there is no GPU buffer.
    const host = await previewHost();
    const canvas = new FakeCanvas();
    const onError = vi.fn();
    const presenter = createMaterialPreviewPresenter(
      host,
      canvas as unknown as HTMLCanvasElement,
      { maxFps: 1000, onError },
    );
    disposers.push(() => presenter.dispose());
    await prime(presenter, host);
    presenter.present({ force: true });
    await Promise.resolve();
    await Promise.resolve();
    expect(onError).not.toHaveBeenCalled();
  });
});

describe("material preview zoom buttons", () => {
  /** Preview gestures with a manual frame queue and a scheduler counting its lease. */
  function zoomPreview(options: { zoomInstant?: () => boolean } = {}) {
    const frames = new Map<number, FrameRequestCallback>();
    let nextId = 1;
    // Unstubbed last, after the handle and host are disposed.
    disposers.push(() => vi.unstubAllGlobals());
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
      frames.set(nextId, callback);
      return nextId++;
    });
    vi.stubGlobal("cancelAnimationFrame", (id: number) => frames.delete(id));
    const lease = { acquired: 0, released: 0 };
    const host = createMaterialPreviewScene(engine() as never);
    disposers.push(() => host.dispose());
    const onChange = vi.fn();
    const handle = attachMaterialPreviewGestures(new FakeCanvas() as unknown as HTMLCanvasElement, host.camera, {
      onChange,
      zoomInstant: options.zoomInstant,
      scheduler: {
        acquireContinuous: () => {
          lease.acquired += 1;
          return () => {
            lease.released += 1;
          };
        },
      },
    });
    disposers.push(() => handle.dispose());
    let nowMs = performance.now();
    const pump = (dtMs: number) => {
      const [id, callback] = frames.entries().next().value ?? [];
      if (!callback) throw new Error("no scheduled zoom frame");
      frames.delete(id!);
      nowMs += dtMs;
      callback(nowMs);
    };
    return { host, handle, onChange, lease, frames, pump };
  }

  it("zooms the preview camera in by one 1.2 step on a Reduce Motion tap and redraws", () => {
    const { host, handle, onChange, lease, frames } = zoomPreview({ zoomInstant: () => true });
    host.camera.radius = 600;
    handle.zoomDrive.step(1);
    expect(host.camera.radius).toBeCloseTo(500, 10);
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(frames.size).toBe(0);
    expect(lease).toEqual({ acquired: 1, released: 1 });
  });

  it("ends a held zoom-in at the camera's closest radius", () => {
    const { host, handle, onChange, lease, frames, pump } = zoomPreview();
    const lower = host.camera.lowerRadiusLimit!;
    host.camera.radius = lower * 1.05;
    handle.zoomDrive.start(1);
    for (let i = 0; i < 30 && frames.size > 0; i += 1) pump(1000 / 60);
    expect(host.camera.radius).toBe(lower);
    expect(frames.size).toBe(0);
    expect(lease).toEqual({ acquired: 1, released: 1 });
    const calls = onChange.mock.calls.length;
    handle.zoomDrive.stop();
    expect(onChange).toHaveBeenCalledTimes(calls);
  });

  it("leaves the drive inert after dispose", () => {
    const { host, handle, onChange, lease, frames, pump } = zoomPreview();
    host.camera.radius = 6;
    handle.zoomDrive.start(-1);
    pump(1000 / 60);
    handle.dispose();
    expect(frames.size).toBe(0);
    expect(lease).toEqual({ acquired: 1, released: 1 });
    const radius = host.camera.radius;
    handle.zoomDrive.step(1);
    expect(host.camera.radius).toBe(radius);
    expect(frames.size).toBe(0);
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(lease.acquired).toBe(1);
  });
});
