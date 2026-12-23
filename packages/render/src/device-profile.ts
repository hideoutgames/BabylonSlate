import type { AbstractEngine } from "@babylonjs/core/Engines/abstractEngine";
import { isMobileGpuDevice } from "@haptic/core";
import { isSoftwareGlRenderer } from "./ktx2-transcoder";
import { TEXTURE_BYTE_CEILING } from "./perf-ceilings";

type DeviceNavigator = Pick<Navigator, "userAgent" | "maxTouchPoints">;

const MIB = 1024 * 1024;

/** What a device class allows at most, whatever the project or quality level asks for. */
interface DeviceProfile {
  /** A phone or tablet (`isMobileGpuDevice`). */
  mobile: boolean;
  /**
   * Texture cache ceiling: a quality level's, the Engine Settings' or a view's larger budget is lowered to it. With
   * the texture budget turned off in Engine Settings nothing is evicted, here too: that is the user's choice.
   */
  textureByteCeiling: number;
  /** The shadow atlas edge ceiling in texels (`shadowAtlasEdge`), or null for none. */
  shadowAtlasCap: number | null;
}

/** Desktops and laptops. */
const DESKTOP: DeviceProfile = {
  mobile: false,
  textureByteCeiling: TEXTURE_BYTE_CEILING,
  shadowAtlasCap: null,
};

/**
 * Phones and tablets: the desktop's shadow map sizes and light limits (`HAPTIC_LIGHT_MAXIMUM`), so the quality level
 * alone sizes their shadows and lights. Only textures stay lower: WKWebView kills a page past its memory limit, and the texture cache is the
 * largest share a scene holds. For the same reason the shadow atlas stops at 8192, every quality level's own edge:
 * a Custom 8192 Directional Map Size's 16384 atlas (1 GiB) falls back to 4096 maps there.
 */
const MOBILE: DeviceProfile = {
  ...DESKTOP,
  mobile: true,
  textureByteCeiling: 768 * MIB,
  shadowAtlasCap: 8192,
};

/** The navigator last profiled and its profile: a navigator's user agent and touch points do not change. */
let profiled: { nav: DeviceNavigator; profile: DeviceProfile } | null = null;

/**
 * This device's profile; the one place render code tells device classes apart. Read many times a frame, so the
 * user agent is classed once per navigator.
 */
export function deviceProfile(nav: DeviceNavigator | undefined = globalThis.navigator): DeviceProfile {
  if (!nav) return DESKTOP;
  if (profiled?.nav !== nav) profiled = { nav, profile: isMobileGpuDevice(nav) ? MOBILE : DESKTOP };
  return profiled.profile;
}

const tileBased = new WeakMap<AbstractEngine, boolean>();

/**
 * Whether the Engine's GPU draws tile by tile: a render pass that does not start from a clear of its whole target loads
 * all of it first, however little it draws. Phones' and tablets' do, and Apple's computers', which no user agent tells:
 * ASTC textures do, which hardly any other desktop GPU offers (software GL does, and loads nothing).
 */
export function isTileBasedGpu(engine: AbstractEngine): boolean {
  let tiled = tileBased.get(engine);
  if (tiled === undefined) {
    const renderer = (engine as { getGlInfo?: () => { renderer?: string } }).getGlInfo?.().renderer ?? "";
    tileBased.set(engine, (tiled = deviceProfile().mobile || (!!engine.getCaps().astc && !isSoftwareGlRenderer(renderer))));
  }
  return tiled;
}

/** Tests and proofs: `engine`'s GPU counts as a tile-based one, or as another. */
export function setTileBasedGpu(engine: AbstractEngine, tiled: boolean): void {
  tileBased.set(engine, tiled);
}

/** The limit a texture budget of `requested` bytes meets on this device, for `qualityLimits`. */
export function deviceTextureLimits(requested: number, nav?: DeviceNavigator): string[] {
  const ceiling = deviceProfile(nav).textureByteCeiling;
  return requested > ceiling ? [`textures: at most ${Math.round(ceiling / MIB)} MiB on this device class`] : [];
}
