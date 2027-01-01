import { Constants } from "@babylonjs/core/Engines/constants";
import type { AbstractEngine } from "@babylonjs/core/Engines/abstractEngine";
import type { RenderTargetWrapper } from "@babylonjs/core/Engines/renderTargetWrapper";
import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import type { Effect } from "@babylonjs/core/Materials/effect";
import type { Material } from "@babylonjs/core/Materials/material";
import { EffectRenderer, EffectWrapper } from "@babylonjs/core/Materials/effectRenderer";
import { ShaderLanguage } from "@babylonjs/core/Materials/shaderLanguage";
import { ShaderMaterial } from "@babylonjs/core/Materials/shaderMaterial";
import { CubeTexture } from "@babylonjs/core/Materials/Textures/cubeTexture";
import { RawTexture } from "@babylonjs/core/Materials/Textures/rawTexture";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { ToHalfFloat } from "@babylonjs/core/Misc/textureTools";
import type { Scene } from "@babylonjs/core/scene";
import {
  beginSkyTable,
  computeSkyTable,
  DEFAULT_SCENE_SUN_COLOR,
  DEFAULT_SCENE_SUN_INTENSITY,
  DEFAULT_SCENE_SUN_POSITION,
  sampleSkyTable,
  SKY_TABLE_HEIGHT,
  SKY_TABLE_WIDTH,
  skySunColor,
  type SkyAtmosphereSettings,
  type SkyTable,
} from "@haptic/core";
import { retainEngineEffect } from "./effect-bridge";
import { withDrawingState } from "./engine-drawing-state";
import { isDirectionalLightExcluded, isIlluminatingLight } from "./light-policy";
import { beginManagedRenderAllocation, releaseManagedRenderLeaseAfterDisposal } from "./managed-render-resources";
import { drawSkyAfterOpaque } from "./sky-draw-order";
import { SKY_CAPTURE_SHADER, SKY_HAZE_UNIFORMS, SKY_SAMPLERS, SKY_SHADER, SKY_UNIFORMS, skyNeutral } from "./sky-shader";
import { setSunTint, type SkyOwner } from "./sun-tint";
import { environmentPlaceholder } from "./haptic-lighting-block";
import { variantSwapsTolerated } from "./variant-swaps";
import { sceneFogGlowShare } from "./scene-fog-block";
import { refreshSkyFog, setSkyFog, skyHaze, skyHazeAmount, type SkyFogColors } from "./sky-fog";
import type { ResourceLease } from "./resource-cache";

/** Face size of the cube that lights the Scene: a sky without its disc is smooth, and rough lighting needs no more. */
const CUBE_SIZE = 128;
/** The sun's disc on the sky, as a chord (radians): about twice the real one's half degree, so it reads on a screen. */
const DISC_RADIUS = 0.0085;
/** The disc's radiance per unit of sun light: far under the sun's, enough to bloom and to glint in smooth water and metal. */
const DISC_RADIANCE = 22;
/** How far the sun may turn before the sky's table (its height, in sine) and the light it gives are worked out again. */
const TABLE_STEP = 0.0015;
const CUBE_STEP = 0.006;
/** Table rows worked out per frame while the sun moves: about an eighth of the table, a millisecond or so. */
const TABLE_ROWS_PER_FRAME = 12;
/**
 * A sun this much higher or lower than at the last look (in sine), or not looked at for this long, did not get there
 * by moving on screen: its whole table is worked out at once.
 */
const SUN_CUT = 0.05;
const SUN_CUT_MS = 250;
/** A sun that keeps moving renews the light it gives at most this often. */
const CUBE_INTERVAL_MS = 200;

/** How high above the horizon the haze that colours distance fog is read, in radians. */
const HAZE_ELEVATION = 0.03;
/** A white cloud's radiance per unit of sun light, and the share of the sky's own light it adds. */
const CLOUD_SUNLIT = 0.2;
const CLOUD_SKYLIT = 0.3;

/** Cube face axes for writing a face so that sampling a direction reads what was drawn for it (`environment-base-radiance.ts`). */
const FACE_AXES = [
  [[0, 0, -1], [0, -1, 0], [1, 0, 0]],
  [[0, 0, 1], [0, -1, 0], [-1, 0, 0]],
  [[1, 0, 0], [0, 0, 1], [0, 1, 0]],
  [[1, 0, 0], [0, 0, -1], [0, -1, 0]],
  [[1, 0, 0], [0, -1, 0], [0, 0, 1]],
  [[-1, 0, 0], [0, -1, 0], [0, 0, -1]],
] as const;

const defaultSun = Vector3.FromArray(DEFAULT_SCENE_SUN_POSITION).normalize();

/** The Scene's sun as the sky reads it: the one Directional Light that lights it, or the default sun where there is none. */
interface SkySun {
  toSun: Vector3;
  r: number;
  g: number;
  b: number;
}

function readSun(scene: Scene, out: SkySun): SkySun {
  for (const light of scene.lights) {
    if (!(light instanceof DirectionalLight) || !isIlluminatingLight(light) || isDirectionalLightExcluded(light)) continue;
    const direction = light.computeTransformedInformation() ? light.transformedDirection : light.direction;
    out.toSun.copyFrom(direction).normalize().scaleInPlace(-1);
    const intensity = light.getScaledIntensity();
    out.r = light.diffuse.r * intensity;
    out.g = light.diffuse.g * intensity;
    out.b = light.diffuse.b * intensity;
    return out;
  }
  out.toSun.copyFrom(defaultSun);
  out.r = DEFAULT_SCENE_SUN_COLOR[0] * DEFAULT_SCENE_SUN_INTENSITY;
  out.g = DEFAULT_SCENE_SUN_COLOR[1] * DEFAULT_SCENE_SUN_INTENSITY;
  out.b = DEFAULT_SCENE_SUN_COLOR[2] * DEFAULT_SCENE_SUN_INTENSITY;
  return out;
}

/** One lighting cube: the sky drawn into a small HDR cube with the mips image-based lighting filters from. */
interface SkyCube {
  cube: CubeTexture;
  release(): void;
}

function createSkyCube(engine: AbstractEngine): (SkyCube & { target: RenderTargetWrapper }) | null {
  const caps = engine.getCaps();
  const type = caps.textureHalfFloatRender ? Constants.TEXTURETYPE_HALF_FLOAT : caps.textureFloatRender ? Constants.TEXTURETYPE_FLOAT : null;
  if (type === null) return null;
  const bytes = Math.ceil(CUBE_SIZE * CUBE_SIZE * 6 * (type === Constants.TEXTURETYPE_FLOAT ? 16 : 8) * 4 / 3);
  const lease = beginManagedRenderAllocation(engine, bytes);
  if (!lease) return null;
  let target: RenderTargetWrapper | undefined;
  let cube: CubeTexture | undefined;
  try {
    target = engine.createRenderTargetCubeTexture(CUBE_SIZE, {
      format: Constants.TEXTUREFORMAT_RGBA,
      type,
      generateMipMaps: true,
      generateDepthBuffer: false,
      generateStencilBuffer: false,
      samplingMode: Constants.TEXTURE_TRILINEAR_SAMPLINGMODE,
      label: "Atmosphere sky",
    });
    const texture = target.texture;
    // A headless engine makes a target without a texture: it lights nothing.
    if (!texture) {
      target.dispose();
      void releaseManagedRenderLeaseAfterDisposal(engine, lease);
      return null;
    }
    engine.updateTextureWrappingMode(texture, Constants.TEXTURE_CLAMP_ADDRESSMODE, Constants.TEXTURE_CLAMP_ADDRESSMODE, Constants.TEXTURE_CLAMP_ADDRESSMODE);
    cube = new CubeTexture("", engine);
    texture.incrementReferences();
    cube._texture = texture;
    cube.gammaSpace = false;
    cube.name = "Atmosphere sky";
    lease.commit([{ handle: texture, bytes, category: "environment" }]);
  } catch (error) {
    cube?.dispose();
    target?.dispose();
    void releaseManagedRenderLeaseAfterDisposal(engine, lease);
    throw error;
  }
  const owned = { cube, target };
  let released = false;
  return {
    cube, target,
    release: () => {
      if (released) return;
      released = true;
      owned.cube.dispose();
      owned.target.dispose();
      void releaseManagedRenderLeaseAfterDisposal(engine, lease);
    },
  };
}

/**
 * A Skybox's Atmosphere in one Scene: the material its mesh draws with, and the cube that lights the Scene. It follows
 * the sun light: each draw reads where the sun is, and only a sun that moved works the sky out again.
 */
export class AtmosphereSky implements SkyOwner {
  readonly material: ShaderMaterial;
  private readonly scene: Scene;
  private readonly mesh: AbstractMesh;
  private readonly settings: SkyAtmosphereSettings;
  /** The engine's sky pictures, whose clouds show; null for a clear sky or pictures that failed to load. */
  private pictures: ResourceLease<CubeTexture> | null;
  private readonly tableTexture: RawTexture;
  private readonly tableData = new Uint16Array(SKY_TABLE_WIDTH * SKY_TABLE_HEIGHT * 2 * 4);
  /** The sky shown, by the dome and in the light alike, and the height it is for: replaced only by a complete one. */
  private table: SkyTable;
  private tableSine: number;
  /** The next table, worked out over a moving sun's frames. */
  private build: { sine: number; advance: ReturnType<typeof beginSkyTable> } | null = null;
  private builtFrame = -1;
  private seenSine: number;
  private seenAt: number;
  /** What the air leaves of the sunlight, and the sun height it is for: ahead of the table while that is worked out. */
  private sunColor: SkyTable["sun"];
  private sunColorSine: number;
  private readonly sun: SkySun = { toSun: defaultSun.clone(), r: 0, g: 0, b: 0 };
  private readonly cubeSun: SkySun = { toSun: new Vector3(), r: NaN, g: NaN, b: NaN };
  private cube: SkyCube | null = null;
  private cubeAt = -Infinity;
  /** The sun height of the table the cube was drawn with. */
  private cubeSine = NaN;
  private capture: EffectWrapper | null = null;
  private captureFailed = false;
  private disposed = false;
  private readonly fog: SkyFogColors = { color: new Color3(NaN, NaN, NaN), glow: new Color3(), toSun: new Vector3() };
  /** Whether the fog was last coloured for a view with a tone curve after it, and the sun it was coloured for. */
  private fogLinear = false;
  private readonly fogSun: SkySun = { toSun: new Vector3(), r: NaN, g: NaN, b: NaN };
  private readonly restored: ReturnType<AbstractEngine["onContextRestoredObservable"]["add"]>;
  private readonly beforeRender: ReturnType<Scene["onBeforeRenderObservable"]["add"]>;

  constructor(scene: Scene, name: string, settings: SkyAtmosphereSettings, pictures: ResourceLease<CubeTexture> | null, mesh: AbstractMesh) {
    this.scene = scene;
    this.mesh = mesh;
    this.settings = settings;
    this.pictures = pictures;
    readSun(scene, this.sun);
    this.tableSine = this.seenSine = this.sunColorSine = this.sun.toSun.y;
    this.seenAt = performance.now();
    this.table = computeSkyTable(settings, this.tableSine);
    this.sunColor = this.table.sun;
    this.writeTable();
    this.tableTexture = new RawTexture(this.tableData, SKY_TABLE_WIDTH, SKY_TABLE_HEIGHT * 2, Constants.TEXTUREFORMAT_RGBA, scene, false, false,
      Constants.TEXTURE_BILINEAR_SAMPLINGMODE, Constants.TEXTURETYPE_HALF_FLOAT);
    this.tableTexture.name = "Atmosphere sky table";
    // Numbers to interpolate, not a picture seen at a slope.
    this.tableTexture.anisotropicFilteringLevel = 1;
    this.tableTexture.wrapU = this.tableTexture.wrapV = Constants.TEXTURE_CLAMP_ADDRESSMODE;
    const material = new ShaderMaterial(`${name}:atmosphere`, scene, { vertex: SKY_SHADER, fragment: SKY_SHADER }, {
      shaderLanguage: ShaderLanguage.GLSL,
      attributes: ["position"],
      uniforms: ["view", "projection", ...SKY_UNIFORMS, ...SKY_HAZE_UNIFORMS],
      samplers: [...SKY_SAMPLERS],
    });
    material.backFaceCulling = false;
    // Drawn behind everything, at the far plane: its depth is no surface's.
    material.disableDepthWrite = true;
    material.onBindObservable.add(() => {
      const effect = material.getEffect();
      if (!effect) return;
      this.bind(effect, scene.imageProcessingConfiguration.applyByPostProcess);
      this.bindHaze(effect);
    });
    this.material = material;
    setSunTint(scene, this, this.sunColor);
    this.colorFog();
    pictures?.ready?.catch((error: unknown) => {
      if (this.disposed) return;
      this.releasePictures();
      console.warn(`[render] The clouds of ${name} failed to load: ${String(error)}`);
    });
    this.restored = scene.getEngine().onContextRestoredObservable.add(() => {
      // The restored context rebuilds the uploaded tables, never what was drawn.
      this.releaseCube();
    });
    // Before the frame's lights are written: a sky that comes to be drawn has not followed the sun while it was hidden.
    let wasDrawn = this.drawn;
    this.beforeRender = scene.onBeforeRenderObservable.add(() => {
      const { drawn } = this;
      if (drawn === wasDrawn) return;
      wasDrawn = drawn;
      if (drawn) this.follow();
      refreshSkyFog(scene);
    }, undefined, true);
  }

  /** Whether its actor, its component and what they hang from show it. */
  get drawn(): boolean {
    return this.mesh.isVisible && this.mesh.isEnabled();
  }

  /** The clouds' pictures once they can be drawn. */
  private readyPictures(): CubeTexture | null {
    return this.pictures?.resource.isReady() ? this.pictures.resource : null;
  }

  /** What the sky shows besides the Scene's sun light: it changes only as this does. */
  get look(): boolean {
    return this.readyPictures() !== null;
  }

  /** The sun height the sky shows: a moving sun's follows it by a few frames. */
  get shownSine(): number {
    return this.tableSine;
  }

  private bind(effect: Effect, linear: boolean): void {
    this.follow();
    const { toSun, r, g, b } = this.sun, tint = this.sunColor, sky = this.table.skyIrradiance;
    const pictures = this.readyPictures();
    effect.setTexture("skyTable", this.tableTexture);
    effect.setTexture("skyPictures", pictures ?? environmentPlaceholder(this.scene));
    effect.setFloat4("skyLight", r, g, b, linear ? 1 : 0);
    effect.setFloat4("skySun", toSun.x, toSun.y, toSun.z, DISC_RADIUS);
    effect.setFloat3("skyDisc", r * tint[0] * DISC_RADIANCE, g * tint[1] * DISC_RADIANCE, b * tint[2] * DISC_RADIANCE);
    effect.setFloat4("skyClouds", r * (tint[0] * CLOUD_SUNLIT + sky[0] * CLOUD_SKYLIT), g * (tint[1] * CLOUD_SUNLIT + sky[1] * CLOUD_SKYLIT),
      b * (tint[2] * CLOUD_SUNLIT + sky[2] * CLOUD_SKYLIT), pictures ? this.settings.clouds : 0);
  }

  /** The fog the drawn sky fades into, after `bind` coloured it for this sun; the cube that lights the Scene takes none. */
  private bindHaze(effect: Effect): void {
    const haze = skyHaze(this.scene);
    if (!haze) {
      effect.setFloat4("skyFog", 0, 0, 0, 0);
      effect.setFloat3("skyFogGlow", 0, 0, 0);
      return;
    }
    effect.setFloat4("skyFog", haze.color.r, haze.color.g, haze.color.b, skyHazeAmount(this.scene));
    effect.setFloat3("skyFogGlow", haze.glow.r, haze.glow.g, haze.glow.b);
  }

  private writeTable(): void {
    const { data } = this.table, texels = SKY_TABLE_WIDTH * SKY_TABLE_HEIGHT * 2;
    for (let index = 0; index < texels; index++) {
      for (let c = 0; c < 3; c++) this.tableData[index * 4 + c] = ToHalfFloat(data[index * 3 + c]!);
      this.tableData[index * 4 + 3] = 0x3c00;
    }
  }

  /**
   * The table for a sun at `sine` once it is complete, or null: the one shown stands. A world view's steady frames
   * under a moving sun work it out in parts. Whatever draws once (a load, a preview, a strict readiness probe) and a sun
   * that jumped get it whole.
   */
  private nextTable(sine: number): { sine: number; table: SkyTable } | null {
    const now = performance.now(), moving = Math.abs(sine - this.seenSine) < SUN_CUT && now - this.seenAt < SUN_CUT_MS;
    this.seenSine = sine;
    this.seenAt = now;
    const stale = Math.abs(sine - this.tableSine) >= TABLE_STEP;
    if (!moving || !variantSwapsTolerated()) {
      this.build = null;
      return stale ? { sine, table: computeSkyTable(this.settings, sine) } : null;
    }
    // A table begun is finished for the height it was begun at, or a sun faster than one would never show any.
    if (!this.build && !stale) return null;
    const frame = this.scene.getEngine().frameId;
    if (frame === this.builtFrame) return null;
    this.builtFrame = frame;
    const build = this.build ??= { sine, advance: beginSkyTable(this.settings, sine) };
    const table = build.advance(TABLE_ROWS_PER_FRAME);
    if (!table) return null;
    this.build = null;
    return { sine: build.sine, table };
  }

  /** Reads the sun and works out its sky again once it stands enough higher or lower. */
  follow(): void {
    const { sun, fogSun } = this;
    readSun(this.scene, sun);
    const sine = sun.toSun.y, risen = this.nextTable(sine);
    if (risen) {
      this.tableSine = risen.sine;
      this.table = risen.table;
      this.writeTable();
      this.tableTexture.update(this.tableData);
    }
    if (Math.abs(sine - this.sunColorSine) >= TABLE_STEP) {
      this.sunColorSine = sine;
      this.sunColor = skySunColor(this.settings, sine);
      setSunTint(this.scene, this, this.sunColor);
    }
    const linear = this.scene.imageProcessingConfiguration.applyByPostProcess;
    if (risen || linear !== this.fogLinear || sun.r !== fogSun.r || sun.g !== fogSun.g || sun.b !== fogSun.b || !sun.toSun.equals(fogSun.toSun)) this.colorFog();
  }

  /** Distance fog's colour: the horizon's haze beside and behind the sun, and what is added towards it. */
  private colorFog(): void {
    const { sun, fog, fogSun, table } = this;
    const at = (azimuth: number) => sampleSkyTable(table, this.tableSine, HAZE_ELEVATION, azimuth);
    const beside = at(Math.PI / 2), behind = at(Math.PI), before = at(0);
    // How much of the glow shows at the horizon under the sun, less the higher it stands.
    const share = Math.max(0.3, sceneFogGlowShare(Math.sqrt(Math.max(0, 1 - this.tableSine * this.tableSine))));
    const light = [sun.r, sun.g, sun.b];
    const color = [0, 1, 2].map((c) => ((beside[c]! + behind[c]!) / 2) * light[c]!) as [number, number, number];
    const glow = [0, 1, 2].map((c) => Math.max(0, before[c]! * light[c]! - color[c]!) / share);
    this.fogLinear = this.scene.imageProcessingConfiguration.applyByPostProcess;
    // Without a tone curve after it, fog takes the colours the sky shows (`skyNeutral`), so the two still meet.
    const shown = this.fogLinear ? color : skyNeutral(color);
    const towards = [0, 1, 2].map((c) => color[c]! + glow[c]!) as [number, number, number];
    const bright = this.fogLinear ? towards : skyNeutral(towards);
    fog.color.set(shown[0], shown[1], shown[2]);
    fog.glow.set(bright[0] - shown[0], bright[1] - shown[1], bright[2] - shown[2]);
    fog.toSun.copyFrom(sun.toSun);
    fogSun.toSun.copyFrom(sun.toSun);
    fogSun.r = sun.r;
    fogSun.g = sun.g;
    fogSun.b = sun.b;
    setSkyFog(this.scene, this, fog);
  }

  /**
   * The cube that lights the Scene, redrawn for a sun that moved or changed; null while its program compiles
   * (`pending`), or where the device cannot draw one.
   */
  environment(): { cube: CubeTexture | null; pending: boolean } {
    if (this.disposed) return { cube: null, pending: false };
    // The clouds light the Scene too: it waits for their pictures.
    if (this.pictures && !this.readyPictures()) return { cube: this.cube?.cube ?? null, pending: true };
    this.follow();
    const { sun, cubeSun } = this;
    const strength = Math.max(sun.r, sun.g, sun.b, 1e-6);
    const moved = !(Vector3.DistanceSquared(sun.toSun, cubeSun.toSun) < CUBE_STEP * CUBE_STEP) ||
      !(Math.abs(this.tableSine - this.cubeSine) < CUBE_STEP) ||
      !(Math.max(Math.abs(sun.r - cubeSun.r), Math.abs(sun.g - cubeSun.g), Math.abs(sun.b - cubeSun.b)) <= strength * 0.01);
    if (this.cube && (!moved || performance.now() - this.cubeAt < CUBE_INTERVAL_MS)) return { cube: this.cube.cube, pending: false };
    if (!this.captureReady()) return { cube: this.cube?.cube ?? null, pending: !this.captureFailed };
    const next = createSkyCube(this.scene.getEngine());
    if (!next) return { cube: this.cube?.cube ?? null, pending: false };
    this.drawCube(next.target);
    // The Scene lights with the cube before until the new one is filtered, through a reference of its own.
    this.cube?.release();
    this.cube = next;
    this.cubeAt = performance.now();
    this.cubeSine = this.tableSine;
    cubeSun.toSun.copyFrom(sun.toSun);
    cubeSun.r = sun.r;
    cubeSun.g = sun.g;
    cubeSun.b = sun.b;
    return { cube: next.cube, pending: false };
  }

  /** Draws the light again at the next `environment()`: the last cube's never arrived. */
  renewLight(): void {
    this.cubeSun.r = NaN;
  }

  private captureReady(): boolean {
    const engine = this.scene.getEngine();
    if (!this.capture && !this.captureFailed) {
      this.capture = new EffectWrapper({
        engine, name: SKY_CAPTURE_SHADER, vertexShader: SKY_CAPTURE_SHADER, fragmentShader: SKY_CAPTURE_SHADER, useShaderStore: true,
        shaderLanguage: ShaderLanguage.GLSL, uniformNames: ["axisX", "axisY", "axisZ", ...SKY_UNIFORMS], samplerNames: [...SKY_SAMPLERS],
        onError: (_effect, message) => {
          this.captureFailed = true;
          console.error("The atmosphere sky's lighting failed to compile", message);
        },
      });
    }
    if (this.captureFailed || !this.capture?.effect.isReady()) return false;
    retainEngineEffect(engine, this.capture.effect);
    return true;
  }

  private drawCube(target: RenderTargetWrapper): void {
    const engine = this.scene.getEngine(), wrapper = this.capture!;
    withDrawingState(engine, () => {
      const renderer = new EffectRenderer(engine);
      try {
        engine.setAlphaMode(Constants.ALPHA_DISABLE);
        engine.setColorWrite(true);
        engine.setDepthWrite(false);
        FACE_AXES.forEach(([x, y, z], face) => {
          engine.bindFramebuffer(target, face, undefined, undefined, true);
          renderer.setViewport();
          renderer.applyEffectWrapper(wrapper);
          const effect = wrapper.effect;
          this.bind(effect, true);
          effect.setFloat3("axisX", x[0], x[1], x[2]);
          effect.setFloat3("axisY", y[0], y[1], y[2]);
          effect.setFloat3("axisZ", z[0], z[1], z[2]);
          renderer.draw();
          engine.unBindFramebuffer(target, true);
        });
        // The lighting filter reads rougher lobes from smaller mips. No unbind makes a cube's: Babylon leaves them out.
        engine.generateMipMapsForCubemap(target.texture!);
      } finally {
        renderer.dispose();
      }
    });
  }

  private releasePictures(): void {
    this.pictures?.release();
    this.pictures = null;
    this.cubeSun.r = NaN;
  }

  private releaseCube(): void {
    this.cube?.release();
    this.cube = null;
    this.cubeSun.r = NaN;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.scene.getEngine().onContextRestoredObservable.remove(this.restored);
    this.scene.onBeforeRenderObservable.remove(this.beforeRender);
    setSunTint(this.scene, this, null);
    setSkyFog(this.scene, this, null);
    this.releaseCube();
    this.releasePictures();
    this.capture?.dispose();
    this.capture = null;
    this.material.dispose(false, false);
    this.tableTexture.dispose();
  }
}

const skies = new WeakMap<AbstractMesh | Material, AtmosphereSky>();

/** The Atmosphere a Skybox mesh, or its material, draws; null for one drawn from pictures. */
export function atmosphereSkyOf(drawn: AbstractMesh | Material | undefined): AtmosphereSky | null {
  return (drawn && skies.get(drawn)) ?? null;
}

/** A box around the eye drawing the Atmosphere, with the clouds of the engine's sky `pictures`; both go with the mesh. */
export function createAtmosphereMesh(scene: Scene, name: string, settings: SkyAtmosphereSettings, pictures: ResourceLease<CubeTexture> | null): Mesh {
  const mesh = CreateBox(name, { size: 2 }, scene);
  const sky = new AtmosphereSky(scene, name, settings, pictures, mesh);
  skies.set(mesh, sky);
  skies.set(sky.material, sky);
  mesh.material = sky.material;
  drawSkyAfterOpaque(mesh);
  mesh.onDisposeObservable.addOnce(() => {
    skies.delete(mesh);
    sky.dispose();
  });
  return mesh;
}
